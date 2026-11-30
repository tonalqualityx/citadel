import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError, handleApiError } from '@/lib/api/errors';
import { requireTriageEditor, requireTriageOwner } from '@/lib/tasks/triage-auth';
import { isMikeOwnKey } from '@/lib/services/task-patch';
import { TRIAGE_KINDS } from '@/lib/tasks/triage-kind';
import { loadCards } from '@/lib/tasks/triage-card';
import { guardDoxTriagePatch, isDoxLane } from '@/lib/dox/guard';
import { actorOf, recordTriageChange, recordProjectChange } from '@/lib/tasks/triage-rev';
import { assertLinkableProject, guardChatProjectDates, linkIsNarrowed } from '@/lib/tasks/triage-link';
import { isTriageDeskLane, guardDeskTriagePatch } from '@/lib/triage-desk/guard';
import { estimatePatchForKind } from '@/lib/tasks/triage-estimate';
import { dateSourceSchema } from '@/lib/tasks/plan-schema';
import { changedDates, recordDateChanges } from '@/lib/tasks/date-changes';
import { cardForCaller } from '@/lib/deals/access';
import { isFrontSessionCaller } from '@/lib/front-session/identity';

async function cardOr404(id: string) {
  const [card] = await loadCards(prisma, [id]);
  if (!card) throw new ApiError('That card is not in Triage.', 404, 'not_in_triage');
  return card;
}

/**
 * GET /api/tasks/:id/triage
 * One Triage card as the Triage tab shows it (kind, age, summary, release_line, release_ready, open questions, looks done, project block).
 * Mike's session, his own un-laned API key (his standalone work sessions), the chat lane, Dox, the triage desk or the front session (which reads
 * the card's why and release_version to ask Mike "Should I release it?"); a card that is not in Triage is 404. The card carries `why`.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    // Dox reads a Triage card (its dates especially) and can never sort one: only GET lets it in. The triage desk reads it too and edits it below.
    // The front session reads a card to show Mike its why and release_version before it asks "Should I release it?" (task b6ba58b0).
    if (!isDoxLane(auth) && !isTriageDeskLane(auth) && !isMikeOwnKey(auth) && !isFrontSessionCaller(auth)) requireTriageOwner(auth);
    const { id } = await params;
    const card = await cardOr404(id);
    // The deal's items carry prices: only the owner's session, the chat lane and Dox inside its binding keep them.
    return NextResponse.json(await cardForCaller(auth, _request.headers, card));
  } catch (error) {
    return handleApiError(error);
  }
}

/** A calendar day, YYYY-MM-DD and a real date. Stored at noon UTC so it reads as the same day in every US zone. */
const dayString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'A date is YYYY-MM-DD.')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().startsWith(v), { message: 'That is not a real date.' });

const bodySchema = z
  .object({
    kind: z.enum(TRIAGE_KINDS).nullable().optional(),
    project_id: z.string().uuid().nullable().optional(),
    /** A project card's target start and launch dates, YYYY-MM-DD, or null to clear. They are the linked project's start_date and target_date. */
    target_start_date: dayString.nullable().optional(),
    target_launch_date: dayString.nullable().optional(),
    /** Where the date came from. The chat lane must give it with a date; the change is recorded with it. */
    date_source: dateSourceSchema.optional(),
  })
  .strict()
  .refine((v) => v.kind !== undefined || v.project_id !== undefined || v.target_start_date !== undefined || v.target_launch_date !== undefined, {
    message: 'Send kind, project_id, a target date, or any of them.',
  });

/**
 * PATCH /api/tasks/:id/triage   { kind?: project_setup|task|project_addition|reusable_tool|rule_proposal|question_only|null, project_id?: uuid|null, target_start_date?: YYYY-MM-DD|null, target_launch_date?: YYYY-MM-DD|null, date_source?: { kind: deal|sow|client_email|mike, label, quote?, dated? } }
 * The two dates are the linked project's start_date and target_date; they need a project card (kind project_setup) with a project.
 * Sets what the card is and, for a project card, which project it sets up (the card takes the new project's client and site, even when it has no site; unlinking clears both). Triage cards
 * The chat lane sets dates on any project, the portal's included, only with date_source (422 date_source_required otherwise); each changed date is a change line with old, new and the source.
 * only; Mike's session, his own un-laned API key or the chat lane only (403 for everyone else). Returns the card.
 * His own key sorts a card (kind, project, dates) so a card filed from his work session arrives sorted; it still cannot release or drop one (mayLeaveTriage).
 * The front session's key sorts a card too: its kind and its project link, nothing else (dates answer 403 front_session_sort_only), and the link is
 * narrowed like the chat's. Mike, 2026-11-24: "The whole point of this chat is that we can triage and release things." It still cannot drop a card,
 * and it releases only through POST /api/tasks/:id/triage/release on his quoted words.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    // Dox sets the kind of a card he filed (lib/dox/guard.ts guardDoxTriagePatch, below); everything else here is the editors'.
    const frontSession = isFrontSessionCaller(auth);
    if (!isDoxLane(auth) && !isMikeOwnKey(auth) && !frontSession) requireTriageEditor(auth);
    const { id } = await params;
    const rawBody = await request.json();
    const body = bodySchema.parse(rawBody);
    if (frontSession && (body.target_start_date !== undefined || body.target_launch_date !== undefined || body.date_source !== undefined)) {
      throw new ApiError("The front session sets a card's kind and its project link, nothing else.", 403, 'front_session_sort_only');
    }
    const task = await prisma.task.findFirst({ where: { id, is_deleted: false }, select: { id: true, status: true, project_id: true, client_id: true, triage_kind: true, estimated_minutes: true, energy_estimate: true, mystery_factor: true, battery_impact: true, tags: true, created_by_id: true } });
    if (!task || task.status !== 'triage') throw new ApiError('That card is not in Triage.', 404, 'not_in_triage');
    guardDoxTriagePatch(auth, rawBody, task);
    // The triage desk may not change the dates of a project the portal shows.
    await guardDeskTriagePatch(auth, rawBody, task.project_id);
    guardChatProjectDates(auth, body.target_start_date !== undefined || body.target_launch_date !== undefined, body.date_source);
    const data: Record<string, unknown> = {};
    if (body.kind !== undefined) {
      data.triage_kind = body.kind;
      // A project setup card defaults to one hour (never over an estimate that is set; a defaulted hour goes when the kind moves away).
      const est = estimatePatchForKind(task.triage_kind, body.kind, { estimated_minutes: task.estimated_minutes, energy_estimate: task.energy_estimate, mystery_factor: task.mystery_factor, battery_impact: task.battery_impact, tags: task.tags });
      if (est) {
        Object.assign(data, est);
      }
    }
    if (body.project_id !== undefined) {
      if (body.project_id === null) {
        // Unlinking clears what the link set, so the card never keeps a project's client or site.
        data.project_id = null;
        data.client_id = null;
        data.site_id = null;
      } else {
        const p = await prisma.project.findFirst({ where: { id: body.project_id, is_deleted: false }, select: { id: true, client_id: true, site_id: true } });
        if (!p) throw new ApiError('That project does not exist.', 404, 'project_missing');
        if (linkIsNarrowed(auth)) await assertLinkableProject(prisma, id, task.client_id, p.id);
        data.project_id = p.id;
        data.client_id = p.client_id;
        // Always the new project's site, including none: the card must not keep the old project's site.
        data.site_id = p.site_id ?? null;
      }
    }
    // The dates live on the project (start_date, target_date). Only a project card, linked to a project, takes them.
    const datesGiven = body.target_start_date !== undefined || body.target_launch_date !== undefined;
    let dateProject: string | null = null;
    if (datesGiven) {
      const kind = body.kind !== undefined ? body.kind : task.triage_kind;
      dateProject = body.project_id !== undefined ? body.project_id : task.project_id;
      if (kind !== 'project_setup') throw new ApiError('Target dates are for a project card (kind project_setup).', 400, 'not_project_card');
      if (!dateProject) throw new ApiError('Link the card to a project first, then set its dates.', 409, 'no_project');
    }
    const actor = await actorOf(auth);
    const changed: string[] = [];
    if (body.kind !== undefined) changed.push('Kind');
    if (body.project_id !== undefined) changed.push('Project link');
    // A sourced date change leaves its own, richer lines (recordDateChanges), so the generic Dates line is for the unsourced one.
    if (datesGiven && !body.date_source) changed.push('Dates');
    const noon = (v: string | null | undefined) => (v ? new Date(`${v}T12:00:00Z`) : null);
    let sourced: ReturnType<typeof changedDates> = [];
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: data as never });
      if (datesGiven && dateProject) {
        const before = await tx.project.findUniqueOrThrow({ where: { id: dateProject }, select: { start_date: true, target_date: true } });
        sourced = body.date_source ? changedDates(before, { start_date: body.target_start_date, target_date: body.target_launch_date }) : [];
        await tx.project.update({
          where: { id: dateProject },
          data: {
            ...(body.target_start_date !== undefined ? { start_date: noon(body.target_start_date) } : {}),
            ...(body.target_launch_date !== undefined ? { target_date: noon(body.target_launch_date) } : {}),
          },
        });
      }
      if (changed.length > 0) await recordTriageChange(tx, id, 'card', `${changed.join(' and ')} ${changed.length > 1 ? 'changed' : body.kind !== undefined ? 'set' : 'changed'} by ${actor.by}`, actor);
      // Any other Triage card pointing at this project sees the change too (a project is shared state).
      if (datesGiven && dateProject) {
        if (body.date_source) await recordDateChanges(tx, dateProject, sourced, actor, body.date_source);
        else await recordProjectChange(tx, dateProject, `The project's dates changed by ${actor.by}`, actor, id);
      }
    });
    return NextResponse.json(await cardForCaller(auth, request.headers, await cardOr404(id)));
  } catch (error) {
    return handleApiError(error);
  }
}
