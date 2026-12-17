/**
 * Incidents (dashboard version C, step 3, task 8ba05a6f; spec 3.2 and 9.1 of
 * ~/Documents/projects/dashboard-version-c/work/architecture.md).
 *
 * One incident per outage, not per user: the first site down signal makes it, every later signal for the same site adds a line
 * to its timeline instead of a second card. Tasks hang inside it (`Task.incident_id`), and closing it closes them, tagged
 * `no-client-note` first so no done note goes to a client. A closed incident keeps every event. Nothing here sends anything.
 */
import { Prisma, type PrismaClient, type TaskStatus } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import type { AuthPayload } from '@/lib/auth/middleware';
import { BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { emergencyReasons } from '@/lib/quest-board/rules';
import { parseBoardRef } from '@/lib/quest-board/ref';
import { patchTask } from '@/lib/services/task-patch';
import { normalizeHost } from '@/lib/home/emergency/rule';
import { CLOSED_WITH_INCIDENT_COMMENT, INCIDENT_LINE, incidentTitle } from './copy';
import { CRISIS_TAG, INCIDENT_FEED_CLOSED_DAYS, KNOWN_FIX_RE } from './rules';

type Db = PrismaClient | Prisma.TransactionClient;

const DAY_MS = 86_400_000;
const OPEN_TASK: TaskStatus[] = ['not_started', 'in_progress', 'blocked', 'review'];
export const NO_CLIENT_NOTE_TAG = 'no-client-note';

export const INCIDENT_EVENT_KINDS = ['opened', 'check', 'tried', 'result', 'email_in', 'email_out', 'draft_note', 'task', 'closed', 'note'] as const;
export type IncidentEventKind = (typeof INCIDENT_EVENT_KINDS)[number];
/** What `POST /api/incidents/:id/events` may add (9.1.2). The rest are the system's own. */
export const POSTABLE_EVENT_KINDS = ['check', 'tried', 'result', 'note', 'email_in', 'email_out', 'draft_note'] as const;
export const CLOSE_REASONS = ['fixed', 'false_alarm', 'mike', 'watchdog_closed'] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];
export type IncidentCreator = 'watchdog' | 'mail' | 'bast' | 'mike';

/** An address anywhere in a line: never stored on a timeline (spec 10, Security). */
export const ADDRESS_RE = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i;

/** A thread key is the board's thread ref, `thread:<account>:<thread id>`. */
export function isThreadKey(key: unknown): key is string {
  if (typeof key !== 'string' || key.length > 300) return false;
  const p = parseBoardRef(key);
  return !!p && p.kind === 'home' && p.item.kind === 'thread';
}

export interface NewIncidentEvent {
  kind: IncidentEventKind;
  at: Date;
  text: string;
  by: string;
  ref: string;
  thread_key?: string | null;
  url?: string | null;
  task_id?: string | null;
}

/** Take the one-open-incident-per-site lock for this transaction (3.2). */
async function lockSite(tx: Prisma.TransactionClient, siteId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`incident-site:${siteId}`}))`;
}

/** Add timeline lines, idempotent on (kind, ref). Returns how many were new. */
export async function addEvents(db: Db, incidentId: string, events: NewIncidentEvent[]): Promise<number> {
  if (events.length === 0) return 0;
  const res = await db.incidentEvent.createMany({
    data: events.map((e) => ({
      incident_id: incidentId,
      kind: e.kind,
      at: e.at,
      text: e.text.slice(0, 500),
      by: e.by.slice(0, 40),
      ref: e.ref.slice(0, 300),
      thread_key: e.thread_key ?? null,
      url: e.url ?? null,
      task_id: e.task_id ?? null,
    })),
    skipDuplicates: true,
  });
  return res.count;
}

/**
 * The open incident for the site, or a new one (9.1.1). Must run inside a transaction: it takes the site's advisory lock, then
 * reads and makes, so two signals at once still make one incident. A new incident takes over any Not now state Mike put on the
 * site's step 1 card key (4.2).
 */
export async function ensureIncident(
  tx: Prisma.TransactionClient,
  input: { siteId: string; clientId: string | null; domain: string; source: IncidentCreator; at: Date },
): Promise<{ id: string; created: boolean }> {
  await lockSite(tx, input.siteId);
  const open = await tx.incident.findFirst({ where: { site_id: input.siteId, state: 'open' }, orderBy: { started_at: 'asc' }, select: { id: true } });
  if (open) return { id: open.id, created: false };
  const made = await tx.incident.create({
    data: {
      site_id: input.siteId,
      client_id: input.clientId,
      title: incidentTitle(input.domain),
      started_at: input.at,
      created_by: input.source,
    },
    select: { id: true },
  });
  const text =
    input.source === 'watchdog' ? INCIDENT_LINE.openedWatchdog(input.domain)
    : input.source === 'mail' ? INCIDENT_LINE.openedMail(input.domain)
    : INCIDENT_LINE.openedOther(input.domain);
  await addEvents(tx, made.id, [{ kind: 'opened', at: input.at, text, by: input.source === 'mail' ? 'bast' : input.source, ref: 'opened' }]);
  await tx.hubItemState.updateMany({ where: { key: `c:incident:site:${input.siteId}` }, data: { key: `c:incident:${made.id}` } });
  return { id: made.id, created: true };
}

/** Update the incident's one line and its last check in place (9.1.2). */
export async function updateSummary(db: Db, incidentId: string, s: { summary?: string | null; checked_at?: Date | null; up?: boolean | null }): Promise<void> {
  const data: Prisma.IncidentUpdateInput = {};
  if (s.summary !== undefined) data.summary = s.summary === null ? null : s.summary.slice(0, 500);
  if (s.checked_at) data.last_checked_at = s.checked_at;
  if (s.up !== undefined && s.up !== null) data.last_check_up = s.up;
  if (Object.keys(data).length) await db.incident.update({ where: { id: incidentId }, data });
}

/** Join an email thread to the incident (9.1.2). Idempotent. */
export async function joinThread(db: PrismaClient, incidentId: string, threadKey: string): Promise<string[]> {
  if (!isThreadKey(threadKey)) throw new ApiError('Not a thread key', 400, 'invalid');
  return db.$transaction(async (tx) => {
    const inc = await tx.incident.findUnique({ where: { id: incidentId }, select: { site_id: true, thread_keys: true } });
    if (!inc) throw new ApiError('Not found', 404, 'not_found');
    await lockSite(tx, inc.site_id);
    const cur = (await tx.incident.findUnique({ where: { id: incidentId }, select: { thread_keys: true } }))!.thread_keys;
    if (cur.includes(threadKey)) return cur;
    const next = [...cur, threadKey];
    await tx.incident.update({ where: { id: incidentId }, data: { thread_keys: next } });
    return next;
  });
}

/** A task for the outage of unknown cause: a site down card or a crisis card, not a known single step fix (9.1.1). */
export function isOutageTask(t: { title: string; tags: readonly string[] }): boolean {
  if (KNOWN_FIX_RE.test(t.title)) return false;
  return t.tags.includes(CRISIS_TAG) || emergencyReasons(t).includes('site_down');
}

/**
 * Link, once, any open outage task for the site made after the incident started that has no incident (9.1.1). A task once
 * linked (it has a `task` line) is never linked again, so a person who takes it out is not overruled.
 */
export async function linkOutageTasks(db: PrismaClient, now: Date = new Date(), onlyIncidentId?: string): Promise<number> {
  const open = await db.incident.findMany({
    where: { state: 'open', ...(onlyIncidentId ? { id: onlyIncidentId } : {}) },
    select: { id: true, site_id: true, started_at: true },
  });
  let linked = 0;
  for (const inc of open) {
    const tasks = await db.task.findMany({
      where: { site_id: inc.site_id, incident_id: null, is_deleted: false, status: { in: [...OPEN_TASK] }, created_at: { gte: inc.started_at, lte: now } },
      select: { id: true, title: true, tags: true, created_at: true },
      take: 50,
    });
    const want = tasks.filter(isOutageTask);
    if (want.length === 0) continue;
    const seen = new Set(
      (await db.incidentEvent.findMany({ where: { kind: 'task', ref: { in: want.map((t) => t.id) } }, select: { ref: true } })).map((e) => e.ref),
    );
    for (const t of want) {
      if (seen.has(t.id)) continue;
      const res = await db.task.updateMany({ where: { id: t.id, incident_id: null }, data: { incident_id: inc.id } });
      if (res.count === 0) continue;
      await addEvents(db, inc.id, [{ kind: 'task', at: t.created_at, text: INCIDENT_LINE.taskLinked(t.title), by: 'bast', ref: t.id, task_id: t.id, url: `/tasks/${t.id}` }]);
      linked += 1;
    }
  }
  return linked;
}

/** Hang a task inside the incident (a task made for the outage). */
export async function linkTask(db: PrismaClient, incidentId: string, taskId: string): Promise<void> {
  const t = await db.task.findUnique({ where: { id: taskId }, select: { id: true, title: true, created_at: true } });
  if (!t) throw new ApiError('Not found', 404, 'not_found');
  await db.task.update({ where: { id: taskId }, data: { incident_id: incidentId } });
  await addEvents(db, incidentId, [{ kind: 'task', at: t.created_at, text: INCIDENT_LINE.taskLinked(t.title), by: 'bast', ref: t.id, task_id: t.id, url: `/tasks/${t.id}` }]);
}

async function bastActor(db: Db): Promise<AuthPayload> {
  const u = await db.user.findUnique({ where: { id: BAST_USER_ID }, select: { email: true, role: true } });
  return { userId: BAST_USER_ID, email: u?.email ?? '', role: (u?.role ?? 'admin') as AuthPayload['role'], via: 'api_key', lane: 'bast' } as AuthPayload;
}

export interface CloseResult {
  closed: boolean; // false when it was already closed
  tasks_closed: string[];
  tasks_left: string[];
}

/**
 * Close the incident (9.1.2): its state, a `closed` line, its site down signals (`incident_closed`), then every open task inside
 * it: tagged `no-client-note`, moved to done through `patchTask` as the caller, and given one comment. A task that cannot move
 * (another run holds it, or its status cannot go to done) stays open with a line on the timeline saying so.
 */
export async function closeIncident(
  db: PrismaClient,
  incidentId: string,
  opts: { reason: CloseReason; note?: string | null; by: 'mike' | 'bast' | 'watchdog'; actor?: AuthPayload; claimToken?: string | null; now?: Date },
): Promise<CloseResult> {
  const now = opts.now ?? new Date();
  // An outage task made since the last report is linked first, so closing the incident closes it too.
  await linkOutageTasks(db, now, incidentId);
  const closed = await db.$transaction(async (tx) => {
    const inc = await tx.incident.findUnique({ where: { id: incidentId }, select: { site_id: true } });
    if (!inc) throw new ApiError('Not found', 404, 'not_found');
    await lockSite(tx, inc.site_id);
    const cur = await tx.incident.findUnique({ where: { id: incidentId }, select: { state: true } });
    if (cur!.state === 'closed') return false;
    await tx.incident.update({ where: { id: incidentId }, data: { state: 'closed', closed_at: now, close_reason: opts.reason } });
    const lines: NewIncidentEvent[] = [];
    if (opts.note) lines.push({ kind: 'note', at: now, text: opts.note, by: opts.by, ref: `note:${now.toISOString()}` });
    lines.push({ kind: 'closed', at: now, text: INCIDENT_LINE.closed[opts.reason] ?? INCIDENT_LINE.closed.fixed, by: opts.by, ref: `closed:${now.toISOString()}` });
    await addEvents(tx, incidentId, lines);
    await tx.homeSiteIncident.updateMany({ where: { incident_id: incidentId, closed_at: null }, data: { closed_at: now, close_reason: 'incident_closed' } });
    return true;
  });
  if (!closed) return { closed: false, tasks_closed: [], tasks_left: [] };
  const out: CloseResult = { closed: true, tasks_closed: [], tasks_left: [] };
  const tasks = await db.task.findMany({ where: { incident_id: incidentId, is_deleted: false, status: { in: [...OPEN_TASK] } }, select: { id: true, title: true, tags: true } });
  if (tasks.length === 0) return out;
  const actor = opts.actor ?? (await bastActor(db));
  for (const t of tasks) {
    if (!t.tags.includes(NO_CLIENT_NOTE_TAG)) await db.task.update({ where: { id: t.id }, data: { tags: [...t.tags, NO_CLIENT_NOTE_TAG] } });
    let ok = false;
    try {
      const res = await patchTask({ actor, id: t.id, body: { status: 'done' }, claimToken: opts.claimToken ?? null });
      ok = (res as { ok?: boolean }).ok !== false;
    } catch (error) {
      console.error('[incidents] could not close a task with its incident', t.id, error instanceof Error ? error.message : error);
    }
    if (ok) {
      await db.comment.create({ data: { task_id: t.id, user_id: BAST_USER_ID, content: CLOSED_WITH_INCIDENT_COMMENT, is_internal: true } });
      out.tasks_closed.push(t.id);
    } else {
      await addEvents(db, incidentId, [{ kind: 'note', at: new Date(), text: INCIDENT_LINE.taskNotClosed(t.title), by: 'bast', ref: `not-closed:${t.id}`, task_id: t.id, url: `/tasks/${t.id}` }]);
      out.tasks_left.push(t.id);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ reads

export interface IncidentDto {
  id: string;
  site_id: string;
  domain: string;
  client_id: string | null;
  client_name: string | null;
  kind: string;
  title: string;
  state: 'open' | 'closed';
  started_at: string;
  last_checked_at: string | null;
  last_check_up: boolean | null;
  summary: string | null;
  thread_keys: string[];
  closed_at: string | null;
  close_reason: string | null;
  created_by: string;
}

export interface IncidentEventDto {
  id: string;
  at: string;
  kind: string;
  text: string;
  by: string;
  ref: string;
  thread_key: string | null;
  url: string | null;
  task_id: string | null;
}

const INCIDENT_SELECT = {
  id: true, site_id: true, client_id: true, kind: true, title: true, state: true, started_at: true, last_checked_at: true, last_check_up: true,
  summary: true, thread_keys: true, closed_at: true, close_reason: true, created_by: true,
  site: { select: { url: true, name: true } },
  client: { select: { name: true } },
} satisfies Prisma.IncidentSelect;

type IncidentRow = Prisma.IncidentGetPayload<{ select: typeof INCIDENT_SELECT }>;

function toDto(r: IncidentRow): IncidentDto {
  return {
    id: r.id,
    site_id: r.site_id,
    domain: normalizeHost(r.site?.url) || r.site?.name || r.title,
    client_id: r.client_id,
    client_name: r.client?.name ?? null,
    kind: r.kind,
    title: r.title,
    state: r.state === 'closed' ? 'closed' : 'open',
    started_at: r.started_at.toISOString(),
    last_checked_at: r.last_checked_at?.toISOString() ?? null,
    last_check_up: r.last_check_up,
    summary: r.summary,
    thread_keys: r.thread_keys,
    closed_at: r.closed_at?.toISOString() ?? null,
    close_reason: r.close_reason,
    created_by: r.created_by,
  };
}

export function eventDto(e: { id: string; at: Date; kind: string; text: string; by: string; ref: string; thread_key: string | null; url: string | null; task_id: string | null }): IncidentEventDto {
  return { id: e.id, at: e.at.toISOString(), kind: e.kind, text: e.text, by: e.by, ref: e.ref, thread_key: e.thread_key, url: e.url, task_id: e.task_id };
}

/** `GET /api/incidents/:id`: the incident, its events in `at` order, and its tasks. A closed one keeps everything. */
export async function getIncident(db: PrismaClient, incidentId: string) {
  const row = await db.incident.findUnique({ where: { id: incidentId }, select: INCIDENT_SELECT });
  if (!row) throw new ApiError('Not found', 404, 'not_found');
  const [events, tasks] = await Promise.all([
    db.incidentEvent.findMany({ where: { incident_id: incidentId }, orderBy: [{ at: 'asc' }, { created_at: 'asc' }] }),
    db.task.findMany({ where: { incident_id: incidentId, is_deleted: false }, select: { id: true, title: true, status: true, assignee: { select: { name: true } } }, orderBy: { created_at: 'asc' } }),
  ]);
  return {
    incident: toDto(row),
    events: events.map(eventDto),
    tasks: tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, assignee: t.assignee?.name ?? null, url: `/tasks/${t.id}` })),
  };
}

/** `GET /api/incidents?scope=feed`: open incidents and those closed in the last two days, for the mail feed (9.1.4). */
export async function listFeed(db: PrismaClient, now: Date = new Date()) {
  const since = new Date(now.getTime() - INCIDENT_FEED_CLOSED_DAYS * DAY_MS);
  const rows = await db.incident.findMany({
    where: { OR: [{ state: 'open' }, { closed_at: { gte: since } }] },
    select: INCIDENT_SELECT,
    orderBy: { started_at: 'asc' },
    take: 200,
  });
  const drafted = new Set(
    rows.length ? (await db.incidentEvent.findMany({ where: { incident_id: { in: rows.map((r) => r.id) }, kind: 'draft_note' }, select: { incident_id: true } })).map((e) => e.incident_id) : [],
  );
  return { incidents: rows.map((r) => ({ ...toDto(r), drafted: drafted.has(r.id) })) };
}

/** Open incidents for the hub (4.2): one per site, with the newest timeline time (a Not now on it ends at its next line, 7.1). */
export async function openIncidentsForHub(db: PrismaClient) {
  const rows = await db.incident.findMany({ where: { state: 'open' }, select: INCIDENT_SELECT, orderBy: { started_at: 'asc' } });
  if (rows.length === 0) return [];
  const [last, tasks] = await Promise.all([
    db.incidentEvent.groupBy({ by: ['incident_id'], where: { incident_id: { in: rows.map((r) => r.id) } }, _max: { at: true, created_at: true } }),
    db.task.findMany({ where: { incident_id: { in: rows.map((r) => r.id) }, is_deleted: false }, select: { id: true, incident_id: true }, orderBy: { created_at: 'asc' } }),
  ]);
  return rows.map((r) => {
    const l = last.find((x) => x.incident_id === r.id);
    // A line written now about something earlier (an email's own date) still counts from when it reached the timeline.
    const lastAt = [l?._max.at, l?._max.created_at].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    return { ...toDto(r), last_event_at: lastAt?.toISOString() ?? null, task_refs: tasks.filter((t) => t.incident_id === r.id).map((t) => `task:${t.id}`) };
  });
}

export type HubIncidentFacts = Awaited<ReturnType<typeof openIncidentsForHub>>[number];
