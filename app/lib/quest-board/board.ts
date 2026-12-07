import type { Prisma } from '@prisma/client';
import { getDayBoundsForTimezone, getZonedDateString } from '@/lib/utils/time';
import { freeMinutes } from '@/lib/home/today';
import { actionsFor } from './actions';
import { battleFor } from './battle';
import { QUEST_COPY, sizeWords, stripCardPrefix } from './copy';
import { ensureToday, ymd, type QuestDb, type TodayContext } from './day';
import { isOpenEmergency, orderItems } from './order';
import { resolvePictures } from './picture';
import { boardSections, isGroupKey, orderBySections } from './sections';
import { closingWords } from '@/lib/priority/copy';
import { parseBoardRef } from './ref';
import { emailDetailsFor, sourceLinksFor } from './source-links';
import {
  COUNTABLE_STATES,
  DEFAULT_MINUTES,
  MAX_LINKS,
  type AskKind,
  type QuestBoardResponse,
  type QuestBoardUnchanged,
  type QuestCard,
  type QuestEmailDetail,
  type QuestLink,
} from './types';

/**
 * GET /api/quest-board's read (task 95cfe4ed; spec 3.1). Task and question cards read live from Citadel so status and names
 * are never stale; other refs show the writer's snapshot. Every card carries the same fields, already in display order.
 */

const TASK_SELECT = {
  id: true,
  title: true,
  status: true,
  is_deleted: true,
  estimated_minutes: true,
  due_date: true,
  staging_preview_url: true,
  client: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
  site: { select: { id: true, name: true, url: true } },
} satisfies Prisma.TaskSelect;

export const ITEM_INCLUDE = {
  task: { select: TASK_SELECT },
  question: {
    select: {
      id: true,
      question: true,
      state: true,
      options: true,
      what_it_is: true,
      recommended_option_id: true,
      recommend_why: true,
      updated_at: true,
      project_id: true,
      task: { select: TASK_SELECT },
      project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
    },
  },
} satisfies Prisma.QuestBoardItemInclude;

export type BoardItemRow = Prisma.QuestBoardItemGetPayload<{ include: typeof ITEM_INCLUDE }>;
type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

type Named = { id: string; name: string };
type NamedSite = { id: string; name: string; url: string | null };

export interface CardContext {
  client: Named | null;
  project: Named | null;
  site: NamedSite | null;
  task: TaskRow | null;
}

/** The client, project and site a card shows: live from its task or question, else the writer's snapshot. */
export function cardContext(item: BoardItemRow, snap: { clients: Map<string, Named>; projects: Map<string, Named>; sites: Map<string, NamedSite> }): CardContext {
  const ref = parseBoardRef(item.ref_key);
  if (ref?.kind === 'task') {
    const t = item.task;
    return { client: t?.client ?? null, project: t?.project ?? null, site: t?.site ?? null, task: t };
  }
  if (ref?.kind === 'question') {
    const q = item.question;
    const t = q?.task ?? null;
    if (t) return { client: t.client ?? null, project: t.project ?? null, site: t.site ?? null, task: t };
    const p = q?.project ?? null;
    return { client: p?.client ?? null, project: p ? { id: p.id, name: p.name } : null, site: null, task: null };
  }
  return {
    client: item.client_id ? snap.clients.get(item.client_id) ?? null : null,
    project: item.project_id ? snap.projects.get(item.project_id) ?? null : null,
    site: item.site_id ? snap.sites.get(item.site_id) ?? null : null,
    task: null,
  };
}

function siteHref(url: string | null | undefined): string | null {
  const u = (url ?? '').trim();
  if (!u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  return /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(u) ? `https://${u}` : null;
}

function writerLinks(v: unknown): QuestLink[] {
  if (!Array.isArray(v)) return [];
  return v.filter((l): l is QuestLink => !!l && typeof l === 'object' && typeof (l as QuestLink).label === 'string' && typeof (l as QuestLink).href === 'string');
}

/**
 * Derived links first (the card, then where the work came from, the site, the preview, the project), then the writer's,
 * deduplicated by href, at most six (spec 6.3). `source` is the card's email thread and the card carrying it (task c7bf76df);
 * on a card with no task of its own (an email thread) it leads, so Open opens the thread.
 */
export function linksFor(item: BoardItemRow, ctx: CardContext, source: readonly QuestLink[] = []): QuestLink[] {
  const derived: QuestLink[] = [];
  const taskId = ctx.task?.id ?? null;
  if (taskId) derived.push({ label: QUEST_COPY.links.card, href: `/tasks/${taskId}` });
  derived.push(...source);
  const site = siteHref(ctx.site?.url);
  if (site) derived.push({ label: QUEST_COPY.links.site, href: site });
  if (ctx.task?.staging_preview_url) derived.push({ label: QUEST_COPY.links.preview, href: ctx.task.staging_preview_url });
  if (ctx.project) derived.push({ label: QUEST_COPY.links.project, href: `/projects/${ctx.project.id}` });
  const out: QuestLink[] = [];
  const seen = new Set<string>();
  for (const l of [...derived, ...writerLinks(item.links)]) {
    if (seen.has(l.href)) continue;
    seen.add(l.href);
    out.push(l);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

function questionOptions(v: unknown): { id: string; label: string; consequence: string | null }[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((o) => {
    if (!o || typeof o !== 'object') return [];
    const { id, label, consequence } = o as { id?: unknown; label?: unknown; consequence?: unknown };
    if (typeof id !== 'string' || typeof label !== 'string') return [];
    return [{ id, label, consequence: typeof consequence === 'string' && consequence.trim() ? consequence.trim() : null }];
  });
}

function textOrNull(v: string | null | undefined): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** An open question's explanation for the card's details (task c7bf76df): what it is, each option and what it leads to, the pick. */
export function questionDetailFor(item: BoardItemRow): QuestCard['question'] {
  const q = parseBoardRef(item.ref_key)?.kind === 'question' ? item.question : null;
  if (!q) return null;
  const options = questionOptions(q.options);
  const rec = options.some((o) => o.id === q.recommended_option_id) ? q.recommended_option_id : null;
  return {
    state: q.state,
    what_it_is: textOrNull(q.what_it_is),
    options: options.map((o) => ({ ...o, recommended: o.id === rec })),
    recommend_why: rec ? textOrNull(q.recommend_why) : null,
  };
}

export function titleFor(item: BoardItemRow, ctx: CardContext): string {
  // A question card is titled by its question, a task card by its task (spec 3.1: label ?? task title ?? question text).
  const live = parseBoardRef(item.ref_key)?.kind === 'question' ? item.question?.question ?? null : ctx.task?.title ?? null;
  const raw = item.label ?? live ?? ctx.site?.name ?? null;
  if (!raw || !raw.trim()) return QUEST_COPY.untitled;
  const stripped = stripCardPrefix(raw, ctx);
  return stripped || raw.trim();
}

export interface CardExtras {
  effort: Map<string, number>;
  /** Each card's email thread and the card carrying it, by board item id (task c7bf76df); missing means none found. */
  sources?: Map<string, QuestLink[]>;
  /** Each email card's own details, by board item id (task c7bf76df). */
  emails?: Map<string, QuestEmailDetail>;
  send: Map<string, QuestCard['send']>;
  timezone: string;
  now: Date;
}

export function minutesFor(item: BoardItemRow, ctx: CardContext, effort: Map<string, number>): number {
  const ref = parseBoardRef(item.ref_key);
  const taskMinutes = ref?.kind === 'task' ? ctx.task?.estimated_minutes ?? null : null;
  const m = item.size_minutes ?? (taskMinutes && taskMinutes > 0 ? taskMinutes : null) ?? effort.get(item.ref_key) ?? DEFAULT_MINUTES;
  return m > 0 ? m : DEFAULT_MINUTES;
}

export function buildCard(item: BoardItemRow, slot: QuestCard['slot'], ctx: CardContext, picture: QuestCard['picture'], x: CardExtras): QuestCard {
  const ref = parseBoardRef(item.ref_key);
  const state = item.state as QuestCard['state'];
  const links = linksFor(item, ctx, x.sources?.get(item.id) ?? []);
  const question = questionDetailFor(item);
  const send = x.send.get(item.ref_key) ?? null;
  const emergency = isOpenEmergency(item);
  const minutes = minutesFor(item, ctx, x.effort);
  const ask = item.ask_kind as AskKind;
  return {
    id: item.id,
    ref_key: item.ref_key,
    slot,
    state,
    title: titleFor(item, ctx),
    reason: item.reason,
    ask_kind: ask,
    minutes,
    size_words: sizeWords(minutes),
    client: ctx.client ? { id: ctx.client.id, name: ctx.client.name } : null,
    project: ctx.project ? { id: ctx.project.id, name: ctx.project.name } : null,
    site: ctx.site ? { id: ctx.site.id, name: ctx.site.name, url: siteHref(ctx.site.url) } : null,
    picture,
    links,
    actions: actionsFor({
      state,
      emergency,
      ask_kind: ask,
      ref_kind: ref?.kind ?? 'home',
      task_status: ctx.task?.status ?? null,
      question: item.question
        ? { state: item.question.state, options: questionOptions(item.question.options), recommended_option_id: question?.options.find((o) => o.recommended)?.id ?? null }
        : null,
      send,
      links,
      finished_by: item.state_by,
      finished_at: item.state_at,
      now: x.now,
    }),
    emergency: emergency && item.emergency_at ? { at: item.emergency_at.toISOString(), by: (item.emergency_by ?? 'bast') as 'bast' | 'mike' | 'rule' } : null,
    talk_requested: item.talk_at !== null,
    send,
    due: ctx.task?.due_date ? getZonedDateString(ctx.task.due_date, x.timezone) : null,
    finished: state === 'finished' && item.state_at ? { at: item.state_at.toISOString(), outcome: item.outcome ?? 'done', finisher_id: item.finisher_id } : null,
    group: isGroupKey(item.group_key) ? item.group_key : null,
    unit_key: item.unit_key ?? null,
    source: {
      task_id: item.task_id,
      question_id: item.question_id,
      // The question's version as this board read it (task 747b5073): an answer tap sends it, and a question changed since answers 409.
      question_version: item.question ? item.question.updated_at.toISOString() : null,
      // A project question has no task (task 8a62999e): its project id tells an answer tap where to post.
      question_project_id: item.question && !item.question.task ? item.question.project_id ?? null : null,
      task_status: ctx.task?.status ?? null,
      review_of_task_id: item.review_of_task_id ?? null,
    },
    question,
    email: x.emails?.get(item.id) ?? null,
  };
}

/** The closing line from the counts of the run that placed today's cards (the newest run among them), or null. */
async function closingFor(db: QuestDb, items: readonly QuestCard[], rows: readonly BoardItemRow[]): Promise<string | null> {
  const shown = new Set(items.filter((c) => c.group !== null).map((c) => c.id));
  const runIds = [...new Set(rows.filter((r) => shown.has(r.id) && r.run_id).map((r) => r.run_id as string))];
  if (runIds.length === 0) return null;
  const run = await db.priorityRun.findFirst({ where: { id: { in: runIds } }, orderBy: { built_at: 'desc' }, select: { counts: true } });
  const c = run?.counts as { moving_without_you?: unknown; waiting_on_others?: unknown; held_for_admin_day?: unknown } | null | undefined;
  if (!c) return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return closingWords({ moving_without_you: n(c.moving_without_you), waiting_on_others: n(c.waiting_on_others), held_for_admin_day: n(c.held_for_admin_day) });
}

async function snapshotNames(db: QuestDb, items: readonly BoardItemRow[]) {
  const ids = (k: 'client_id' | 'project_id' | 'site_id') => [...new Set(items.map((i) => i[k]).filter((v): v is string => !!v))];
  const [clients, projects, sites] = await Promise.all([
    ids('client_id').length ? db.client.findMany({ where: { id: { in: ids('client_id') } }, select: { id: true, name: true } }) : Promise.resolve([]),
    ids('project_id').length ? db.project.findMany({ where: { id: { in: ids('project_id') } }, select: { id: true, name: true } }) : Promise.resolve([]),
    ids('site_id').length ? db.site.findMany({ where: { id: { in: ids('site_id') } }, select: { id: true, name: true, url: true } }) : Promise.resolve([]),
  ]);
  return {
    clients: new Map(clients.map((c) => [c.id, c])),
    projects: new Map(projects.map((p) => [p.id, p])),
    sites: new Map(sites.map((s) => [s.id, s])),
  };
}

/** HomeItemState.effort_minutes, the nightly guess, for the cards whose ref is also a home key (task:<id>). */
async function effortFor(db: QuestDb, ownerId: string, items: readonly BoardItemRow[]): Promise<Map<string, number>> {
  const keys = items.filter((i) => i.size_minutes === null).map((i) => i.ref_key);
  if (keys.length === 0) return new Map();
  const rows = await db.homeItemState.findMany({ where: { user_id: ownerId, item_key: { in: keys }, effort_minutes: { not: null } }, select: { item_key: true, effort_minutes: true } });
  return new Map(rows.map((r) => [r.item_key, r.effort_minutes as number]));
}

/**
 * How `card.send` is filled (spec 3.17): for a thread: ref, the owner's owed_send switch and his owed-thread row for that
 * thread (not joined to another; drafted, or needs_thought holding a short draft). The send route stays the one gate.
 */
async function sendFor(db: QuestDb, ownerId: string, items: readonly BoardItemRow[]): Promise<Map<string, QuestCard['send']>> {
  const threadRefs = items.filter((i) => i.ref_key.startsWith('thread:') && i.state !== 'finished').map((i) => i.ref_key);
  const out = new Map<string, QuestCard['send']>();
  if (threadRefs.length === 0) return out;
  const settings = await db.homeKeeperSettings.findUnique({ where: { user_id: ownerId }, select: { owed_send: true } });
  if (!settings?.owed_send) return out;
  const rows = await db.homeOwedThread.findMany({
    where: { user_id: ownerId, thread_key: { in: threadRefs }, joined_to_key: null, state: { in: ['drafted', 'needs_thought'] } },
    select: { thread_key: true, state: true, draft_id: true, short_draft_id: true },
  });
  for (const r of rows) {
    if (r.state === 'needs_thought' && !r.short_draft_id) continue;
    if (!r.draft_id && !r.short_draft_id) continue;
    out.set(r.thread_key, { item_key: r.thread_key, draft_id: r.draft_id, short_draft_id: r.short_draft_id });
  }
  return out;
}

/** Today's calendar events in the owner's zone (the same window as GET /api/today/calendar). */
export async function todaysEvents(db: QuestDb, date: string, timezone: string) {
  const { start, end } = getDayBoundsForTimezone(date, timezone);
  return db.calendarEvent.findMany({
    where: { starts_at: { gte: start, lte: end } },
    select: { event_id: true, title: true, starts_at: true, ends_at: true, all_day: true, meet_url: true, location: true },
    orderBy: { starts_at: 'asc' },
  });
}

/** Mike's free minutes today from his calendar (freeMinutes in lib/home/today.ts), or null when the calendar cannot be read. */
export async function freeMinutesToday(db: QuestDb, date: string, timezone: string, now: Date): Promise<number | null> {
  try {
    const events = await todaysEvents(db, date, timezone);
    return freeMinutes(events.map((e) => ({ id: e.event_id, title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, all_day: e.all_day })), now);
  } catch {
    return null;
  }
}

export async function boardFor(db: QuestDb, ownerId: string, today: TodayContext, now: Date): Promise<QuestBoardResponse> {
  const { day, timezone, date } = today;
  const rows = await db.questBoardItem.findMany({
    where: { day_id: day.id, state: { in: [...COUNTABLE_STATES] } },
    include: ITEM_INCLUDE,
  });
  const [snap, effort, send, free, sources, emails] = await Promise.all([
    snapshotNames(db, rows),
    effortFor(db, ownerId, rows),
    sendFor(db, ownerId, rows),
    freeMinutesToday(db, date, timezone, now),
    sourceLinksFor(db, rows),
    emailDetailsFor(db, ownerId, rows),
  ]);
  const ordered = orderItems(rows);
  const contexts = ordered.map(({ item }) => cardContext(item, snap));
  const pictures = await resolvePictures(db, contexts.map((c) => ({ site_id: c.site?.id ?? null, client_id: c.client?.id ?? null, project_id: c.project?.id ?? null })));
  const extras: CardExtras = { effort, send, sources, emails, timezone, now };
  const cards = ordered.map(({ item, slot }, i) => buildCard(item, slot, contexts[i], pictures[i], extras));
  // With a run on the board, the cards come in section order (spec priority-rework 8.6), the order the screen shows them.
  const sections = boardSections(cards.map((c, i) => ({ id: c.id, slot: c.slot, group: c.group, position: ordered[i].item.position })));
  const items = sections ? orderBySections(cards, sections) : cards;
  const closing = sections ? await closingFor(db, items, rows) : null;
  return {
    date,
    timezone,
    version: day.version,
    set_at: day.set_at ? day.set_at.toISOString() : null,
    carried_from: ymd(day.carried_from),
    cleared_at: day.cleared_at ? day.cleared_at.toISOString() : null,
    items,
    counts: {
      open: items.filter((c) => c.state === 'open').length,
      finished: items.filter((c) => c.state === 'finished').length,
      not_today: items.filter((c) => c.state === 'not_today').length,
      emergencies: items.filter((c) => c.slot === 'emergency').length,
    },
    battle: battleFor(items, free),
    sections,
    closing,
  };
}

/**
 * GET /api/quest-board: ensureToday first, then the board, or `{ unchanged, version, date }` when the screen already has this
 * version of today's board. Versions restart each day, so a screen left open overnight also sends the date it holds
 * (`since_date`): a different day is never unchanged.
 */
export async function readBoard(db: QuestDb, ownerId: string, now: Date, sinceVersion?: number, sinceDate?: string): Promise<QuestBoardResponse | QuestBoardUnchanged> {
  const today = await ensureToday(db, ownerId, now);
  const sameDay = sinceDate === undefined || sinceDate === today.date;
  if (sinceVersion !== undefined && sinceVersion === today.day.version && sameDay) return { unchanged: true, version: today.day.version, date: today.date };
  return boardFor(db, ownerId, today, now);
}
