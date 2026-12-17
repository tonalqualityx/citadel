/**
 * Dox, the office manager: what its lane key may write, field by field. The lane list (lib/auth/lane-scopes.ts) decides which routes it
 * reaches; this file narrows the task, project, wait, comment and question writes on those routes. Every function is a no-op for any caller
 * that does not carry the Dox lane, and every refusal is a 403 (or a 400 for a malformed body) with a code that starts `dox_`.
 *
 * ANY LIVE PROJECT (the client email loop, Mike 2026-11-19: "let's give Dox the power he needs to make this happen"). A task create, a comment, a
 * question and an answer reach a task of any live project (ready, in progress or review) without a header or a pass, and a client's standalone task
 * (no project) too; a dry pass open on the project still writes nothing (requireLiveProject). Dox also files Triage cards, hands a live-site change to
 * the change-request lane (a standalone task on the client's site, assigned to Bast), links meetings to projects, and reads clients, contacts, sites,
 * meetings and email asks with every secret key removed (redactForDox).
 *
 * THE PROJECT IN PLAY. A Dox EDIT of a project's tasks, waits, sitemap or the project itself is allowed only when
 *   1. the `x-dox-project` header names the project (the declaration), and
 *   2. that project is live (ready, in_progress or review): Dox never writes to a quote, queue, suspended, done or cancelled project, and
 *   3. an OPEN EngagementPass for it, started through the dox lane, exists (EngagementPass.lane carries `dox`, finished_at is null, and it was
 *      started less than DOX_PASS_MAX_AGE_MS ago). The pass is Dox's "I am working on this project now" record: starting one is how a sweep or a
 *      setup begins and it is closed at the end, so the header is checked against the server's own record, never trusted alone.
 * Reads of other live projects stay open; a snapshot or brief of a QUOTE project (it carries prices) needs an open pass.
 *
 * Nothing here lets a task leave Triage (task-patch.ts mayLeaveTriage already refuses a lane that is not bast-chat), be deleted, or become
 * visible to a client. The lane check uses the multi-lane helper (a key may carry several lanes: `auth.lane` is a comma list), never `===`.
 */
import type { PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import type { AuthPayload } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { BAST_USER_ID, BOT_USER_IDS, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { LOOKS_DONE_TAG } from '@/lib/tasks/looks-done';
import { FROM_TRIAGE_TAG, PM_RELEASE_TAG } from '@/lib/tasks/triage-kind';
import { isShownInPortal, renderedFieldsTouched } from '@/lib/portal/client-rendered';
import { getTemplate } from '@/lib/waits/templates';
import { liveSessionTaskIds } from '@/lib/work/state';
import { DOX_LANE, DOX_USER_ID, isDoxLaneValue } from './identity';
import { ASKED_DOX_TAG } from './ask';
import { DATE_SOURCE_MESSAGE, PLAN_SOURCE_MESSAGE, planSourceFits, projectDateSourceSchema } from '@/lib/tasks/plan-schema';
import { REPORT_FIELDS, reportPatchSchema, type ReportPatch } from '@/lib/engagement/brief';

export const AWAITING_CLARIFICATION_TAG = 'awaiting-clarification';
export const DOX_PROJECT_HEADER = 'x-dox-project';
export const DOX_CARD_HEADER = 'x-dox-card';
/**
 * Tags Dox may take off a card: a dead session's hold, the old "wait for the PM to release" hold (Release no longer adds it; cards released
 * before that change still carry it), asked-dox once he has answered the question that put it there, and awaiting-clarification once the question
 * that parked the card has its answer (Mike, front session, 2026-12-14: "Shouldn't Dox have the ability to change tags? As the project manager that
 * seems kind of like the right thing for him to be able to do"). Never on a card that also carries needs-mike or cockpit-owned (see guardDoxTaskPatch).
 */
export const DOX_REMOVABLE_TAGS = ['cockpit-owned', PM_RELEASE_TAG, ASKED_DOX_TAG, AWAITING_CLARIFICATION_TAG] as const;
export const DOX_ADDABLE_TAGS = [LOOKS_DONE_TAG] as const;
/**
 * The only tags a task Dox creates may carry: `from-dox`, `setup:<card id>` (ties a created task to the setup card it came from), and the marks
 * of the tasks setup makes: `billing` (Addendum 4) and `project-report` (Addendum 8), which Dox's gap check finds the billing and report tasks
 * by; `architecture-spec` and `software-build`, the spec a software project starts with and each task that builds to it (Dox's setup tools and
 * gap check, ~/.claude/tools/dox/dox_common.py SPEC_TAG and BUILD_TAG); and `finalize-step`, the person's final step task, which review coverage
 * reads (lib/tasks/review-coverage.ts FINALIZE_STEP_TAG). Task fc577002: the setup tools sent the last three and the guard refused them.
 */
export const FROM_DOX_TAG = 'from-dox';
export const DOX_MARK_TAGS = ['billing', 'project-report', 'architecture-spec', 'software-build', 'finalize-step'] as const;
export const SETUP_TAG_PREFIX = 'setup:';
/**
 * The model tier of a card, read by the worker's model policy: Opus high (standard), Opus medium (craft), Sonnet medium (reasoning) or Haiku
 * (grunt), by the written criteria in ~/.claude/model-policy.md. Dox sets one when he makes
 * or sizes a card (Mike, 2026-11-23, asked "Should the worker's model be picked per card instead of Opus for everything?", with the
 * recommendation to let Dox set it: "Yes too all of those."). `tier:frontier` is not here: choosing Fable is Mike's call (see FABLE_TIER_TAG).
 */
export const DOX_TIER_TAGS = ['tier:standard', 'tier:craft', 'tier:reasoning', 'tier:grunt'] as const;
const isTierTag = (t: unknown): boolean => (DOX_TIER_TAGS as readonly unknown[]).includes(t);
/**
 * Fable. Dox never chooses it: choosing Fable is Mike's call (handbook section 3, item 9). The one way it reaches a card through Dox's lane is by
 * CARRYING a call Mike already made in his own words on the project's released setup card (that card holds tier:frontier): Dox may then put the
 * same tag on ONE card of that project, the card that orchestrates the work. The other cards keep the tiers he gives them (Mike, front session,
 * 2026-12-17: "I don't necessarily want fable on every task, but I do want fable orchestrating."). Task 02392e3d.
 */
export const FABLE_TIER_TAG = 'tier:frontier';

/**
 * Carries Mike's Fable call onto a card of the project: the project's setup card (released from Triage, from-triage) must hold tier:frontier, and no
 * other card of the project (the setup card and `selfId` aside) may hold it yet. Refuses otherwise, with the reason.
 */
async function requireMikesFableCall(db: Db, projectId: string, selfId?: string): Promise<void> {
  const setup = await db.task.findFirst({ where: { project_id: projectId, is_deleted: false, tags: { hasEvery: [FROM_TRIAGE_TAG, FABLE_TIER_TAG] } }, select: { id: true } });
  if (!setup) refuse(`Mike has not called Fable on this project: its released setup card does not carry ${FABLE_TIER_TAG}. Choosing Fable is his call.`, 'dox_tag_closed');
  const taken = await db.task.count({ where: { project_id: projectId, is_deleted: false, tags: { has: FABLE_TIER_TAG }, id: { notIn: [setup!.id, ...(selfId ? [selfId] : [])] } } });
  if (taken > 0) refuse(`${FABLE_TIER_TAG} is on one card of a project, the card that orchestrates it. Another card of this project already carries it.`, 'dox_tag_closed');
}
/**
 * The calls Dox records on a project's setup card (the card released from Triage, tag from-triage, on the project in play): whether the project
 * is a build or a job (one label: `project:build` or `project:job`, each replaces the other), and `no-architecture-spec` when he decides a
 * project needs no architecture spec (his setup method and gap check G22 read it). Task ef8dd80f: before this the lane refused all three.
 */
export const DOX_PROJECT_KIND_TAGS = ['project:build', 'project:job'] as const;
export const DOX_SETUP_CALL_TAGS = ['no-architecture-spec', ...DOX_PROJECT_KIND_TAGS] as const;
const isProjectKindTag = (t: unknown): boolean => (DOX_PROJECT_KIND_TAGS as readonly unknown[]).includes(t);
const isSetupCallTag = (t: unknown): boolean => (DOX_SETUP_CALL_TAGS as readonly unknown[]).includes(t);
/**
 * The repo a card with no site works in: one tag `repo:<name>`, the repo's GitHub name in lower case. The worker's gate reads it, so two cards
 * on one repo never run together and a card that names its repo can run beside other work (Mike, 2026-11-23, asked "Should cards with no site be
 * able to name the repo they touch, so that work can run in parallel too?": "Yes").
 */
export const DOX_REPO_TAG_PREFIX = 'repo:';
const REPO_TAG_RE = /^repo:[a-z0-9][a-z0-9._-]{0,99}$/;
const isRepoTag = (t: unknown): boolean => typeof t === 'string' && REPO_TAG_RE.test(t);
/** A project is live (writable) in these statuses. */
export const DOX_LIVE_PROJECT_STATUSES = ['ready', 'in_progress', 'review'] as const;
/** An open pass older than this no longer counts: a pass someone forgot to close does not keep the door open for ever. */
export const DOX_PASS_MAX_AGE_MS = 24 * 3600 * 1000;
/** A bot-held task counts as a dead hold only after this long with no movement. */
export const DOX_HOLD_DEAD_MS = 48 * 3600 * 1000;
/** Project types Dox may create (the plan calls for one): any of the project type enum. A card of ANY kind may become a project (Mike, 2026-11-13: "Dox should be able to create a project of any size"). */
export const DOX_PROJECT_TYPES = ['project', 'retainer', 'internal'] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LaneAuth = Pick<AuthPayload, 'lane'>;
type Hdrs = Pick<Headers, 'get'>;
type Db = PrismaClient;

/** True when the caller's key carries the Dox lane (alone or with others). */
export function isDoxLane(auth: LaneAuth): boolean {
  return isDoxLaneValue(auth.lane);
}

const refuse = (message: string, code: string): never => {
  throw new ApiError(message, 403, code);
};
const badBody = (message: string, code = 'dox_bad_body'): never => {
  throw new ApiError(message, 400, code);
};

/** A request body must be a JSON object: a null, a list or a bare value is a 400, never a crash. */
export function requireObject(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) badBody('Send a JSON object.');
  return body as Record<string, unknown>;
}

function uuidHeader(headers: Hdrs, name: string): string | null {
  const v = (headers.get(name) ?? '').trim().toLowerCase();
  return UUID_RE.test(v) ? v : null;
}

/** The project the Dox call is about, from the header; null when the header is absent or not an id. */
export function doxProjectOf(headers: Hdrs): string | null {
  return uuidHeader(headers, DOX_PROJECT_HEADER);
}

export interface PlayProject {
  id: string;
  status: string;
  type: string;
  client_id: string;
  name: string;
}

/**
 * The open Dox pass for a project (or null). Started through the dox lane, not finished, not older than DOX_PASS_MAX_AGE_MS. `live: true` counts only a
 * pass whose mode is live (a write needs one); without it a dry pass counts too (a quote project's snapshot may be read under either).
 */
export async function openDoxPass(db: Db, projectId: string, now: Date = new Date(), opts: { live?: boolean } = {}): Promise<{ id: string; mode: string } | null> {
  const brief = await db.engagementBrief.findUnique({ where: { project_id: projectId }, select: { id: true } });
  if (!brief) return null;
  const rows = await db.engagementPass.findMany({
    where: {
      brief_id: brief.id,
      finished_at: null,
      started_at: { gte: new Date(now.getTime() - DOX_PASS_MAX_AGE_MS) },
      lane: { contains: DOX_LANE },
      ...(opts.live ? { mode: 'live' } : {}),
    },
    select: { id: true, lane: true, mode: true },
    take: 10,
  });
  return rows.find((r) => isDoxLaneValue(r.lane)) ?? null;
}

/**
 * The project this Dox write is bound to: the header names it, it is live, and Dox holds an open pass on it. `expect`, when given (a project
 * route's own id), must be that very project. Refuses with a code that says which of the three failed.
 */
export async function requireProjectInPlay(headers: Hdrs, expect?: string | null, db: Db = prisma): Promise<PlayProject> {
  const header = doxProjectOf(headers);
  if (!header) return refuse('Dox writes to one project at a time: send the x-dox-project header.', 'dox_no_project');
  if (expect && header !== expect.toLowerCase()) return refuse('That is not the project Dox is working on.', 'dox_outside_project');
  const project = await db.project.findFirst({ where: { id: header, is_deleted: false }, select: { id: true, status: true, type: true, client_id: true, name: true } });
  if (!project) return refuse('That is not the project Dox is working on.', 'dox_outside_project');
  if (!(DOX_LIVE_PROJECT_STATUSES as readonly string[]).includes(project.status)) {
    return refuse(`Dox does not write to a project that is ${project.status}: only ready, in progress or in review.`, 'dox_project_closed');
  }
  if (!(await openDoxPass(db, project.id, new Date(), { live: true }))) {
    if (await openDoxPass(db, project.id)) {
      return refuse('The open pass on this project is dry: a dry pass writes nothing. Start a live pass to write.', 'dox_pass_dry');
    }
    return refuse('Start a live pass on this project first (POST /api/engagement-briefs/:id/passes): Dox writes only while a live pass it started is open.', 'dox_no_pass');
  }
  return project as PlayProject;
}

/**
 * POST /api/projects/:id/engagement-brief as the Dox lane: the brief a released card never got. Bound to the project the x-dox-project header names,
 * which must be live. No pass is needed (a pass hangs off the brief, so the brief comes first); the route takes no body, so the mode and cadence are
 * the defaults (dry, auto) and Dox cannot make a brief live.
 */
export async function requireDoxBriefBinding(headers: Hdrs, projectId: string, db: Db = prisma): Promise<void> {
  const header = doxProjectOf(headers);
  if (!header) return refuse('Dox starts a brief for one project at a time: send the x-dox-project header.', 'dox_no_project');
  if (header !== projectId.toLowerCase()) return refuse('That is not the project Dox is working on.', 'dox_outside_project');
  const project = await db.project.findFirst({ where: { id: header, is_deleted: false }, select: { status: true } });
  if (!project) return refuse('That is not the project Dox is working on.', 'dox_outside_project');
  if (!(DOX_LIVE_PROJECT_STATUSES as readonly string[]).includes(project.status)) {
    return refuse(`Dox does not start a brief for a project that is ${project.status}: only ready, in progress or in review.`, 'dox_project_closed');
  }
}

/**
 * A write that reaches any live project, not only the one in play (Mike, 2026-11-19, on the client email loop: "let's give Dox the power he needs
 * to make this happen"): a task create, a comment, a question, an answer. The project must exist and be live (ready, in progress or review), and a
 * DRY pass that is open on it still writes nothing (Dox is rehearsing there). No header and no live pass are needed.
 */
export async function requireLiveProject(projectId: unknown, db: Db = prisma): Promise<PlayProject> {
  if (typeof projectId !== 'string' || !UUID_RE.test(projectId)) return badBody('project_id is a project id.');
  const project = await db.project.findFirst({ where: { id: projectId, is_deleted: false }, select: { id: true, status: true, type: true, client_id: true, name: true } });
  if (!project) return refuse('That project does not exist.', 'dox_outside_project');
  if (!(DOX_LIVE_PROJECT_STATUSES as readonly string[]).includes(project.status)) {
    return refuse(`Dox does not write to a project that is ${project.status}: only ready, in progress or in review.`, 'dox_project_closed');
  }
  if (!(await openDoxPass(db, project.id, new Date(), { live: true })) && (await openDoxPass(db, project.id))) {
    return refuse('The open pass on this project is dry: a dry pass writes nothing. Start a live pass to write.', 'dox_pass_dry');
  }
  return project as PlayProject;
}

// ---------------------------------------------------------------- card passes

/** The statuses a card is in while Dox works it: released (not_started) or picked up (in_progress). */
export const DOX_CARD_STATUSES = ['not_started', 'in_progress'] as const;

/** The open statuses a task Dox filed for Mike can be closed from: anything but Triage, done and abandoned. */
export const DOX_MIKE_TASK_CLOSABLE_STATUSES = ['not_started', 'in_progress', 'blocked', 'review'] as const;

/**
 * A task Dox filed for Mike: created by Dox's user and assigned to Mike. When its cause is gone Dox marks it done himself, so it leaves Mike's
 * list without Mike or another key closing it (handbook 12c; Mike, 2026-12-01, "Yes, do it" on the Bedrock documentation project report).
 * Only the status, only to done: Mike's other tasks, a staff task and another agent's task stay closed to Dox.
 */
export function doxFiledForMike(existing: Pick<DoxTaskHead, 'created_by_id' | 'assignee_id'>): boolean {
  return existing.created_by_id === DOX_USER_ID && existing.assignee_id === MIKE_USER_ID;
}

/** The card header's id, or null. */
export function doxCardOf(headers: Hdrs): string | null {
  return uuidHeader(headers, DOX_CARD_HEADER);
}

export interface CardInPlay {
  id: string;
  title: string;
  status: string;
  tags: string[];
  client_id: string | null;
}

/** A card Dox may work through a card pass: released from Triage, assigned to Dox, not finished, no project yet, not deleted. Null when it is not. */
export async function loadCardForPass(db: Db, taskId: string): Promise<CardInPlay | null> {
  const card = await db.task.findFirst({
    where: {
      id: taskId,
      is_deleted: false,
      project_id: null,
      assignee_id: DOX_USER_ID,
      status: { in: [...DOX_CARD_STATUSES] },
      tags: { has: FROM_TRIAGE_TAG },
    },
    select: { id: true, title: true, status: true, tags: true, client_id: true },
  });
  return card;
}

/**
 * The open card pass for a card (or null): started through the dox lane, not finished, not older than DOX_PASS_MAX_AGE_MS, naming this card.
 * `live: true` counts only a live one (every write needs one).
 */
export async function openCardPass(db: Db, taskId: string, now: Date = new Date(), opts: { live?: boolean } = {}): Promise<{ id: string; mode: string } | null> {
  const rows = await db.engagementPass.findMany({
    where: {
      task_id: taskId,
      brief_id: null,
      finished_at: null,
      started_at: { gte: new Date(now.getTime() - DOX_PASS_MAX_AGE_MS) },
      lane: { contains: DOX_LANE },
      ...(opts.live ? { mode: 'live' } : {}),
    },
    select: { id: true, lane: true, mode: true },
    take: 10,
  });
  return rows.find((r) => isDoxLaneValue(r.lane)) ?? null;
}

/**
 * The card this Dox write is bound to: the x-dox-card header names it, it is a released card assigned to Dox with no project, and Dox holds an open LIVE
 * card pass on it. Mike's release of the card is the yes, so a card pass is live without a brief. Refuses with a code that says which part failed.
 */
export async function requireCardInPlay(headers: Hdrs, expect?: string | null, db: Db = prisma): Promise<CardInPlay> {
  const header = doxCardOf(headers);
  if (!header) return refuse('Dox works one released card at a time: send the x-dox-card header.', 'dox_no_card');
  if (expect && header !== expect.toLowerCase()) return refuse('That is not the card Dox is working on.', 'dox_outside_card');
  const card = await loadCardForPass(db, header);
  if (!card) return refuse('That is not a released card assigned to Dox with no project.', 'dox_card_closed');
  if (!(await openCardPass(db, card.id, new Date(), { live: true }))) {
    if (await openCardPass(db, card.id)) return refuse('The open pass on this card is dry: a dry pass writes nothing. Start a live card pass to write.', 'dox_pass_dry');
    return refuse('Start a card pass on this card first (POST /api/tasks/:id/card-pass): Dox writes to a card with no project only while a live pass it started is open.', 'dox_no_pass');
  }
  return card;
}

/** True when the header names this very card and a live card pass is open on it (no refusal: the caller decides what it unlocks). */
async function cardPassIsLive(headers: Hdrs, cardId: string | undefined, db: Db): Promise<boolean> {
  if (!cardId || doxCardOf(headers) !== cardId.toLowerCase()) return false;
  if (!(await loadCardForPass(db, cardId))) return false;
  return !!(await openCardPass(db, cardId, new Date(), { live: true }));
}

// ---------------------------------------------------------------- tasks

const POST_TASK_FIELDS = new Set([
  'title', 'description', 'status', 'priority', 'project_id', 'phase_id', 'phase', 'assignee_id', 'function_id', 'due_date',
  'tags', 'blocked_by_ids', 'energy_estimate', 'mystery_factor', 'battery_impact', 'sop_id', 'notes', 'requirements', 'sort_order', 'plan_item_ids',
  // a client's standalone task and a Triage card name their client and site; an email-sourced one carries the email it came from
  'client_id', 'site_id', 'source', 'source_ref', 'source_rfc', 'source_key',
]);
/** What a task Dox files may say it came from. Never `portal`: a portal request is the client's own, filed by the portal. */
const DOX_TASK_SOURCES = ['email', 'internal'] as const;
/** On a Triage card Dox files: no owner, no order, no plan links. Mike sorts the card; the rest comes when he releases it. */
// sop_id too: an SOP's function auto-assigns the card to the project's team member for that function.
const DOX_TRIAGE_CLOSED_FIELDS = ['assignee_id', 'function_id', 'sop_id', 'blocked_by_ids', 'plan_item_ids', 'phase_id', 'phase', 'sort_order', 'site_id'] as const;
/**
 * phase_id is not here on purpose: the task patch schema has no phase_id (it was silently dropped), and widening that shared schema for every
 * caller is not this lane's call. A phase is set when the task is created (POST validates it belongs to the project); moving a task to another
 * phase is refused with a clear message (dox_field_closed) rather than ignored.
 */
const PATCH_TASK_FIELDS = new Set(['assignee_id', 'due_date', 'blocked_by_ids', 'phase', 'tags_add', 'tags_remove', 'status', 'plan_item_ids']);
/**
 * The text of a task Dox filed himself, while nobody has started it: its description and its checklist. Setup writes them right after the create
 * (the spec's checklist; the work's "Finalized by" line linking the step it just filed). Only on his own from-dox task of the project in play
 * (the binding below), not started or blocked, and never one a client can see. Task fc577002.
 */
const DOX_OWN_TEXT_FIELDS = new Set(['description', 'requirements']);
const DOX_OWN_TEXT_STATUSES = ['not_started', 'blocked'] as const;
/** A task whose description and checklist Dox may still write: he filed it (from-dox), it belongs to a project, and nobody has started it. */
export function doxOwnUnstartedTask(existing: Pick<DoxTaskHead, 'created_by_id' | 'tags' | 'project_id' | 'status'>): boolean {
  return existing.created_by_id === DOX_USER_ID && existing.tags.includes(FROM_DOX_TAG) && !!existing.project_id && (DOX_OWN_TEXT_STATUSES as readonly string[]).includes(existing.status);
}

export interface DoxTaskHead {
  id?: string;
  status: string;
  project_id: string | null;
  tags: string[];
  assignee_id?: string | null;
  /** Who filed the task. Dox closes a task he filed for Mike once its cause is gone (doxFiledForMike). Left out, the task counts as not his. */
  created_by_id?: string | null;
  updated_at?: Date | string | null;
  /** What the portal's own visibility rules read (lib/portal/visibility.ts). Left out, the task counts as not shown. */
  requested_by_contact_id?: string | null;
  client_visible?: boolean | null;
  staging_preview_url?: string | null;
  approved?: boolean | null;
  client_approved_at?: Date | string | null;
}

/** The tags a created task may carry: nothing outside the allow-list above. Returns the list to store. Pure. */
export function checkCreateTags(tags: unknown): string[] {
  if (tags === undefined || tags === null) return [];
  if (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string')) return badBody('tags is a list of strings.');
  const out: string[] = [];
  for (const t of tags as string[]) {
    const ok = t === FROM_DOX_TAG || isTierTag(t) || isRepoTag(t) || (DOX_MARK_TAGS as readonly string[]).includes(t) || (t.startsWith(SETUP_TAG_PREFIX) && UUID_RE.test(t.slice(SETUP_TAG_PREFIX.length)));
    if (!ok) return refuse(`Dox cannot put the tag "${t}" on a new task: only ${FROM_DOX_TAG}, ${DOX_MARK_TAGS.join(', ')}, ${SETUP_TAG_PREFIX}<card id> one of ${DOX_TIER_TAGS.join(', ')} and one ${DOX_REPO_TAG_PREFIX}<name>.`, 'dox_tag_closed');
    if (!out.includes(t)) out.push(t);
  }
  if (out.filter(isTierTag).length > 1) return refuse('A task carries one tier tag.', 'dox_tag_closed');
  if (out.filter(isRepoTag).length > 1) return refuse('A task carries one repo tag.', 'dox_tag_closed');
  return out;
}

/** The blocker ids of a blocked_by_ids value (connect + disconnect), after a shape check. */
function blockerIdsOf(v: unknown): { connect: string[]; disconnect: string[] } {
  const o = requireObject(v);
  const pick = (k: string): string[] => {
    const x = o[k];
    if (x === undefined) return [];
    if (!Array.isArray(x) || !x.every((i) => typeof i === 'string' && UUID_RE.test(i))) return badBody(`blocked_by_ids.${k} is a list of task ids.`);
    return x as string[];
  };
  for (const k of Object.keys(o)) if (k !== 'connect' && k !== 'disconnect') badBody(`blocked_by_ids has only connect and disconnect, not "${k}".`);
  return { connect: pick('connect'), disconnect: pick('disconnect') };
}

/** Every blocker a connect names must be a task of the project in play (a dependency never reaches into another project). */
async function requireBlockersInProject(db: Db, ids: string[], projectId: string): Promise<void> {
  if (ids.length === 0) return;
  const found = await db.task.count({ where: { id: { in: ids }, project_id: projectId, is_deleted: false } });
  if (found !== new Set(ids).size) refuse('A blocker must be a task of the project Dox is working on.', 'dox_outside_project');
}

/**
 * Who a task may be assigned to. Bast (assigning agent work is Dox's job; the owner's release of the card was the yes), Dox himself (the project
 * report task, Addendum 8) or a staff user. Never another bot user, never an id that is not an active user (a client contact is not one), never nobody-by-typo. Assigning to Bast is allowed only
 * inside a project with an open pass (the caller has already established that) and returns true so the task can be tagged from-dox.
 */
async function checkAssignee(db: Db, assigneeId: unknown, opts: { inProject: boolean }): Promise<{ toBast: boolean }> {
  if (assigneeId === null) return { toBast: false };
  if (typeof assigneeId !== 'string' || !UUID_RE.test(assigneeId)) return badBody('assignee_id is a user id.');
  const user = await db.user.findFirst({ where: { id: assigneeId, is_active: true }, select: { id: true } });
  if (!user) return badBody('assignee_id must be an active staff user (a client contact is not one).', 'dox_assignee_closed');
  if (BOT_USER_IDS.includes(assigneeId)) {
    if (assigneeId === DOX_USER_ID) return { toBast: false };
    if (assigneeId !== BAST_USER_ID) return refuse('Dox assigns work to Bast, to himself or to a person, never to another bot user.', 'dox_assignee_closed');
    if (!opts.inProject) return refuse('Dox assigns agent work to Bast only inside a project it holds a pass on.', 'dox_assignee_closed');
    return { toBast: true };
  }
  return { toBast: false };
}

/** The phase must belong to the project the task is created in. */
async function requirePhaseInProject(db: Db, phaseId: unknown, projectId: string): Promise<void> {
  if (phaseId === undefined || phaseId === null) return;
  if (typeof phaseId !== 'string' || !UUID_RE.test(phaseId)) return badBody('phase_id is a phase id.');
  const n = await db.projectPhase.count({ where: { id: phaseId, project_id: projectId } });
  if (n !== 1) refuse('That phase is not a phase of this project.', 'dox_outside_project');
}

/**
 * plan_item_ids: the requirements a task serves. A list of ids (at most 50), each a TaskPlanItem of the setup card of the project in play (the project's
 * card of kind project_setup). An id from any other card, or from another project, is refused. Returns the de-duplicated list.
 */
async function checkPlanItemIds(db: Db, raw: unknown, projectId: string): Promise<string[]> {
  if (!Array.isArray(raw) || raw.length > 50 || !raw.every((i) => typeof i === 'string' && UUID_RE.test(i))) return badBody('plan_item_ids is a list of plan item ids (50 at most).');
  const ids = [...new Set((raw as string[]).map((i) => i.toLowerCase()))];
  if (ids.length === 0) return [];
  const found = await db.taskPlanItem.count({
    where: { id: { in: ids }, task: { project_id: projectId, triage_kind: 'project_setup', is_deleted: false } },
  });
  if (found !== ids.length) refuse('A plan item named in plan_item_ids must be a line of this project\'s setup card.', 'dox_plan_item_closed');
  return ids;
}

/** The client a standalone task or a Triage card names: an id of a client that exists. */
async function requireClient(db: Db, clientId: unknown): Promise<string> {
  if (typeof clientId !== 'string' || !UUID_RE.test(clientId)) return badBody('client_id is a client id.');
  const n = await db.client.count({ where: { id: clientId, is_deleted: false } });
  if (n !== 1) return refuse('That client does not exist.', 'dox_outside_project');
  return clientId;
}

/** A site named on a standalone task must be a site of that task's client. */
async function requireSiteOfClient(db: Db, siteId: unknown, clientId: string): Promise<void> {
  if (siteId === undefined || siteId === null) return;
  if (typeof siteId !== 'string' || !UUID_RE.test(siteId)) badBody('site_id is a site id.');
  const n = await db.site.count({ where: { id: siteId as string, client_id: clientId, is_deleted: false } });
  if (n !== 1) refuse('That site is not a site of this client.', 'dox_outside_project');
}

/**
 * POST /api/tasks as Dox. Three shapes, all born not_started (or triage) and none ever client-visible (no portal source, no requester, no flag):
 *   1. A task on ANY live project (no pass or header needed; a dry pass open on the project still writes nothing). The project gives the client.
 *   2. A client's standalone task: no project, a client_id, and optionally one of that client's sites. Assigned to Bast with a site, this is the hand-off
 *      to the change-request lane: the worker stages the change and shows the client (handbook 6a).
 *   3. A Triage card (status triage): an idea or new work parked for Mike, with no owner, no order and no plan links. Mike sorts it.
 * Returns the body to use.
 */
export async function guardDoxTaskCreate(auth: LaneAuth, headers: Hdrs, rawBody: unknown, db: Db = prisma): Promise<Record<string, unknown>> {
  if (!isDoxLane(auth)) return rawBody as Record<string, unknown>;
  const body = requireObject(rawBody);
  for (const k of Object.keys(body)) {
    if (!POST_TASK_FIELDS.has(k)) refuse(`Dox cannot set "${k}" on a new task.`, 'dox_field_closed');
  }
  if (body.source !== undefined && !(DOX_TASK_SOURCES as readonly unknown[]).includes(body.source)) {
    refuse('A task Dox files comes from an email or is internal, never a portal request.', 'dox_field_closed');
  }
  if (body.status !== undefined && body.status !== 'not_started' && body.status !== 'triage') {
    refuse('Dox creates tasks as not_started, or files a card into Triage; never any other status.', 'dox_status_closed');
  }
  // Fable is carried, never chosen: pulled out here, checked against Mike's call on the project's setup card below, and put back once it passes.
  const rawTags = Array.isArray(body.tags) ? (body.tags as unknown[]) : body.tags;
  const wantsFable = Array.isArray(rawTags) && rawTags.includes(FABLE_TIER_TAG);
  const tags = checkCreateTags(wantsFable ? (rawTags as unknown[]).filter((t) => t !== FABLE_TIER_TAG) : body.tags);
  if (wantsFable && tags.some(isTierTag)) refuse('A task carries one tier tag.', 'dox_tag_closed');
  if (wantsFable && (body.status === 'triage' || body.project_id === undefined || body.project_id === null)) {
    refuse(`${FABLE_TIER_TAG} goes only on a task of a project whose setup card Mike tagged for Fable.`, 'dox_tag_closed');
  }
  const markFromDox = () => {
    if (!tags.includes(FROM_DOX_TAG)) tags.push(FROM_DOX_TAG);
  };
  const hasProject = body.project_id !== undefined && body.project_id !== null;

  if (body.status === 'triage') {
    for (const k of DOX_TRIAGE_CLOSED_FIELDS) {
      if (body[k] !== undefined && body[k] !== null) refuse(`A Triage card Dox files has no "${k}": Mike sorts the card and the rest comes when he releases it.`, 'dox_triage_closed');
    }
    if (tags.some((t) => t.startsWith(SETUP_TAG_PREFIX))) refuse('A Triage card carries no setup tag.', 'dox_tag_closed');
    if (hasProject) {
      const project = await requireLiveProject(body.project_id, db);
      if (body.client_id !== undefined && body.client_id !== null && body.client_id !== project.client_id) refuse('The client must be the project\'s own client.', 'dox_outside_project');
    } else if (body.client_id !== undefined && body.client_id !== null) {
      await requireClient(db, body.client_id);
    }
    markFromDox();
    return { ...body, status: 'triage', tags };
  }

  if (!hasProject) {
    // A client's standalone task (shape 2).
    const clientId = await requireClient(db, body.client_id);
    await requireSiteOfClient(db, body.site_id, clientId);
    for (const k of ['phase_id', 'phase', 'plan_item_ids', 'blocked_by_ids'] as const) {
      if (body[k] !== undefined && body[k] !== null) refuse(`A task with no project has no "${k}".`, 'dox_field_closed');
    }
    if (tags.some((t) => t.startsWith(SETUP_TAG_PREFIX))) refuse('A setup tag names a card of a project; this task has no project.', 'dox_tag_closed');
    if (body.assignee_id !== undefined) await checkAssignee(db, body.assignee_id, { inProject: true });
    markFromDox();
    return { ...body, project_id: null, status: 'not_started', tags };
  }

  // A task on a live project (shape 1). The project gives the client and the site.
  for (const k of ['client_id', 'site_id'] as const) {
    if (body[k] !== undefined && body[k] !== null) refuse(`A project task takes its ${k === 'client_id' ? 'client' : 'site'} from the project.`, 'dox_field_closed');
  }
  const project = await requireLiveProject(body.project_id, db);
  if (wantsFable) {
    await requireMikesFableCall(db, project.id);
    tags.push(FABLE_TIER_TAG);
  }
  for (const t of tags) {
    if (!t.startsWith(SETUP_TAG_PREFIX)) continue;
    const card = await db.task.count({ where: { id: t.slice(SETUP_TAG_PREFIX.length), project_id: project.id, is_deleted: false } });
    if (card !== 1) refuse('A setup tag must name a card of the project the task is filed on.', 'dox_tag_closed');
  }
  const assign = body.assignee_id === undefined ? { toBast: false } : await checkAssignee(db, body.assignee_id, { inProject: true });
  await requirePhaseInProject(db, body.phase_id, project.id);
  if (body.blocked_by_ids !== undefined) {
    const raw = body.blocked_by_ids;
    const ids = Array.isArray(raw) ? raw : (raw as { connect?: unknown }).connect;
    if (!Array.isArray(ids) || !ids.every((i) => typeof i === 'string' && UUID_RE.test(i))) badBody('blocked_by_ids is a list of task ids.');
    await requireBlockersInProject(db, ids as string[], project.id);
  }
  if (assign.toBast) markFromDox();
  const planItems = body.plan_item_ids === undefined ? {} : { plan_item_ids: await checkPlanItemIds(db, body.plan_item_ids, project.id) };
  return { ...body, ...planItems, status: 'not_started', tags };
}

/**
 * PATCH /api/tasks/:id/triage as Dox: the kind of a Triage card he filed himself (created by his user, tagged from-dox), and nothing else. Linking a
 * project, the dates and the shape stay with Mike, the chat and the triage desk.
 */
export function guardDoxTriagePatch(auth: Pick<AuthPayload, 'lane' | 'userId'>, rawBody: unknown, card: { created_by_id: string | null; tags: string[] }): void {
  if (!isDoxLane(auth)) return;
  const body = requireObject(rawBody);
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'kind') refuse('On a Triage card Dox sets the kind only.', 'dox_triage_closed');
  if (card.created_by_id !== auth.userId || !card.tags.includes(FROM_DOX_TAG)) refuse('Dox sets the kind only on a Triage card he filed.', 'dox_triage_closed');
}

/** True when a bot-held task's hold is dead: no live linked session (the snapshot's own rule) and no movement (task update or comment) for 48 hours. */
export async function holdIsDead(db: Db, task: { id: string; project_id: string | null; assignee_id: string | null; updated_at: Date | string | null }, now: Date = new Date()): Promise<boolean> {
  if (!task.assignee_id || !BOT_USER_IDS.includes(task.assignee_id)) return false;
  const live = await liveSessionTaskIds(db as never, [{ id: task.id, project_id: task.project_id }]);
  if (live.has(task.id)) return false;
  const newest = await db.comment.findFirst({ where: { task_id: task.id }, orderBy: { created_at: 'desc' }, select: { created_at: true } });
  const moved = Math.max(task.updated_at ? new Date(task.updated_at).getTime() : 0, newest?.created_at.getTime() ?? 0);
  return now.getTime() - moved >= DOX_HOLD_DEAD_MS;
}

/**
 * PATCH /api/tasks/:id as Dox. Allowed: assignee, due date, blockers (on a task that is not started or blocked), take a dead session hold or
 * needs-pm-release off, hand a bot-held task with a dead hold back to not_started, the looks-done tag on a Triage card, and mark done a task he
 * filed for Mike (the status alone). Returns the body to
 * hand to the patch (tags_add and tags_remove become `tags`).
 */
export async function guardDoxTaskPatch(auth: LaneAuth, headers: Hdrs, rawBody: unknown, existing: DoxTaskHead, db: Db = prisma): Promise<Record<string, unknown>> {
  if (!isDoxLane(auth)) return rawBody as Record<string, unknown>;
  const body = requireObject(rawBody);
  for (const k of Object.keys(body)) {
    if (k === 'phase_id') refuse('Dox sets a task\'s phase when it creates the task; moving it to another phase is not something this lane does.', 'dox_field_closed');
    if (DOX_OWN_TEXT_FIELDS.has(k) && doxOwnUnstartedTask(existing)) continue;
    if (!PATCH_TASK_FIELDS.has(k)) refuse(`Dox cannot change "${k}" on a task.`, 'dox_field_closed');
  }
  if ((body.tags_add !== undefined && !Array.isArray(body.tags_add)) || (body.tags_remove !== undefined && !Array.isArray(body.tags_remove))) {
    refuse('tags_add and tags_remove are lists.', 'dox_field_closed');
  }
  let add = Array.isArray(body.tags_add) ? (body.tags_add as unknown[]) : [];
  const remove = Array.isArray(body.tags_remove) ? (body.tags_remove as unknown[]) : [];

  // A card Mike tagged for Fable keeps that tier: choosing Fable is his call, so on any card, Triage included, Dox neither replaces it nor sits a second tier beside it.
  if (add.some((t) => typeof t === 'string' && t.startsWith('tier:')) && existing.tags.includes(FABLE_TIER_TAG)) refuse('This card carries tier:frontier, which Mike set. Dox does not change its tier.', 'dox_tag_closed');
  // A Triage card: the looks-done mark and nothing else, on any card (it is how Dox says "this looks finished").
  if (existing.status === 'triage') {
    const only = Object.keys(body).every((k) => k === 'tags_add');
    if (!only || add.length === 0 || !add.every((t) => t === LOOKS_DONE_TAG)) refuse('On a Triage card Dox can only mark it looks-done.', 'dox_triage_closed');
    return { tags: [...new Set([...existing.tags, LOOKS_DONE_TAG])] };
  }
  // Fable is carried, never chosen: set aside here, checked against Mike's call on the project's setup card once the project binding is known, and
  // set after the other tags. It is a tier, so it replaces the card's tier tag and never sits beside a second one.
  const wantsFable = add.includes(FABLE_TIER_TAG);
  if (wantsFable) {
    add = add.filter((t) => t !== FABLE_TIER_TAG);
    if (add.some(isTierTag)) refuse('A task carries one tier tag.', 'dox_tag_closed');
    if (!existing.project_id || existing.tags.includes(FROM_TRIAGE_TAG)) refuse(`${FABLE_TIER_TAG} goes only on a task of a project whose setup card Mike tagged for Fable, never on the setup card itself.`, 'dox_tag_closed');
  }
  // Off a Triage card the only tags Dox adds are a card's model tier and its repo (one of each, and each replaces the one the card had), and on a
  // project's setup card the setup calls (no-architecture-spec, and one of project:build or project:job, which replace each other).
  if (!add.every((t) => isTierTag(t) || isRepoTag(t) || isSetupCallTag(t)) || add.filter(isTierTag).length > 1 || add.filter(isRepoTag).length > 1 || add.filter(isProjectKindTag).length > 1) {
    refuse(`Dox adds one tier tag to a task (${DOX_TIER_TAGS.join(', ')}), one repo tag (repo:<name>), the setup calls (${DOX_SETUP_CALL_TAGS.join(', ')}, one of the last two) to a project's setup card, and the looks-done tag to Triage cards only.`, 'dox_tag_closed');
  }
  // The setup calls go only on a project's setup card: released from Triage (from-triage) and on a project. That the project is the one in play is
  // the binding below (requireProjectInPlay against the card's own project).
  if ([...add, ...remove].some(isSetupCallTag) && !(existing.project_id && existing.tags.includes(FROM_TRIAGE_TAG))) {
    refuse(`${DOX_SETUP_CALL_TAGS.join(', ')} go only on a project's setup card (the card released from Triage on that project).`, 'dox_tag_closed');
  }
  // A task a client can see today: nothing the portal or a client email renders may change through this lane (its status, or a tag the portal reads).
  // The text fields (title, client title) and the routing fields are not on this lane's patch list at all (dox_field_closed above); the description
  // and checklist only on his own unstarted task, and never on one shown here.
  if (isShownInPortal(existing)) {
    const ownText = Object.keys(body).filter((k) => DOX_OWN_TEXT_FIELDS.has(k));
    if (ownText.length > 0) refuse(`A client can see this task, so Dox does not change its ${ownText.join(' or ')}.`, 'dox_client_closed');
    const changedNames = [...(body.status !== undefined ? ['status'] : []), ...(remove.length > 0 ? ['tags'] : [])];
    const touched = renderedFieldsTouched(changedNames, { before: existing.tags, after: existing.tags.filter((t) => !remove.includes(t)) }, { strict: true });
    if (touched.length > 0) refuse(`A client can see this task, so Dox does not change what the portal shows of it (${touched.join(', ')}).`, 'dox_client_closed');
  }
  for (const t of remove) {
    if (!(DOX_REMOVABLE_TAGS as readonly unknown[]).includes(t) && !isTierTag(t) && !isRepoTag(t) && !isSetupCallTag(t)) refuse('Dox can take off only a dead session hold (cockpit-owned), needs-pm-release, awaiting-clarification (once answered), or a tier, repo or setup call tag he may set.', 'dox_tag_closed');
  }
  // awaiting-clarification comes off only a card that is parked on that question alone: needs-mike is Mike's own hold and cockpit-owned is a live
  // session's, and neither is Dox's to lift (a tag Mike set stays until he says otherwise).
  if (remove.includes(AWAITING_CLARIFICATION_TAG) && (existing.tags.includes('needs-mike') || existing.tags.includes('cockpit-owned'))) {
    refuse('awaiting-clarification does not come off a card that also carries needs-mike or cockpit-owned: those are not Dox\'s to lift.', 'dox_tag_closed');
  }
  // needs-pm-release comes off only a card the owner released from Triage (tag from-triage): Dox is picking it up.
  if (remove.includes(PM_RELEASE_TAG) && !existing.tags.includes(FROM_TRIAGE_TAG)) {
    refuse('needs-pm-release comes off only a card that was released from Triage.', 'dox_tag_closed');
  }

  // A task Dox filed for Mike whose cause is gone: Dox marks it done, and that is all he does to it. It needs no project in play or card pass,
  // because the task is his own filing; the body is the status alone so nothing else of Mike's task changes.
  if (body.status === 'done' && Object.keys(body).length === 1 && doxFiledForMike(existing)) {
    if (!(DOX_MIKE_TASK_CLOSABLE_STATUSES as readonly string[]).includes(existing.status)) refuse(`Dox does not close a task that is ${existing.status}.`, 'dox_status_closed');
    return { status: 'done' };
  }

  // The project binding: a task of a project is Dox's only inside the project in play (live, open pass). A card with no project is Dox's only
  // when it was released from Triage (tag from-triage).
  if (existing.project_id) {
    await requireProjectInPlay(headers, existing.project_id, db);
    if (wantsFable) await requireMikesFableCall(db, existing.project_id, existing.id);
  } else if (!existing.tags.includes(FROM_TRIAGE_TAG)) {
    refuse('That task is outside what Dox sets up.', 'dox_outside_project');
  }
  // A card with no project that Dox holds a live card pass on: his own card. It unlocks handing the card to Bast and marking it done.
  const cardPass = !existing.project_id && (await cardPassIsLive(headers, existing.id, db));

  if (body.plan_item_ids !== undefined) {
    if (!existing.project_id) refuse('A card with no project has no setup card to link to.', 'dox_outside_project');
    body.plan_item_ids = await checkPlanItemIds(db, body.plan_item_ids, existing.project_id!);
  }

  let assignToBast = false;
  if (body.assignee_id !== undefined) assignToBast = (await checkAssignee(db, body.assignee_id, { inProject: !!existing.project_id || cardPass })).toBast;

  if (body.blocked_by_ids !== undefined) {
    const b = blockerIdsOf(body.blocked_by_ids);
    if (b.connect.length + b.disconnect.length > 0) {
      // Connecting an unfinished blocker moves a task to blocked on its own (no status field needed), so only a task that is not started or already blocked.
      if (!['not_started', 'blocked'].includes(existing.status)) refuse(`Dox changes blockers only on a task that is not started or blocked, not on one that is ${existing.status}.`, 'dox_status_closed');
      if (existing.project_id) await requireBlockersInProject(db, b.connect, existing.project_id);
      else if (b.connect.length > 0) refuse('A card with no project has no blockers to connect.', 'dox_outside_project');
    }
  }

  // His own setup card: released from Triage, assigned to Dox, and its project is the one in play (the live pass was required above). Setup ends
  // by closing it (skills/dox/jobs/setup.md, step 11). Before this a card that had its project could never be closed by Dox, so the runner sent
  // an Opus setup pass at it three times a day for ever.
  const ownSetupCard = !!existing.project_id && existing.tags.includes(FROM_TRIAGE_TAG) && existing.assignee_id === DOX_USER_ID;

  if (body.status === 'done') {
    if (!cardPass && !ownSetupCard) refuse('Dox marks done only his own released card (one with no project through a live card pass on it, x-dox-card, or the setup card of the project in play), or a task he filed for Mike, with the status alone.', 'dox_status_closed');
    if (!(DOX_CARD_STATUSES as readonly string[]).includes(existing.status)) refuse(`Dox does not close a card that is ${existing.status}.`, 'dox_status_closed');
  } else if (body.status !== undefined) {
    if (body.status !== 'not_started' || existing.status !== 'in_progress') refuse('Dox can only return an in_progress task to not_started.', 'dox_status_closed');
    // Hand-back is for a dead agent hold only: the assignee is a bot user, no live session, no movement for 48 hours. Never a person's task.
    const dead = existing.id && (await holdIsDead(db, { id: existing.id, project_id: existing.project_id, assignee_id: existing.assignee_id ?? null, updated_at: existing.updated_at ?? null }));
    if (!dead) refuse('Dox hands a task back only when a bot holds it and the hold is dead: no live session and no movement for 48 hours. A person\'s task is theirs.', 'dox_status_closed');
  }

  const out: Record<string, unknown> = { ...body };
  delete out.tags_add;
  delete out.tags_remove;
  let tags = existing.tags;
  if (remove.length > 0) tags = tags.filter((t) => !remove.includes(t));
  const sameKind = (a: string, t: string): boolean => (isTierTag(a) ? isTierTag(t) : isRepoTag(a) ? isRepoTag(t) : isProjectKindTag(a) && isProjectKindTag(t));
  for (const a of add as string[]) tags = [...tags.filter((t) => !sameKind(a, t) && t !== a), a];
  if (wantsFable) tags = [...tags.filter((t) => !isTierTag(t) && t !== FABLE_TIER_TAG), FABLE_TIER_TAG];
  if (assignToBast && !tags.includes(FROM_DOX_TAG)) tags = [...tags, FROM_DOX_TAG];
  if (tags !== existing.tags) out.tags = tags;
  return out;
}

/**
 * A comment or a question on a task as Dox: on a task of ANY live project (no pass or header needed; a dry pass open on it still writes nothing),
 * never on a task of a quote, queue, suspended or finished project. A Triage card or a task with no project (a client's standalone task) is open.
 */
export async function guardDoxTaskWrite(auth: LaneAuth, _headers: Hdrs, task: { status: string; project_id: string | null }, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  if (task.status === 'triage' || !task.project_id) return;
  await requireLiveProject(task.project_id, db);
}

/**
 * A write to a task's PLAN as Dox (lib/tasks/plan.ts): still bound to the project in play (header and an open live pass), as before 2026-11-19. A Triage
 * card or a card with no project is open. The plan is what Mike released; editing it stays a pass's work.
 */
export async function guardDoxPlanWrite(auth: LaneAuth, headers: Hdrs, task: { status: string; project_id: string | null }, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  if (task.status === 'triage' || !task.project_id) return;
  await requireProjectInPlay(headers, task.project_id, db);
}

/** The task a Dox question write is about, as the question routes have it (checkTaskAccess returns the whole row). */
export interface DoxQuestionTask {
  id: string;
  status: string;
  project_id: string | null;
  client_id: string | null;
  tags: string[];
}

/**
 * Where Dox may close a question (answer it, or change or withdraw it): a task of a live project, or a CLIENT'S standalone task (no project, a client).
 * Never a Triage card, never an internal standalone card, and never a task held for Mike: a `needs-mike` tag means its questions are his to close
 * (an answer or a withdrawal would lift his hold, or leave the card held with nothing open).
 */
async function requireQuestionCloseable(auth: LaneAuth, headers: Hdrs, task: DoxQuestionTask, db: Db): Promise<void> {
  if (task.tags.includes('needs-mike')) refuse('This task is held for Mike: its questions are his to close. Leave what you found as a comment.', 'dox_mike_hold');
  if (!task.project_id && !task.client_id) refuse('A standalone task with no client is internal: its questions are Mike\'s.', 'dox_outside_project');
  await guardDoxTaskWrite(auth, headers, task, db);
}

/**
 * POST /api/tasks/:id/questions/:qid/answer as Dox: closing a question that someone outside Citadel answered (a client email, most often). Not on a
 * Triage card (those questions are Mike's); on a task of a live project or a client's standalone task that is not held for Mike. The answer's source is
 * required and checked in lib/tasks/questions.ts (who said it, their words, when; only an open or defaulted question); it is never recorded as Mike's word.
 */
export async function guardDoxAnswer(auth: LaneAuth, headers: Hdrs, task: DoxQuestionTask, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  if (task.status === 'triage') refuse('A question on a Triage card is Mike\'s to answer.', 'dox_triage_closed');
  await requireQuestionCloseable(auth, headers, task, db);
}

/**
 * A project question as Dox (POST /api/projects/:id/questions, its answer and its PATCH): on a live project only (ready, in progress or review), with
 * no header or pass, the same reach a card question has (a dry pass open on the project still writes nothing). What he may change on a question
 * he did not ask is decided in lib/projects/project-questions.ts.
 */
export async function guardDoxProjectQuestion(auth: LaneAuth, projectId: string, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  await requireLiveProject(projectId, db);
}

/**
 * PATCH /api/tasks/:id/questions/:qid as Dox. Withdraw a question nobody needs answered any more: on a task of a live project or a client's standalone task
 * that is not held for Mike. Change a question's Context: only a question he asked himself. On a Triage card: only a question he asked himself.
 */
export async function guardDoxQuestionPatch(auth: LaneAuth, headers: Hdrs, task: DoxQuestionTask, qid: string, body: { withdraw?: boolean }, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  if (!UUID_RE.test(qid)) return; // the route answers 404
  const q = await db.taskQuestion.findFirst({ where: { id: qid, task_id: task.id }, select: { asked_by_lane: true } });
  if (!q) return; // the route answers 404
  const own = isDoxLaneValue(q.asked_by_lane);
  if (task.status === 'triage') {
    if (!own) refuse('On a Triage card Dox changes only a question he asked.', 'dox_triage_closed');
    return;
  }
  if (!body.withdraw && !own) refuse('Dox changes the wording of his own questions only; another\'s he can withdraw once it is answered elsewhere.', 'dox_question_closed');
  await requireQuestionCloseable(auth, headers, task, db);
}

/** POST /api/meetings/:id/projects as Dox: link a meeting to a project it covered. Both must exist; a link is added, never removed (no DELETE on the lane). */
export async function guardDoxMeetingLink(auth: LaneAuth, meetingId: string, rawBody: unknown, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  const body = requireObject(rawBody);
  if (Object.keys(body).some((k) => k !== 'project_id')) refuse('Dox links a meeting to a project: send project_id only.', 'dox_field_closed');
  if (!UUID_RE.test(meetingId)) badBody('Bad meeting id.');
  if (typeof body.project_id !== 'string' || !UUID_RE.test(body.project_id)) badBody('project_id is a project id.');
  const [m, p] = await Promise.all([
    db.meeting.count({ where: { id: meetingId, is_deleted: false } }),
    db.project.count({ where: { id: body.project_id as string, is_deleted: false } }),
  ]);
  if (m !== 1) throw new ApiError('Meeting not found', 404);
  if (p !== 1) throw new ApiError('Project not found', 404);
}

/**
 * Keys a Dox read never carries, at any depth: credentials and sign-in secrets (handbook section 3 item 4). A site record holds the staging basic-auth
 * password; a contract or proposal holds its portal token. Dox reads clients, contacts, sites, meetings and email asks without them.
 */
export const DOX_SECRET_KEYS = [
  'staging_auth_password', 'password_hash', 'portal_token', 'portal_token_expires_at', 'confirmation_token_hash', 'token_hash', 'key_hash', 'api_key',
] as const;
/**
 * Prices and rates on the records Dox reads for routing (a client's hourly rate and retainer, a site's hosting and maintenance rates and discount). Dox
 * reads a deal or a quote's prices only inside his project binding (mayReadDeal, guardDoxSnapshotRead); these reads keep that line.
 */
export const DOX_PRICE_KEYS = ['hourly_rate', 'retainer_hours', 'rate', 'hosting_discount', 'billing_amount', 'billing_target', 'budget_amount'] as const;

/** The value with every secret and price key removed, at any depth, for the Dox lane; the value itself, untouched, for every other caller. */
export function redactForDox<T>(auth: LaneAuth, value: T): T {
  if (!isDoxLane(auth)) return value;
  const secret = new Set<string>([...DOX_SECRET_KEYS, ...DOX_PRICE_KEYS]);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    // Plain objects only: a Date, a Decimal or any other class instance is passed through as it is (it serialises itself).
    const proto = v && typeof v === 'object' ? Object.getPrototypeOf(v) : undefined;
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!secret.has(k)) out[k] = walk(x);
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

// ---------------------------------------------------------------- projects

/**
 * plan_folder: the path of the project's plan folder on the Bast machine, which workers read before a task (skills/dox/jobs/setup.md, step 3). An
 * internal field no client sees; Dox links it during setup of the project in play. Task fc577002.
 */
const PROJECT_PATCH_FIELDS = new Set(['start_date', 'target_date', 'dependencies_ordering_only', 'date_source', 'plan_folder']);

export interface DoxProjectHead {
  id: string;
  status: string;
  /** project, retainer or internal, and the client's name: a date from the plan (date_source kind `plan`) is accepted on an internal project only
   * (type internal, or a project of Indelible itself). */
  type?: string;
  client_name?: string | null;
  /** Non-deleted tasks that are not done or abandoned (Triage and blocked cards included). */
  open_task_count: number;
  /** Non-deleted tasks that are done. */
  done_task_count: number;
  total_task_count: number;
}

/**
 * PATCH /api/projects/:id as Dox: the two dates and ordering-only (together), or a status alone: ready -> in_progress, or in_progress/review ->
 * done once at least one task is done and none is open or in Triage (a project whose tasks were all abandoned is not finished: Dox raises a
 * question instead). queue -> ready is the owner's release. The project must be the one in play (live, open pass).
 */
export async function guardDoxProjectPatch(auth: LaneAuth, headers: Hdrs, rawBody: unknown, existing: DoxProjectHead, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  const body = requireObject(rawBody);
  await requireProjectInPlay(headers, existing.id, db);
  const keys = Object.keys(body);
  if (keys.length === 0) refuse('Nothing to change.', 'dox_field_closed');
  if (keys.includes('status')) {
    if (keys.length !== 1) refuse('Send a status change on its own.', 'dox_field_closed');
    const to = body.status;
    const from = existing.status;
    if (to === 'in_progress' && from === 'ready') return;
    if (to === 'done' && (from === 'in_progress' || from === 'review')) {
      if (existing.done_task_count === 0 || existing.open_task_count > 0) {
        refuse('A project closes only when at least one task is done and none is still open. If everything was abandoned, raise a question instead.', 'dox_project_open');
      }
      return;
    }
    refuse(`Dox cannot move a project from ${from} to ${String(to)}.`, 'dox_status_closed');
  }
  for (const k of keys) {
    if (!PROJECT_PATCH_FIELDS.has(k)) refuse(`Dox cannot change "${k}" on a project.`, 'dox_field_closed');
  }
  // The dates are what a client reads (target_date) or sits beside it (start_date). Dox sets them on any project, the portal's included, but only
  // with the source of the date (the route records each change with it); ordering-only is internal. On an internal project the date is his own to
  // move from the plan (kind `plan`); a client project's date keeps needing the deal, the SOW, a client email or Mike's words.
  if (keys.includes('start_date') || keys.includes('target_date')) {
    const src = projectDateSourceSchema.safeParse(body.date_source);
    if (!src.success) throw new ApiError(DATE_SOURCE_MESSAGE, 422, 'date_source_required');
    if (!planSourceFits(src.data, existing)) throw new ApiError(PLAN_SOURCE_MESSAGE, 422, 'plan_source_internal_only');
  }
}

const PROJECT_CREATE_FIELDS = new Set(['name', 'description', 'status', 'type', 'client_id', 'start_date', 'target_date', 'dependencies_ordering_only', 'notes']);

export interface DoxProjectCard {
  id: string;
  client_id: string | null;
}

/**
 * POST /api/projects as Dox: a project of any size for ONE released card. The request names the card (`x-dox-card`): a task tagged from-triage,
 * no longer in Triage, with no project, of ANY kind (task, reusable tool, rule proposal, project setup, project addition, question only, or not
 * sorted). The new project is of any type the plan calls for (project, retainer or internal), for the card's own client or internal, status ready,
 * and nothing else about it is Dox's to set. The route links the card into the new project in the same transaction and makes it the project's setup card (kind project_setup, so the
 * project's plan is found on it), so a card makes exactly one project, and the card is the proof (a finished project is never reused: this is always a new one).
 *
 * A project_setup card normally already has its queued project, which the release made ready: that card has a project, so it is refused here
 * ("one project per card") and Dox works on that project through its project binding (x-dox-project and an open pass), which this guard does not touch.
 */
export async function guardDoxProjectCreate(auth: LaneAuth, headers: Hdrs, rawBody: unknown, db: Db = prisma): Promise<DoxProjectCard | null> {
  if (!isDoxLane(auth)) return null;
  const body = requireObject(rawBody);
  for (const k of Object.keys(body)) {
    if (!PROJECT_CREATE_FIELDS.has(k)) refuse(`Dox cannot set "${k}" on a new project.`, 'dox_field_closed');
  }
  if (body.type !== undefined && !(DOX_PROJECT_TYPES as readonly unknown[]).includes(body.type)) badBody('type is project, retainer or internal.');
  const cardId = uuidHeader(headers, DOX_CARD_HEADER);
  if (!cardId) return refuse('Name the released card this project is for: send the x-dox-card header.', 'dox_no_card');
  const card = await db.task.findFirst({
    where: { id: cardId, is_deleted: false },
    select: { id: true, status: true, tags: true, project_id: true, client_id: true },
  });
  if (!card || !card.tags.includes(FROM_TRIAGE_TAG) || card.status === 'triage') return refuse('That is not a card released from Triage.', 'dox_card_closed');
  if (card.project_id) return refuse('That card already belongs to a project: one project per card.', 'dox_card_closed');
  if (body.status !== 'ready') refuse('A project Dox creates starts as ready.', 'dox_status_closed');
  const internal = body.type === 'internal';
  if (!internal && !(card.client_id && body.client_id === card.client_id)) {
    refuse('A project Dox creates is internal or belongs to the card\'s client.', 'dox_field_closed');
  }
  // The card is Dox's to turn into a project only through a live card pass on it (the release was the yes): the header names it, it is assigned to Dox.
  await requireCardInPlay(headers, cardId, db);
  return { id: card.id, client_id: card.client_id };
}

// ---------------------------------------------------------------- waits

/** What a wait is bound to: its own project, or the project of its task. */
async function waitProjectOf(db: Db, w: { project_id?: string | null; task_id?: string | null }): Promise<string | null> {
  if (w.project_id) {
    if (w.task_id) {
      const t = await db.task.findFirst({ where: { id: w.task_id }, select: { project_id: true } });
      if (t?.project_id !== w.project_id) return null;
    }
    return w.project_id;
  }
  return null;
}

const isPriceReview = (key: unknown) => typeof key === 'string' && key.startsWith('charter.price_review');

/**
 * POST /api/waits as Dox: a template that sends nothing and is not the price review, on the project in play (project_id, and a task_id that
 * belongs to it).
 */
export async function guardDoxWaitCreate(auth: LaneAuth, headers: Hdrs, body: { template_key?: unknown; project_id?: unknown; task_id?: unknown }, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  if (isPriceReview(body.template_key)) refuse('Dox does not open a price review.', 'dox_wait_closed');
  const tpl = typeof body.template_key === 'string' ? getTemplate(body.template_key) : undefined;
  if (tpl?.sends) refuse('Dox opens only waits that send nothing.', 'dox_wait_closed');
  const project = await requireProjectInPlay(headers, null, db);
  const bound = await waitProjectOf(db, { project_id: body.project_id as string | null | undefined, task_id: body.task_id as string | null | undefined });
  if (bound !== project.id) refuse('A wait Dox opens belongs to the project in the x-dox-project header (project_id, and a task of it).', 'dox_outside_project');
}

/** PATCH /api/waits/:id as Dox: never a price review; only a wait of the project in play; a resolve that is a send, or a sign-off, is not Dox's call. */
export async function guardDoxWaitPatch(auth: LaneAuth, headers: Hdrs, waitId: string, body: { action?: unknown; resolution?: unknown }, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  if (body.action === 'resolve' && ['sent', 'signed', 'approved'].includes(String(body.resolution))) {
    refuse('Dox cannot resolve a wait as sent, signed or approved: that is a person\'s word.', 'dox_wait_closed');
  }
  if (!UUID_RE.test(waitId)) return badBody('Bad wait id.');
  const w = await db.wait.findUnique({ where: { id: waitId }, select: { template_key: true, project_id: true, task_id: true } });
  if (!w) return; // the route answers 404
  if (isPriceReview(w.template_key)) refuse('Dox does not touch a price review.', 'dox_wait_closed');
  const project = await requireProjectInPlay(headers, null, db);
  if ((await waitProjectOf(db, w)) !== project.id) refuse('That wait is outside the project Dox is working on.', 'dox_outside_project');
}

// ---------------------------------------------------------------- comments, reads

/** POST /api/tasks/:id/comments as Dox: always an internal note. Never shown to a client, never a question for one. */
export function guardDoxComment(auth: LaneAuth, data: { client_visible?: boolean; client_question?: boolean; is_internal?: boolean }): { is_internal: true } | null {
  if (!isDoxLane(auth)) return null;
  if (data.client_visible || data.client_question) refuse('Dox writes internal notes only; it never sends to a client.', 'dox_client_closed');
  return { is_internal: true };
}

/** Who may read a project snapshot or start its brief: the owner's own signed-in session, or the Dox lane. */
export function mayReadSnapshot(auth: Pick<AuthPayload, 'lane' | 'via' | 'userId' | 'role'>, ownerId: string): boolean {
  if (isDoxLane(auth)) return true;
  return auth.via !== 'api_key' && auth.userId === ownerId;
}

/**
 * A snapshot or a brief of a project as Dox: a project still in the quote stage carries prices and is read only while a pass is open on it.
 * Every other project is readable (reads of other live projects stay open). A no-op for any caller that is not the Dox lane.
 */
export async function guardDoxSnapshotRead(auth: LaneAuth, projectId: string, db: Db = prisma): Promise<void> {
  if (!isDoxLane(auth)) return;
  const p = await db.project.findFirst({ where: { id: projectId, is_deleted: false }, select: { status: true } });
  if (p?.status === 'quote' && !(await openDoxPass(db, projectId))) {
    refuse('A project in the quote stage carries prices: Dox reads it only while a pass is open on it.', 'dox_quote_closed');
  }
}

// ---------------------------------------------------------------- passes

export const PASS_KINDS = ['setup', 'sweep', 'report', 'client'] as const;
export type PassKind = (typeof PASS_KINDS)[number];
/** The tag on the report task Dox creates at setup (Addendum 8). */
export const REPORT_TASK_TAG = 'project-report';
/** The tag on the task Citadel makes for Mike when a client report draft is handed in. Dox cannot create or tag it himself. */
export const CLIENT_REPORT_TAG = 'client-report';

/**
 * POST /api/engagement-briefs/:id/passes as the Dox lane: may this pass start in this mode and kind? Returns nothing; refuses with 409.
 *   - a dry pass: any brief that is dry or live (an off brief is refused by the route before this).
 *   - a live pass on a live brief: any kind (sweeps follow the brief's owner_mode).
 *   - a live `setup` or `report` pass on a DRY brief: only while the project holds the released card it is for, assigned to Dox. For setup that is a
 *     card released from Triage (tag from-triage, not in Triage, not finished); for report it is the unblocked report task (tag project-report, not_started).
 *     The owner's release is the yes; a live pass of any other kind, or with no kind, still needs a live brief.
 * A no-op for any caller that does not carry the Dox lane.
 */
export async function guardDoxPassStart(
  auth: LaneAuth,
  brief: { project_id: string | null; owner_mode: string },
  body: { mode: string; kind?: string | null },
  db: Db = prisma,
): Promise<void> {
  if (!isDoxLane(auth)) return;
  if (body.mode !== 'live' || brief.owner_mode === 'live') return;
  const notLive = () => new ApiError('This brief is not in live mode.', 409, 'brief_not_live');
  if (body.kind !== 'setup' && body.kind !== 'report') throw notLive();
  if (!brief.project_id) throw notLive();
  const card = await db.task.findFirst({
    where: {
      project_id: brief.project_id,
      is_deleted: false,
      assignee_id: DOX_USER_ID,
      ...(body.kind === 'setup'
        ? { tags: { has: FROM_TRIAGE_TAG }, status: { in: ['not_started', 'in_progress'] } }
        : { tags: { has: REPORT_TASK_TAG }, status: 'not_started' }),
    },
    select: { id: true },
  });
  if (!card) {
    throw new ApiError(
      body.kind === 'setup'
        ? 'A live setup pass on a dry brief needs a card released from Triage and assigned to Dox on this project.'
        : 'A live report pass on a dry brief needs the unblocked project report task assigned to Dox on this project.',
      409,
      'brief_not_live',
    );
  }
}

// ---------------------------------------------------------------- client report fields

/**
 * PATCH /api/engagement-briefs/:id as the Dox lane: the three client report fields (report_cadence, report_day, report_to) and nothing else (never the
 * sweep cadence or the mode). He must send `report_source` (kind deal, sow or client_email, with its quote: never kind mike), hold a live pass on the
 * project in play, and may not overwrite a value whose recorded source is Mike's. Returns the parsed body. A no-op for any other caller.
 */
export async function guardDoxBriefReportPatch(
  auth: LaneAuth,
  headers: Hdrs,
  rawBody: unknown,
  brief: { project_id: string | null; report_source: unknown },
  db: Db = prisma,
): Promise<ReportPatch | null> {
  if (!isDoxLane(auth)) return null;
  const body = requireObject(rawBody);
  for (const k of Object.keys(body)) {
    if (!(REPORT_FIELDS as readonly string[]).includes(k)) refuse('Dox sets the client report fields only, never the sweep cadence or the mode.', 'dox_brief_closed');
  }
  if (!brief.project_id) refuse('Dox sets a client report on a project brief only.', 'dox_brief_closed');
  const parsed = reportPatchSchema.safeParse(body);
  if (!parsed.success) throw new ApiError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), 400, 'dox_bad_body');
  const src = parsed.data.report_source;
  if (!src) throw new ApiError(DATE_SOURCE_MESSAGE, 422, 'report_source_required');
  if (src.kind === 'mike') throw new ApiError('Dox does not record Mike as a source: only the deal, the SOW or a client email, with the quote.', 422, 'report_source_mike');
  if (!src.quote) throw new ApiError('Send the quote the report cadence comes from.', 422, 'report_source_required');
  await requireProjectInPlay(headers, brief.project_id, db);
  const current = (brief.report_source as { kind?: unknown } | null) ?? null;
  if (current?.kind === 'mike') refuse('Mike set this client report. A later client email that differs goes to Mike as one item; Dox does not overwrite it.', 'dox_report_mike');
  return parsed.data;
}

// ---------------------------------------------------------------- order checks

/**
 * The order check routes as the Dox lane (project order check, spec 6.4): on a project pass only, never on a card pass. The x-dox-project header
 * must name the project of every row the call names (and the project the call is about), else 403 order_check_wrong_project. A read needs an
 * open Dox pass on that project, dry or live; a write needs the project in play (live status and a live pass, requireProjectInPlay). No-op for
 * any other caller.
 */
export async function guardDoxOrderCheck(
  auth: LaneAuth,
  headers: Hdrs,
  projectIds: Array<string | null | undefined>,
  opts: { write: boolean },
  db: Db = prisma,
): Promise<void> {
  if (!isDoxLane(auth)) return;
  const header = doxProjectOf(headers);
  const named = projectIds.filter((p): p is string => typeof p === 'string' && p.length > 0).map((p) => p.toLowerCase());
  if (!header || named.length === 0 || named.some((p) => p !== header)) {
    return refuse('Dox checks the order of the project it is working on: send the x-dox-project header naming the project of every row.', 'order_check_wrong_project');
  }
  if (opts.write) {
    await requireProjectInPlay(headers, header, db);
    return;
  }
  const project = await db.project.findFirst({ where: { id: header, is_deleted: false }, select: { id: true } });
  if (!project) return refuse('That is not the project Dox is working on.', 'order_check_wrong_project');
  if (!(await openDoxPass(db, header))) {
    return refuse('Start a pass on this project first (POST /api/engagement-briefs/:id/passes): Dox reads its order checks only during a pass.', 'dox_no_pass');
  }
}
