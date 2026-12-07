import { randomUUID } from 'crypto';
import { Prisma, type PrismaClient, type QuestBoardDay } from '@prisma/client';
import { getZonedDateString } from '@/lib/utils/time';
import { resolveUserTimezone } from '@/lib/services/user-timezone';
import { parseBoardRef } from './ref';
import { QUEST_COPY } from './copy';
import { RULE_TASK_STATUSES } from './rules';
import { isCrisis } from '@/lib/priority/classify';
import { COUNTABLE_STATES, type Actor, type EventAction } from './types';

/**
 * Today's board (task 95cfe4ed; spec 3.2), and the write helpers every board write shares.
 *
 * ensureToday(db, ownerId, now) returns today's day row (the owner's local day), creating it when missing:
 *   1. carry: the open, not_today and tomorrow cards of the owner's latest earlier day come over as open, former tomorrow
 *      cards first (Mike put them on today), then open by position, then not_today. A card whose work finished in the
 *      meantime is not carried. One carry event per card.
 *   2. rule emergencies: each open site incident of the owner (site:<id>) and each open task of his that the ranking calls a
 *      crisis (task:<id>; `isCrisis`, priority-rework spec 7.2 and 8.6: a site down, an active compromise, a client's income
 *      stopping) goes to the first slots. An exposed key or a security fix is not a crisis: the ranking places it. A card already on the board and never flagged today is promoted in
 *      place; one Mike already decided today is left as he set it.
 * Step 2 and the source sync (a card whose task or question finished elsewhere is written finished, outcome source_done) run
 * on every read too, so a site that goes down at 2 PM reaches the board on the next poll.
 *
 * Every write bumps the day's version by exactly one, first, in the same transaction. The bump takes the day row's lock, so
 * two writers to one board run one after the other.
 */

export type QuestDb = PrismaClient;
export type QuestTx = Prisma.TransactionClient;

export interface TodayContext {
  day: QuestBoardDay;
  timezone: string;
  date: string;
}

const CARRY_STATES = ['open', 'not_today', 'tomorrow'];
const INTERNAL_CLIENT_RE = /^indelible\b/i;
const DONE_TASK_STATUSES = ['done', 'abandoned'];
const DONE_QUESTION_STATES = ['answered', 'withdrawn'];

export function dayDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export function ymd(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Bump the day's version by one and return the new version. Call it first in every write transaction. */
export async function bumpVersion(tx: QuestTx, dayId: string): Promise<number> {
  const d = await tx.questBoardDay.update({ where: { id: dayId }, data: { version: { increment: 1 } }, select: { version: true } });
  return d.version;
}

export interface EventRow {
  item_id: string | null;
  ref_key: string;
  action: EventAction;
  actor: Actor;
  lane?: string | null;
  before?: unknown;
  after?: unknown;
}

function json(v: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return v === undefined || v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue);
}

export async function writeEvents(tx: QuestTx, dayId: string, rows: readonly EventRow[], now: Date): Promise<void> {
  if (rows.length === 0) return;
  await tx.questBoardEvent.createMany({
    data: rows.map((r) => ({
      day_id: dayId,
      item_id: r.item_id,
      ref_key: r.ref_key,
      action: r.action,
      actor: r.actor,
      lane: r.lane ?? null,
      before: json(r.before),
      after: json(r.after),
      created_at: now,
    })),
  });
}

/**
 * Set cleared_at the first time every countable card is finished (and there is at least one). Returns true only when this
 * call set it, which is the moment the screen fires the board cleared celebration.
 */
export async function markClearedIfDone(tx: QuestTx, dayId: string, now: Date): Promise<boolean> {
  const day = await tx.questBoardDay.findUnique({ where: { id: dayId }, select: { cleared_at: true } });
  if (!day || day.cleared_at) return false;
  const [countable, finished] = await Promise.all([
    tx.questBoardItem.count({ where: { day_id: dayId, state: { in: [...COUNTABLE_STATES] } } }),
    tx.questBoardItem.count({ where: { day_id: dayId, state: 'finished' } }),
  ]);
  if (countable === 0 || finished !== countable) return false;
  await tx.questBoardDay.update({ where: { id: dayId }, data: { cleared_at: now } });
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Source state

interface SourceFacts {
  ref_key: string;
  task_id: string | null;
  question_id: string | null;
  task: { status: string; is_deleted: boolean } | null;
  question: { state: string } | null;
}

/** True when the work a card points at finished elsewhere: its task is done, abandoned or gone, or its question answered, withdrawn or gone. */
export function sourceFinished(item: SourceFacts): boolean {
  const ref = parseBoardRef(item.ref_key);
  if (!ref) return false;
  if (ref.kind === 'task') return !item.task || item.task.is_deleted || DONE_TASK_STATUSES.includes(item.task.status);
  if (ref.kind === 'question') return !item.question || DONE_QUESTION_STATES.includes(item.question.state);
  return false;
}

const SOURCE_SELECT = {
  task: { select: { status: true, is_deleted: true } },
  question: { select: { state: true } },
} as const;

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 1. Creating the day, with the carry

/** The carry order (spec 3.2 step 1), pure: former tomorrow cards by position, then open by position, then not_today in the order sent there. */
export function carryOrder<T extends { state: string; position: number; state_at: Date | null; id: string }>(items: readonly T[]): T[] {
  const by = (s: string, cmp: (a: T, b: T) => number) => items.filter((i) => i.state === s).sort(cmp);
  const pos = (a: T, b: T) => a.position - b.position || a.id.localeCompare(b.id);
  const at = (a: T, b: T) => (a.state_at?.getTime() ?? 0) - (b.state_at?.getTime() ?? 0) || pos(a, b);
  return [...by('tomorrow', pos), ...by('open', pos), ...by('not_today', at)];
}

async function createDay(db: QuestDb, ownerId: string, date: Date, now: Date): Promise<QuestBoardDay> {
  return db.$transaction(async (tx) => {
    const prev = await tx.questBoardDay.findFirst({
      where: { owner_user_id: ownerId, date: { lt: date } },
      orderBy: { date: 'desc' },
      select: { id: true, date: true },
    });
    const prevItems = prev
      ? await tx.questBoardItem.findMany({ where: { day_id: prev.id, state: { in: CARRY_STATES } }, include: SOURCE_SELECT })
      : [];
    const carried = carryOrder(prevItems.filter((i) => !sourceFinished(i)));
    const day = await tx.questBoardDay.create({
      data: { owner_user_id: ownerId, date, carried_from: prev ? prev.date : null, version: carried.length > 0 ? 1 : 0 },
    });
    if (carried.length === 0) return day;
    const rows = carried.map((c, position) => ({
      id: randomUUID(),
      day_id: day.id,
      ref_key: c.ref_key,
      task_id: c.task_id,
      question_id: c.question_id,
      position,
      label: c.label,
      reason: c.reason,
      ask_kind: c.ask_kind,
      size_minutes: c.size_minutes,
      client_id: c.client_id,
      project_id: c.project_id,
      site_id: c.site_id,
      links: (c.links ?? []) as Prisma.InputJsonValue,
      review_of_task_id: c.review_of_task_id,
      emergency_at: c.emergency_outcome === null ? c.emergency_at : null,
      emergency_by: c.emergency_outcome === null ? c.emergency_by : null,
      state: 'open',
      state_at: now,
      state_by: 'rule',
      state_version: day.version,
      not_today_count: c.not_today_count,
      talk_at: c.talk_at,
      added_by: 'carry',
      created_at: now,
      updated_at: now,
    }));
    await tx.questBoardItem.createMany({ data: rows });
    await writeEvents(tx, day.id, rows.map((r, i) => ({
      item_id: r.id,
      ref_key: r.ref_key,
      action: 'carry' as const,
      actor: 'rule' as const,
      before: { day: ymd(prev?.date), state: carried[i].state },
      after: { state: 'open', position: r.position },
    })), now);
    return day;
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 2. Rule emergencies

interface RuleWanted {
  ref_key: string;
  task_id: string | null;
  label: string | null;
  client_id: string | null;
  project_id: string | null;
  site_id: string | null;
}

export async function ruleEmergencies(db: QuestDb | QuestTx, ownerId: string): Promise<RuleWanted[]> {
  const [incidents, tasks] = await Promise.all([
    db.homeSiteIncident.findMany({
      where: { user_id: ownerId, closed_at: null },
      select: { site_id: true, domain: true, client_id: true },
      orderBy: { started_at: 'asc' },
    }),
    db.task.findMany({
      where: { assignee_id: ownerId, is_deleted: false, status: { in: [...RULE_TASK_STATUSES] } },
      select: { id: true, title: true, tags: true, created_at: true, client_id: true, site_id: true, client: { select: { name: true } }, project: { select: { type: true } } },
      orderBy: { created_at: 'asc' },
    }),
  ]);
  const now = Date.now();
  const out: RuleWanted[] = [];
  const seen = new Set<string>();
  for (const inc of incidents) {
    const ref = `site:${inc.site_id.toLowerCase()}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    out.push({ ref_key: ref, task_id: null, label: QUEST_COPY.siteDown(inc.domain), client_id: inc.client_id, project_id: null, site_id: inc.site_id });
  }
  for (const t of tasks) {
    // Internal work is the ranking's own rule (isInternalItem): an internal project, client Indelible, or no client and no site.
    const internal = t.project?.type === 'internal' || (t.client ? INTERNAL_CLIENT_RE.test(t.client.name) : !t.site_id);
    const age_days = Math.max(0, Math.floor((now - t.created_at.getTime()) / 86_400_000));
    if (!isCrisis({ title: t.title, tags: t.tags, source: 'task', internal, age_days })) continue;
    const ref = `task:${t.id.toLowerCase()}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    out.push({ ref_key: ref, task_id: t.id, label: null, client_id: null, project_id: null, site_id: null });
  }
  return out;
}

async function applyRuleEmergencies(db: QuestDb, dayId: string, ownerId: string, now: Date): Promise<void> {
  const wanted = await ruleEmergencies(db, ownerId);
  if (wanted.length === 0) return;
  const existing = await db.questBoardItem.findMany({
    where: { day_id: dayId, ref_key: { in: wanted.map((w) => w.ref_key) } },
    select: { id: true, ref_key: true, state: true, emergency_at: true, emergency_outcome: true },
  });
  const have = new Map(existing.map((e) => [e.ref_key, e]));
  const toCreate = wanted.filter((w) => !have.has(w.ref_key));
  const toPromote = existing.filter((e) => (e.state === 'open' || e.state === 'not_today') && e.emergency_at === null && e.emergency_outcome === null);
  if (toCreate.length === 0 && toPromote.length === 0) return;

  await db.$transaction(async (tx) => {
    const version = await bumpVersion(tx, dayId);
    const events: EventRow[] = [];
    if (toCreate.length > 0) {
      const max = await tx.questBoardItem.aggregate({ where: { day_id: dayId }, _max: { position: true } });
      let position = (max._max.position ?? -1) + 1;
      const rows = toCreate.map((w) => ({
        id: randomUUID(),
        day_id: dayId,
        ref_key: w.ref_key,
        task_id: w.task_id,
        position: position++,
        label: w.label,
        client_id: w.client_id,
        project_id: w.project_id,
        site_id: w.site_id,
        emergency_at: now,
        emergency_by: 'rule',
        state: 'open',
        state_at: now,
        state_by: 'rule',
        state_version: version,
        added_by: 'rule',
        created_at: now,
        updated_at: now,
      }));
      // A concurrent read may have added the same ref a moment ago: the unique key skips it, and only the rows really added get an event.
      await tx.questBoardItem.createMany({ data: rows, skipDuplicates: true });
      const made = new Set((await tx.questBoardItem.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true } })).map((r) => r.id));
      for (const r of rows) {
        if (made.has(r.id)) events.push({ item_id: r.id, ref_key: r.ref_key, action: 'add', actor: 'rule', after: { state: 'open', emergency: true, position: r.position } });
      }
    }
    for (const e of toPromote) {
      const res = await tx.questBoardItem.updateMany({
        where: { id: e.id, state: { in: ['open', 'not_today'] }, emergency_at: null, emergency_outcome: null },
        data: {
          emergency_at: now,
          emergency_by: 'rule',
          ...(e.state === 'not_today' ? { state: 'open', state_at: now, state_by: 'rule', state_version: version } : {}),
        },
      });
      if (res.count === 1) events.push({ item_id: e.id, ref_key: e.ref_key, action: 'flag_emergency', actor: 'rule', before: { state: e.state }, after: { state: 'open', emergency: true } });
    }
    await writeEvents(tx, dayId, events, now);
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Source sync

export async function syncSources(db: QuestDb, dayId: string, now: Date): Promise<void> {
  const items = await db.questBoardItem.findMany({
    where: { day_id: dayId, state: { in: ['open', 'not_today'] } },
    select: { id: true, ref_key: true, task_id: true, question_id: true, state: true, ...SOURCE_SELECT },
  });
  const done = items.filter(sourceFinished);
  if (done.length === 0) return;
  await db.$transaction(async (tx) => {
    const version = await bumpVersion(tx, dayId);
    const events: EventRow[] = [];
    for (const d of done) {
      const res = await tx.questBoardItem.updateMany({
        where: { id: d.id, state: { in: ['open', 'not_today'] } },
        data: { state: 'finished', state_at: now, state_by: 'source', state_version: version, outcome: 'source_done' },
      });
      if (res.count === 1) events.push({ item_id: d.id, ref_key: d.ref_key, action: 'source_done', actor: 'source', before: { state: d.state }, after: { state: 'finished', outcome: 'source_done' } });
    }
    await writeEvents(tx, dayId, events, now);
    await markClearedIfDone(tx, dayId, now);
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// ensureToday

/**
 * `sourceSync: false` is for the act route: the screen finishes the work first (approves the task, answers the question), then
 * posts its finish, so the card must still be open for Mike's own finish (his outcome, finisher and celebration) to land.
 */
export async function ensureToday(db: QuestDb, ownerId: string, now: Date, opts: { sourceSync?: boolean } = {}): Promise<TodayContext> {
  const timezone = await resolveUserTimezone(ownerId);
  const date = getZonedDateString(now, timezone);
  const key = { owner_user_id_date: { owner_user_id: ownerId, date: dayDate(date) } };
  let day = await db.questBoardDay.findUnique({ where: key });
  if (!day) {
    try {
      day = await createDay(db, ownerId, dayDate(date), now);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      day = await db.questBoardDay.findUnique({ where: key });
      if (!day) throw error;
    }
  }
  await applyRuleEmergencies(db, day.id, ownerId, now);
  if (opts.sourceSync !== false) await syncSources(db, day.id, now);
  const fresh = await db.questBoardDay.findUnique({ where: { id: day.id } });
  return { day: fresh ?? day, timezone, date };
}
