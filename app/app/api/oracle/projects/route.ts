import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError, ApiError } from '@/lib/api/errors';
import { ownerIsMike } from '@/lib/oracle/projects/blockers';
import { daysSince, isStale } from '@/lib/oracle/projects/movement';
import { mergeNextStep } from '@/lib/oracle/projects/next-step-candidate';
import { loadProjectSignals } from '@/lib/oracle/projects/load-signals';

// Oracle Projects Tab Phase 2 — GET /api/oracle/projects. The loading now lives in
// lib/oracle/projects/load-signals.ts (shared with the priority project line, task 74d489ab);
// the notes below describe those queries. Loads every in-progress
// contracted project and every signal classifyProjectBlockers/lastMovement/
// findNextStepCandidate need to read, in as few queries as practical (a fixed, small
// number of queries scoped to the eligible project set, not N+1 per project), shapes
// them into each module's plain-data input, and returns the assembled cards sorted
// stalled-on-Mike first, then by days_quiet descending.
//
// Judgment calls made here (see the plan's Phase 2 Notes for the full writeup):
//   - EmailAsk.replied is state !== 'open' only. This schema has no record of Mike's
//     OUTBOUND replies (EmailAsk only stores inbound asks the classifier flagged), so
//     "a later message from Mike exists in the thread" isn't something this table can
//     answer — state is the only available proxy.
//   - HIGH-2 fix (verification pass): the ActivityLog query previously carried a 30-day
//     `created_at >= lookback` filter while the time_entries and comments queries stayed
//     unbounded. That silently corrupted days_quiet the moment a project's TRUE last
//     movement was an activity-log row older than 30 days but younger than its next-best
//     candidate — the query never even fetched that row, so lastMovement() fell back to
//     something much older (production case: reported 101 days quiet, true 37). Fixed by
//     removing the lookback outright — all three movement sources are now unbounded,
//     matching each other. If activity-log volume ever becomes a real concern for a
//     long-lived project, the documented fallback is a per-project cap of the newest 500
//     rows (`take: 500` ordered `created_at desc` per project_id), not a shared date
//     window — a uniform date cutoff is exactly the bug being fixed here.
//   - Calendar-event -> client linking is by attendee email matching a ClientContact
//     email for that project's client (case-insensitive). CalendarEvent has no
//     first-class client relation. Judgment call OVERTURNED (verification pass): a
//     matched event no longer attaches to every in-progress project of a multi-project
//     client — it attaches ONLY when that client has exactly one in-progress
//     type=project project (the same rule the email auto-matcher already uses), via
//     `soleProjectByClient` below. A client with zero or 2+ eligible projects gets no
//     meeting_risk blocker from that event on ANY of its projects — ambiguous is treated
//     as "don't guess," not "guess everywhere."
//   - MEDIUM-5 fix (verification pass): session asks used to link to a project via
//     `arc.project_id` ONLY, orphaning every ask whose arc had no project (100% of live
//     asks at verification time). The resolution order is now: (1) the ask's arc's
//     project_id; (2) the ask's task's project_id — not implemented, because
//     OracleSession has no task_id column in this schema (only arc_id), so this path is
//     structurally a no-op here, same limitation as before; (3) the session's CLIENT
//     scope (arc.client_id) when that client has exactly one in-progress type=project
//     project (`soleProjectByClient`, shared with the calendar-event fix above).
//     Otherwise the ask is not a project blocker — it still surfaces in the general
//     /api/waiting-on-me feed, just not here.
//   - C1 (Phase 3 carry-over): stated plainly, since (1)/(3) above both start from
//     `session.arc_id` — an OracleSession this schema records with NO arc at all cannot
//     be attributed to any project here, full stop. This route only ever queries
//     sessions whose arc_id is one of the arcs it already fetched, so an arc-less
//     session ask never reaches the Projects tab; it stays visible in Needs Reshi
//     (/api/waiting-on-me) exactly like today. This is a real, permanent gap for
//     arc-less asks, not a bug — OracleSession has no client/project column of its own
//     to fall back to.
//   - The waiting-on-me session-ask sweep is NOT extracted into a shared loader — it's
//     re-queried here (now scoped by arc.project_id OR arc.client_id, see above), a
//     different filter shape than the existing global "everything waiting on Mike"
//     endpoint. Duplicating this one small query was judged lower-risk than refactoring a
//     live, heavily-tested route.
//   - MEDIUM-6 fix (verification pass): comments were previously loaded completely
//     unbounded (every comment on every task of every in-progress project) and the
//     mention-vs-later-Mike-reply check was an O(n^2) `.some()` scan over that same full
//     list. Replaced with two bounded queries — the last comment per task (via `distinct`,
//     feeds decision/clarification/review and the movement comment source) and comments
//     from the last 90 days that mention Mike or are authored by Mike (feeds the mention
//     scan) — plus an O(n) Map of each task's latest Mike-authored comment time for the
//     "later reply" check, replacing the nested scan. The query COUNT stays fixed (two
//     comment queries instead of one, not one per task/project).
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);

    const { searchParams } = new URL(request.url);
    // Phase 5 carry-over E: `?lens=kind`/`by_kind` removed. LOW-12 (Phase 4 fixes)
    // already moved the by-kind lens onto `deriveByKind()` (projects-logic.ts), which
    // regroups this SAME response's `projects[].blockers` purely client-side — nothing
    // has called this param since. The UI derives the grouping; the route no longer
    // offers a second way to get it.
    // MEDIUM-1 fix (verification pass): `ids` (comma-separated) scopes this entire
    // route — including every downstream signal query below, since they're all keyed
    // off `projects`/`projectIds`/`clientIds` derived from the query below — to exactly
    // those projects. Lets the next-step machine job's `--requested` poll fetch project
    // details for only the queued ids instead of every in-progress project on every
    // tick. Omitted (the existing behavior) means every in-progress project, as before.
    const idsParam = searchParams.get('ids');
    const requestedIds = idsParam
      ? idsParam.split(',').map((s) => s.trim()).filter(Boolean)
      : null;
    // K5 (Phase 4 carry-over): reject a malformed id outright rather than silently
    // passing it into `id: { in: requestedIds } }` — Prisma just returns zero rows for
    // an id that isn't a valid uuid, which reads to a caller as "no such project" and
    // hides a real bug in whatever built the query string (the next-step machine job's
    // `?ids=` fetch, or any future caller) instead of surfacing it.
    if (requestedIds) {
      const invalid = requestedIds.filter((id) => !z.string().uuid().safeParse(id).success);
      if (invalid.length > 0) {
        throw new ApiError(`Invalid project id(s) in "ids": ${invalid.join(', ')}`, 400);
      }
    }

    const now = new Date();
    const signals = await loadProjectSignals(prisma, now, { ids: requestedIds });

    if (signals.length === 0) {
      return NextResponse.json({ projects: [], stalled_count: 0, generated_at: now.toISOString() });
    }

    const projectCards = signals.map(({ project, movement, movement_input: movementInput, candidate, blockers, emails, dismissals }) => {
      const daysQuiet = daysSince(movement?.at ?? null, now);
      const rawStale = isStale(movementInput, now);
      // LOW-9: the response's `stale` field is now computed the SAME way the stale
      // BLOCKER is (classifyStale suppresses it while stale_muted_until is in the
      // future) — previously this field ignored the mute entirely and could report
      // `stale: true` on a project a note had just parked.
      const isStaleMuted = !!(project.stale_muted_until && project.stale_muted_until > now);
      const stalledOnMike = ownerIsMike(blockers);

      const nextStep = mergeNextStep(
        {
          next_step_text: project.next_step_text,
          next_step_owner: project.next_step_owner,
          next_step_owner_label: project.next_step_owner_label,
          next_step_source: project.next_step_source,
          next_step_at: project.next_step_at ? project.next_step_at.toISOString() : null,
        },
        candidate
      );

      const countsByKind: Record<string, number> = {};
      for (const b of blockers) {
        countsByKind[b.kind] = (countsByKind[b.kind] ?? 0) + 1;
      }

      return {
        id: project.id,
        name: project.name,
        client: project.client,
        status: project.status,
        next_step: nextStep,
        last_movement: movement,
        days_quiet: daysQuiet === Infinity ? null : daysQuiet,
        stale: rawStale && !isStaleMuted,
        stalled_on_mike: stalledOnMike,
        blockers,
        counts_by_kind: countsByKind,
        // Phase 3: when the machine-side job is queued but hasn't written a fresh line
        // yet, the UI can show a "refreshing" state.
        refresh_requested_at: project.next_step_refresh_requested_at
          ? project.next_step_refresh_requested_at.toISOString()
          : null,
        open_url: `/projects/${project.id}`,
        // Phase 4: the drawer's Email summary section — the running summary the
        // machine-side job writes alongside next_step_text, plus every EmailAsk linked
        // to this project (already loaded above for the client_email blocker), each
        // carrying its own deep_link so the drawer's list can open the real thread.
        email_summary: project.email_summary,
        email_summary_at: project.email_summary_at ? project.email_summary_at.toISOString() : null,
        linked_emails: emails.map((e) => ({
          id: e.id,
          from: e.from,
          subject: e.subject,
          gist: e.gist,
          received_at: e.received_at,
          replied: e.replied,
          deep_link: e.deep_link,
        })),
        // Phase 5 — the drawer's "Dismissed items" section (list + Undo). Newest first
        // (see the query's orderBy above).
        dismissals: dismissals.map((d) => ({
          id: d.id,
          kind: d.kind,
          source_id: d.source_id,
          source_marker: d.source_marker,
          note: d.note,
          dismissed_at: d.dismissed_at.toISOString(),
          dismissed_by: d.dismissed_by ? { id: d.dismissed_by.id, name: d.dismissed_by.name } : null,
        })),
      };
    });

    // Stalled-on-Mike first, then by days_quiet descending — quietest first. LOW-9: a
    // null days_quiet (no recorded movement EVER) is the maximally-quiet case, not the
    // least — it must sort to the TOP of its bucket, not the bottom, so it's mapped to
    // +Infinity here rather than -1.
    projectCards.sort((a, b) => {
      if (a.stalled_on_mike !== b.stalled_on_mike) return a.stalled_on_mike ? -1 : 1;
      const aQuiet = a.days_quiet ?? Infinity;
      const bQuiet = b.days_quiet ?? Infinity;
      if (aQuiet === bQuiet) return 0; // handles both finite ties and Infinity - Infinity (NaN)
      return bQuiet - aQuiet;
    });

    const stalledCount = projectCards.filter((p) => p.stalled_on_mike).length;

    const responseBody: Record<string, unknown> = {
      projects: projectCards,
      stalled_count: stalledCount,
      generated_at: now.toISOString(),
    };

    return NextResponse.json(responseBody);
  } catch (error) {
    return handleApiError(error);
  }
}
