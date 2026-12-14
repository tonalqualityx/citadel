import { randomUUID } from 'crypto';
import { Prisma, type QuestBoardItem } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { holdQuestionForChat } from '@/lib/tasks/answer-links';
import { boardFor, titleFor, cardContext, ITEM_INCLUDE } from './board';
import { restatesCard, type CardNames } from './copy';
import { bumpVersion, ensureToday, markClearedIfDone, writeEvents, ymd, type EventRow, type QuestDb, type QuestTx, type TodayContext } from './day';
import { planSet, type MergeOptions } from './merge';
import { isOpenEmergency } from './order';
import { closeThreadAsksForFinish } from './close-thread-asks';
import { parseBoardRef, siteIdOfRef, type BoardRef } from './ref';
import type { QuestActBody, QuestAddBody, QuestEditBody, QuestReorderBody, QuestSetBody, QuestSetItem } from './schemas';
import {
  LANE_ACT_ACTIONS,
  MAX_ITEMS,
  REOPEN_WINDOW_MS,
  type ActAction,
  type Actor,
  type ItemState,
  type QuestActResponse,
  type QuestBoardResponse,
  type QuestSkip,
} from './types';

/**
 * The Quest Board's writes (task 95cfe4ed; spec 3.3 to 3.8). Routes stay thin and call these. Every write runs ensureToday,
 * then one transaction that bumps the day's version once, writes the cards and one history row per change, and answers with
 * the whole board, so no caller patches its own copy.
 */

export interface Writer {
  ownerId: string;
  /** mike for the owner's session, bast for a lane key */
  actor: 'mike' | 'bast';
  lane: string | null;
  /** front-session | bast | mike | priority (the morning run, spec priority-rework 8.6), written to set_by */
  setBy: 'front-session' | 'bast' | 'mike' | 'priority';
}

/** What a priority run writes on a card beside the writer's fields (spec priority-rework 3.3; task 67eb8b4b). */
export interface RunFields {
  group_key: string;
  unit_key: string;
  run_id: string;
  line: Prisma.InputJsonValue;
}

/** How the morning run's set differs from a writer's (spec priority-rework 8.6). A plain set passes none of these. */
export interface SetOptions {
  /** Which cards are Mike's and stay as he set them, in place of the based_on_version test. */
  keep?: MergeOptions['keep'];
  /** Who a card the set drops is recorded as dropped by (default the writer). */
  dropBy?: Actor;
  /** The run's fields per ref. */
  runFields?: ReadonlyMap<string, RunFields>;
  /** A reason that restates the card's names is left off instead of refusing the whole set. */
  quietReasons?: boolean;
}

const ACTIVE: ItemState[] = ['open', 'not_today'];

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Resolving what the writer sent

interface Resolved {
  ref: string;
  parsed: BoardRef;
  task_id: string | null;
  question_id: string | null;
  names: CardNames;
}

const NAMES_SELECT = {
  client: { select: { name: true } },
  project: { select: { name: true } },
  site: { select: { name: true } },
} as const;

/**
 * Parse every ref, check the task or question exists (422 bad_ref), and gather the names the card will show so a reason that
 * restates them is refused (422 restates_card). Snapshot ids are used for refs that are not a task or question.
 */
async function resolveItems(db: QuestDb, items: readonly Pick<QuestSetItem, 'ref' | 'client_id' | 'project_id' | 'site_id'>[]): Promise<Resolved[]> {
  const parsed = items.map((it) => {
    const p = parseBoardRef(it.ref);
    if (!p) throw new ApiError(`Not a board ref: ${it.ref.slice(0, 80)}`, 422, 'bad_ref');
    return { it, p };
  });
  const taskIds = parsed.filter((x) => x.p.kind === 'task').map((x) => x.p.kind === 'task' ? x.p.id : '');
  const questionIds = parsed.filter((x) => x.p.kind === 'question').map((x) => x.p.kind === 'question' ? x.p.id : '');
  const [tasks, questions] = await Promise.all([
    taskIds.length ? db.task.findMany({ where: { id: { in: taskIds }, is_deleted: false }, select: { id: true, ...NAMES_SELECT } }) : Promise.resolve([]),
    questionIds.length
      ? db.taskQuestion.findMany({
        where: { id: { in: questionIds } },
        select: { id: true, task_id: true, task: { select: { is_deleted: true, ...NAMES_SELECT } }, project: { select: { name: true, client: { select: { name: true } } } } },
      })
      : Promise.resolve([]),
  ]);
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const questionById = new Map(questions.map((q) => [q.id, q]));

  const snapIds = (k: 'client_id' | 'project_id' | 'site_id') => [...new Set(parsed.flatMap(({ it, p }) => {
    if (p.kind === 'task' || p.kind === 'question') return [];
    const v = k === 'site_id' ? it.site_id ?? siteIdOfRef(p) : it[k];
    return v ? [v] : [];
  }))];
  const [clients, projects, sites] = await Promise.all([
    snapIds('client_id').length ? db.client.findMany({ where: { id: { in: snapIds('client_id') } }, select: { id: true, name: true } }) : Promise.resolve([]),
    snapIds('project_id').length ? db.project.findMany({ where: { id: { in: snapIds('project_id') } }, select: { id: true, name: true } }) : Promise.resolve([]),
    snapIds('site_id').length ? db.site.findMany({ where: { id: { in: snapIds('site_id') } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const name = (rows: { id: string; name: string }[], id: string | null | undefined) => (id ? rows.find((r) => r.id === id) ?? null : null);

  return parsed.map(({ it, p }) => {
    if (p.kind === 'task') {
      const t = taskById.get(p.id);
      if (!t) throw new ApiError(`No such task: ${p.id}`, 422, 'bad_ref');
      return { ref: it.ref, parsed: p, task_id: t.id, question_id: null, names: { client: t.client, project: t.project, site: t.site } };
    }
    if (p.kind === 'question') {
      const q = questionById.get(p.id);
      if (!q || q.task?.is_deleted) throw new ApiError(`No such question: ${p.id}`, 422, 'bad_ref');
      const names: CardNames = q.task
        ? { client: q.task.client, project: q.task.project, site: q.task.site }
        : { client: q.project?.client ?? null, project: q.project ? { name: q.project.name } : null, site: null };
      return { ref: it.ref, parsed: p, task_id: q.task_id, question_id: q.id, names };
    }
    return {
      ref: it.ref,
      parsed: p,
      task_id: null,
      question_id: null,
      names: { client: name(clients, it.client_id), project: name(projects, it.project_id), site: name(sites, it.site_id ?? siteIdOfRef(p)) },
    };
  });
}

function checkReason(reason: string | null | undefined, names: CardNames): void {
  if (reason && restatesCard(reason, names)) {
    throw new ApiError('The reason names the client, project or site the card already shows. Say why it is here now instead.', 422, 'restates_card');
  }
}

/** The group fields an add carries (spec priority-rework 3.3): only what the writer gave. */
function addGroupFields(body: QuestAddBody): { group_key?: string; unit_key?: string } {
  const out: { group_key?: string; unit_key?: string } = {};
  if (body.group_key !== undefined) out.group_key = body.group_key;
  if (body.unit_key !== undefined) out.unit_key = body.unit_key;
  return out;
}

/** The fields a set or add writes for one item: only what the writer gave. Snapshot ids are kept for refs that are not a task or question. */
function itemData(it: QuestSetItem | QuestAddBody, r: Resolved): Prisma.QuestBoardItemUncheckedUpdateInput {
  const live = r.parsed.kind === 'task' || r.parsed.kind === 'question';
  const data: Prisma.QuestBoardItemUncheckedUpdateInput = { task_id: r.task_id, question_id: r.question_id };
  if (it.label !== undefined) data.label = it.label;
  if (it.reason !== undefined) data.reason = it.reason;
  if (it.ask_kind !== undefined) data.ask_kind = it.ask_kind;
  if (it.size_minutes !== undefined) data.size_minutes = it.size_minutes;
  if (it.links !== undefined) data.links = it.links as Prisma.InputJsonValue;
  if (it.review_of_task_id !== undefined) data.review_of_task_id = it.review_of_task_id;
  if (!live) {
    if (it.client_id !== undefined) data.client_id = it.client_id;
    if (it.project_id !== undefined) data.project_id = it.project_id;
    const site = it.site_id ?? siteIdOfRef(r.parsed);
    if (site) data.site_id = site;
  }
  return data;
}

function createData(it: QuestSetItem | QuestAddBody, r: Resolved, dayId: string, position: number, version: number, w: Writer, now: Date): Prisma.QuestBoardItemCreateManyInput {
  const d = itemData(it, r) as Record<string, unknown>;
  return {
    id: randomUUID(),
    day_id: dayId,
    ref_key: r.ref,
    task_id: r.task_id,
    question_id: r.question_id,
    position,
    label: (d.label as string | undefined) ?? null,
    reason: (d.reason as string | undefined) ?? null,
    ask_kind: (d.ask_kind as string | undefined) ?? 'do',
    size_minutes: (d.size_minutes as number | undefined) ?? null,
    client_id: (d.client_id as string | undefined) ?? null,
    project_id: (d.project_id as string | undefined) ?? null,
    site_id: (d.site_id as string | undefined) ?? null,
    links: (it.links ?? []) as Prisma.InputJsonValue,
    review_of_task_id: it.review_of_task_id ?? null,
    emergency_at: it.emergency ? now : null,
    emergency_by: it.emergency ? w.actor : null,
    state: 'open',
    state_at: now,
    state_by: w.actor,
    state_version: version,
    added_by: w.actor,
    created_at: now,
    updated_at: now,
  };
}

function guardCount(n: number): void {
  if (n > MAX_ITEMS) throw new ApiError(`A board holds at most ${MAX_ITEMS} cards`, 422, 'too_many');
}

/** Run one write: ensureToday, then the change in a transaction that bumps the version first and checks the cleared moment last. */
async function write<T>(
  db: QuestDb,
  w: Writer,
  now: Date,
  fn: (tx: QuestTx, today: TodayContext, version: number) => Promise<T>,
  opts: { sourceSync?: boolean } = {},
): Promise<{ result: T; cleared: boolean; board: QuestBoardResponse }> {
  const today = await ensureToday(db, w.ownerId, now, opts);
  const { result, cleared } = await db.$transaction(async (tx) => {
    const version = await bumpVersion(tx, today.day.id);
    const r = await fn(tx, today, version);
    const c = await markClearedIfDone(tx, today.day.id, now);
    return { result: r, cleared: c };
  });
  const day = await db.questBoardDay.findUnique({ where: { id: today.day.id } });
  const board = await boardFor(db, w.ownerId, { ...today, day: day ?? today.day }, now);
  return { result, cleared, board };
}

/** Rewrite every card's position dense, in the order given (open order first, then the rest by old position). */
async function rewritePositions(tx: QuestTx, ordered: readonly { id: string; position: number }[]): Promise<void> {
  for (let i = 0; i < ordered.length; i += 1) {
    if (ordered[i].position !== i) await tx.questBoardItem.update({ where: { id: ordered[i].id }, data: { position: i } });
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.3 PUT /api/quest-board/today

export async function setBoard(db: QuestDb, w: Writer, given: QuestSetBody, now: Date, opts: SetOptions = {}): Promise<QuestBoardResponse> {
  guardCount(given.items.length);
  const resolved = await resolveItems(db, given.items);
  const body: QuestSetBody = opts.quietReasons
    ? { ...given, items: given.items.map((it, i) => (it.reason && restatesCard(it.reason, resolved[i].names) ? { ...it, reason: undefined } : it)) }
    : given;
  body.items.forEach((it, i) => checkReason(it.reason, resolved[i].names));

  const { board } = await write(db, w, now, async (tx, today, version) => {
    const existing = await tx.questBoardItem.findMany({ where: { day_id: today.day.id } });
    const plan = planSet(existing, body.items, body.based_on_version, { keep: opts.keep });
    const byRef = new Map(existing.map((e) => [e.ref_key, e]));
    const listIndex = new Map(body.items.map((it, i) => [it.ref, i]));

    for (const u of plan.updates) {
      const e = byRef.get(u.ref_key) as QuestBoardItem;
      const i = listIndex.get(u.ref_key);
      const data: Prisma.QuestBoardItemUncheckedUpdateInput = u.in_list && i !== undefined ? itemData(body.items[i], resolved[i]) : {};
      data.position = u.position;
      const run = u.in_list ? opts.runFields?.get(u.ref_key) : undefined;
      if (run) Object.assign(data, run);
      if (u.state) Object.assign(data, { state: u.state, state_at: now, state_by: u.state === 'dropped' && opts.dropBy ? opts.dropBy : w.actor, state_version: version });
      if (u.flag_emergency) Object.assign(data, { emergency_at: now, emergency_by: w.actor, emergency_outcome: null });
      const changed = u.state || u.flag_emergency || u.in_list || e.position !== u.position;
      if (changed) await tx.questBoardItem.update({ where: { id: e.id }, data });
    }
    if (plan.creates.length > 0) {
      await tx.questBoardItem.createMany({
        data: plan.creates.map((c) => ({ ...createData(body.items[c.index], resolved[c.index], today.day.id, c.position, version, w, now), ...(opts.runFields?.get(c.ref) ?? {}) })),
      });
    }
    await tx.questBoardDay.update({ where: { id: today.day.id }, data: { set_at: now, set_by: w.setBy } });
    await writeEvents(tx, today.day.id, [{
      item_id: null,
      ref_key: 'board',
      action: 'set',
      actor: w.actor,
      lane: w.lane,
      before: { order: plan.before },
      after: { order: plan.after, added: plan.added, dropped: plan.dropped, reopened: plan.reopened, kept_by_mike: plan.kept_by_mike, based_on_version: body.based_on_version ?? null },
    }], now);
    const total = await tx.questBoardItem.count({ where: { day_id: today.day.id, state: { in: [...ACTIVE] } } });
    guardCount(total);
  });
  return board;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.4 POST /api/quest-board/items

export async function addItem(db: QuestDb, w: Writer, body: QuestAddBody, now: Date): Promise<QuestBoardResponse> {
  const [r] = await resolveItems(db, [body]);
  checkReason(body.reason, r.names);
  const { board } = await write(db, w, now, async (tx, today, version) => {
    const items = await tx.questBoardItem.findMany({ where: { day_id: today.day.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
    const found = items.find((i) => i.ref_key === r.ref) ?? null;
    let id: string;
    let state: string;
    const before = found ? { state: found.state, position: found.position } : null;
    if (found) {
      id = found.id;
      const data = { ...itemData(body, r), ...addGroupFields(body) };
      state = found.state;
      if (found.state === 'dropped' || found.state === 'tomorrow') {
        state = 'open';
        Object.assign(data, { state, state_at: now, state_by: w.actor, state_version: version });
      }
      if (body.emergency && found.emergency_at === null && found.state !== 'finished') Object.assign(data, { emergency_at: now, emergency_by: w.actor });
      await tx.questBoardItem.update({ where: { id }, data });
    } else {
      if (items.filter((i) => ACTIVE.includes(i.state as ItemState)).length + 1 > MAX_ITEMS) guardCount(MAX_ITEMS + 1);
      const row = { ...createData(body, r, today.day.id, items.length, version, w, now), ...addGroupFields(body) };
      await tx.questBoardItem.createMany({ data: [row] });
      id = row.id as string;
      state = 'open';
    }
    if (state !== 'finished') {
      const others = items.filter((i) => i.id !== id);
      const open = others.filter((i) => i.state === 'open');
      const at = Math.min(body.position ?? open.length, open.length);
      const me = { id, position: found?.position ?? items.length };
      const openOrder = state === 'open' ? [...open.slice(0, at), me, ...open.slice(at)] : open;
      const rest = others.filter((i) => i.state !== 'open');
      await rewritePositions(tx, [...openOrder, ...(state === 'open' ? [] : [me]), ...rest]);
    }
    await writeEvents(tx, today.day.id, [{ item_id: id, ref_key: r.ref, action: 'add', actor: w.actor, lane: w.lane, before, after: { state, position: body.position ?? null } }], now);
  });
  return board;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.5 POST /api/quest-board/reorder

export async function reorderBoard(db: QuestDb, w: Writer, body: QuestReorderBody, now: Date): Promise<QuestBoardResponse> {
  const { board } = await write(db, w, now, async (tx, today) => {
    const items = await tx.questBoardItem.findMany({ where: { day_id: today.day.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
    const named = 'ids' in body ? body.ids : body.refs;
    const key = (i: QuestBoardItem) => ('ids' in body ? i.id : i.ref_key);
    const byKey = new Map(items.map((i) => [key(i), i]));
    for (const k of named) if (!byKey.has(k)) throw new ApiError(`Not on today's board: ${k.slice(0, 80)}`, 422, 'bad_ref');
    const open = items.filter((i) => i.state === 'open');
    const namedOpen = [...new Set(named)].map((k) => byKey.get(k) as QuestBoardItem).filter((i) => i.state === 'open');
    const namedIds = new Set(namedOpen.map((i) => i.id));
    const openOrder = [...namedOpen, ...open.filter((i) => !namedIds.has(i.id))];
    const rest = items.filter((i) => i.state !== 'open');
    await rewritePositions(tx, [...openOrder, ...rest]);
    await writeEvents(tx, today.day.id, [{
      item_id: null,
      ref_key: 'board',
      action: 'reorder',
      actor: w.actor,
      lane: w.lane,
      before: { order: open.map((i) => i.ref_key) },
      after: { order: openOrder.map((i) => i.ref_key) },
    }], now);
  });
  return board;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.6 POST /api/quest-board/items/:id/act

type ItemUpdate = Prisma.QuestBoardItemUncheckedUpdateInput;

/** The act table (spec 3.6), pure: the update for one action from the card's current state, or the refusal. */
export function planAct(
  item: Pick<QuestBoardItem, 'state' | 'state_by' | 'state_at' | 'emergency_at' | 'emergency_outcome' | 'not_today_count' | 'added_by'>,
  body: Pick<QuestActBody, 'action' | 'outcome' | 'finisher_id' | 'celebration_id'>,
  actor: 'mike' | 'bast',
  now: Date,
): { data: ItemUpdate; state: ItemState; stateChanged: boolean; noop?: boolean; toEnd?: boolean; fromSource?: boolean } {
  const s = item.state as ItemState;
  const active = s === 'open' || s === 'not_today';
  // The work was finished at its source a moment before Mike's tap (a poll ran between the screen's call to the work's own
  // endpoint and its finish): his finish still lands, with his outcome, finisher and celebration.
  const sourceDone = s === 'finished' && item.state_by === 'source';
  const notOpen = () => new ApiError(`That card is ${s.replace('_', ' ')}, so it cannot take ${body.action.replace('_', ' ')}`, 409, 'not_open');
  const to = (state: ItemState, extra: ItemUpdate = {}) => ({ data: { state, state_at: now, state_by: actor, ...extra }, state, stateChanged: true });
  switch (body.action) {
    case 'finish':
      if (!active && !sourceDone) throw notOpen();
      return { ...to('finished', { outcome: body.outcome ?? 'done', finisher_id: body.finisher_id ?? null, celebration_id: body.celebration_id ?? null }), fromSource: sourceDone };
    case 'reopen': {
      const recent = s === 'finished' && item.state_by === 'mike' && item.state_at !== null && now.getTime() - item.state_at.getTime() <= REOPEN_WINDOW_MS;
      if (!recent) throw new ApiError('Only a card you finished in the last ten minutes can be put back', 409, 'cannot_reopen');
      return to('open', { outcome: null, finisher_id: null, celebration_id: null });
    }
    case 'not_today':
      if (s !== 'open') throw notOpen();
      return to('not_today', { not_today_count: item.not_today_count + 1 });
    case 'tomorrow':
      if (!active) throw notOpen();
      return to('tomorrow');
    case 'drop':
      if (!active) throw notOpen();
      return to('dropped');
    case 'handled': {
      // Handled is Mike's own finishing tap, so it keeps the finisher and celebration the screen picked (spec 3.12).
      const handled = { outcome: 'handled', emergency_outcome: 'handled', finisher_id: body.finisher_id ?? null, celebration_id: body.celebration_id ?? null };
      if (sourceDone && item.emergency_at !== null && item.emergency_outcome === null) {
        return { ...to('finished', handled), fromSource: true };
      }
      if (!isOpenEmergency(item)) throw notOpen();
      return to('finished', handled);
    }
    case 'not_emergency':
      if (!isOpenEmergency(item)) throw notOpen();
      return { data: { emergency_outcome: 'not_emergency' }, state: 'open', stateChanged: false, toEnd: item.added_by === 'rule' };
    case 'flag_emergency':
      if (!active) throw notOpen();
      if (isOpenEmergency(item)) return { data: {}, state: s, stateChanged: false, noop: true };
      return s === 'not_today'
        ? to('open', { emergency_at: now, emergency_by: actor, emergency_outcome: null })
        : { data: { emergency_at: now, emergency_by: actor, emergency_outcome: null }, state: 'open', stateChanged: false };
    case 'talk':
      if (!active) throw notOpen();
      return { data: { talk_at: now }, state: s, stateChanged: false };
    case 'talked':
      return { data: { talk_at: null }, state: s, stateChanged: false };
    default:
      throw new ApiError('Unknown action', 400, 'invalid');
  }
}

export async function actOnItem(db: QuestDb, w: Writer, itemId: string, body: QuestActBody, now: Date): Promise<QuestActResponse> {
  if (w.actor === 'bast' && !LANE_ACT_ACTIONS.includes(body.action as ActAction)) {
    throw new ApiError(`Only Mike's own session may take ${body.action}; a lane key may drop, flag an emergency or record a talk`, 403, 'not_allowed');
  }
  const today = await ensureToday(db, w.ownerId, now, { sourceSync: false });
  const item = await db.questBoardItem.findUnique({ where: { id: itemId }, include: { day: { select: { owner_user_id: true } } } });
  if (!item || item.day.owner_user_id !== w.ownerId) throw new ApiError('Not found', 404, 'not_found');
  if (body.action !== 'talked' && item.day_id !== today.day.id) throw new ApiError('That card is not on today\'s board', 404, 'not_found');

  const first = planAct(item, body, w.actor, now);
  if (first.noop) {
    const board = await boardFor(db, w.ownerId, today, now);
    return { board, item_id: item.id, item_state: item.state as ItemState, board_cleared: false };
  }

  const { result, cleared, board } = await write(db, w, now, async (tx, t, version) => {
    // Re-read under the day's lock (the version bump), so two taps on one card cannot both apply.
    const cur = await tx.questBoardItem.findUnique({ where: { id: item.id } });
    if (!cur) throw new ApiError('Not found', 404, 'not_found');
    const plan = planAct(cur, body, w.actor, now);
    // A source finish that cleared the board took the cleared moment from Mike's tap: it was set in the same instant as this
    // card's source finish, and nobody celebrated it (the screen celebrates only its own taps). Give it back to this tap, once.
    const day = plan.fromSource ? await tx.questBoardDay.findUnique({ where: { id: t.day.id }, select: { cleared_at: true } }) : null;
    const sourceCleared = !!(plan.fromSource && day?.cleared_at && cur.state_at && day.cleared_at.getTime() === cur.state_at.getTime());
    const data: ItemUpdate = { ...plan.data };
    if (plan.stateChanged) data.state_version = version;
    const before = { state: cur.state, emergency: isOpenEmergency(cur), talk: cur.talk_at !== null, position: cur.position };
    if (body.action === 'talked') {
      // The chat happened: clear the request on every board the ref sits on, so the next check-in stops listing it.
      const sameRef = await tx.questBoardItem.findMany({ where: { ref_key: item.ref_key, talk_at: { not: null }, day: { owner_user_id: w.ownerId } }, select: { id: true, day_id: true } });
      await tx.questBoardItem.updateMany({ where: { id: { in: [item.id, ...sameRef.map((r) => r.id)] } }, data: { talk_at: null } });
    } else {
      await tx.questBoardItem.update({ where: { id: item.id }, data });
    }
    if (plan.toEnd) {
      const max = await tx.questBoardItem.aggregate({ where: { day_id: t.day.id }, _max: { position: true } });
      await tx.questBoardItem.update({ where: { id: item.id }, data: { position: (max._max.position ?? 0) + 1 } });
    }
    // Task 4c1f4d87: his finishing tap on an email card closes the asks behind it, so they never raise the card again.
    if (w.actor === 'mike' && plan.state === 'finished' && (body.action === 'finish' || body.action === 'handled')) {
      await closeThreadAsksForFinish(tx, item.ref_key, now);
    }
    if (body.action === 'talk' && item.question_id) {
      const q = await tx.taskQuestion.findUnique({ where: { id: item.question_id }, select: { state: true } });
      if (q?.state === 'open') await holdQuestionForChat(tx, item.question_id, null, now);
    }
    const after: Record<string, unknown> = { state: plan.state };
    if (body.outcome || body.action === 'handled') after.outcome = body.action === 'handled' ? 'handled' : body.outcome;
    if (body.finisher_id) after.finisher_id = body.finisher_id;
    if (body.celebration_id) after.celebration_id = body.celebration_id;
    const ev: EventRow = { item_id: item.id, ref_key: item.ref_key, action: body.action, actor: w.actor, lane: w.lane, before, after };
    await writeEvents(tx, item.day_id === t.day.id ? t.day.id : item.day_id, [ev], now);
    return { state: plan.state, sourceCleared };
  }, { sourceSync: false });
  return { board, item_id: item.id, item_state: result.state, board_cleared: cleared || result.sourceCleared };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.7 PATCH /api/quest-board/items/:id

export async function editItem(db: QuestDb, w: Writer, itemId: string, body: QuestEditBody, now: Date): Promise<QuestBoardResponse> {
  const today = await ensureToday(db, w.ownerId, now);
  const item = await db.questBoardItem.findUnique({ where: { id: itemId }, include: ITEM_INCLUDE });
  if (!item || item.day_id !== today.day.id) throw new ApiError('Not found', 404, 'not_found');
  const parsed = parseBoardRef(item.ref_key);
  const live = parsed?.kind === 'task' || parsed?.kind === 'question';
  const data: ItemUpdate = {};
  const changed: Record<string, unknown> = {};
  const set = (k: keyof QuestEditBody, v: unknown) => { (data as Record<string, unknown>)[k] = v; changed[k] = v; };
  if (body.label !== undefined) set('label', body.label);
  if (body.reason !== undefined) set('reason', body.reason);
  if (body.ask_kind !== undefined) set('ask_kind', body.ask_kind);
  if (body.size_minutes !== undefined) set('size_minutes', body.size_minutes);
  if (body.links !== undefined) set('links', body.links);
  if (body.review_of_task_id !== undefined) set('review_of_task_id', body.review_of_task_id);
  if (!live) {
    if (body.client_id !== undefined) set('client_id', body.client_id);
    if (body.project_id !== undefined) set('project_id', body.project_id);
    if (body.site_id !== undefined) set('site_id', body.site_id);
  }
  if (body.reason) {
    const [r] = live
      ? await resolveItems(db, [{ ref: item.ref_key }])
      : await resolveItems(db, [{
        ref: item.ref_key,
        client_id: (body.client_id === undefined ? item.client_id : body.client_id) ?? undefined,
        project_id: (body.project_id === undefined ? item.project_id : body.project_id) ?? undefined,
        site_id: (body.site_id === undefined ? item.site_id : body.site_id) ?? undefined,
      }]);
    checkReason(body.reason, r.names);
  }
  const before: Record<string, unknown> = {};
  for (const k of Object.keys(changed)) before[k] = (item as unknown as Record<string, unknown>)[k] ?? null;
  const { board } = await write(db, w, now, async (tx) => {
    await tx.questBoardItem.update({ where: { id: item.id }, data });
    await writeEvents(tx, item.day_id, [{ item_id: item.id, ref_key: item.ref_key, action: 'edit', actor: w.actor, lane: w.lane, before, after: changed }], now);
  });
  return board;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.8 GET /api/quest-board/skips

const SKIP_ACTIONS = ['not_today', 'tomorrow', 'drop', 'talk'] as const;

export async function listSkips(db: QuestDb, ownerId: string, days: number, now: Date): Promise<{ items: QuestSkip[] }> {
  const today = await ensureToday(db, ownerId, now);
  const since = new Date(now.getTime() - days * 24 * 3600 * 1000);
  const events = await db.questBoardEvent.findMany({
    where: { actor: 'mike', action: { in: [...SKIP_ACTIONS] }, created_at: { gte: since }, day: { owner_user_id: ownerId } },
    include: { day: { select: { date: true } } },
    orderBy: { created_at: 'desc' },
  });
  const talking = await db.questBoardItem.findMany({
    where: { talk_at: { not: null }, day: { owner_user_id: ownerId } },
    include: { ...ITEM_INCLUDE, day: { select: { date: true } } },
    orderBy: { talk_at: 'desc' },
  });
  const itemIds = [...new Set(events.map((e) => e.item_id).filter((id): id is string => !!id))];
  const items = itemIds.length ? await db.questBoardItem.findMany({ where: { id: { in: itemIds } }, include: ITEM_INCLUDE }) : [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const onBoard = new Set((await db.questBoardItem.findMany({ where: { day_id: today.day.id, state: { in: [...ACTIVE] } }, select: { ref_key: true } })).map((r) => r.ref_key));
  const empty = { clients: new Map(), projects: new Map(), sites: new Map() };

  const out: QuestSkip[] = [];
  const talkRefs = new Set<string>();
  for (const e of events) {
    const item = e.item_id ? byId.get(e.item_id) : undefined;
    if (e.action === 'talk') talkRefs.add(e.ref_key);
    out.push({
      ref_key: e.ref_key,
      title: item ? titleFor(item, cardContext(item, empty)) : e.ref_key,
      date: ymd(e.day.date) as string,
      action: e.action as QuestSkip['action'],
      actor: 'mike',
      at: e.created_at.toISOString(),
      not_today_count: item?.not_today_count ?? 0,
      still_on_board: onBoard.has(e.ref_key),
    });
  }
  for (const t of talking) {
    if (talkRefs.has(t.ref_key)) continue;
    talkRefs.add(t.ref_key);
    out.push({
      ref_key: t.ref_key,
      title: titleFor(t, cardContext(t, empty)),
      date: ymd(t.day.date) as string,
      action: 'talk',
      actor: 'mike',
      at: (t.talk_at as Date).toISOString(),
      not_today_count: t.not_today_count,
      still_on_board: onBoard.has(t.ref_key),
    });
  }
  out.sort((a, b) => b.at.localeCompare(a.at));
  return { items: out };
}
