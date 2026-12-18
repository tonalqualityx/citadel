/**
 * The hub's reads (spec 5.1 to 5.3): today's stored morning run, the live state of every member it names (one batch per
 * source), Mike's own hub state, then `buildContainers`. Nothing here ranks: with no run, there are no cards with an order.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { readAgents, readOwedToUs, readReadyToInvoice, readSales, type Reading } from '@/lib/home/health/load';
import { noteRef } from '@/lib/priority/ids';
import { findMorningRun, toRunDto } from '@/lib/priority/run';
import type { PriorityGroup, RankedUnit } from '@/lib/priority/types';
import { parseBoardRef } from '@/lib/quest-board/ref';
import { resolveUserTimezone } from '@/lib/services/user-timezone';
import { DATE_AREA, readDateSources } from '@/lib/tasks/date-changes';
import { itemSummary } from './summary';
import { isInternalProject } from '@/lib/tasks/plan-schema';
import { noOpenBlockerWhere } from '@/lib/tasks/ready';
import { getZonedDateString } from '@/lib/utils/time';
import { COULD_NOT_READ, LIST_TITLE, MONEY_TITLE, NOT_WAITING_ON_YOU, SECTION, STATUS, STATUS_CLOSED, returnDayLabel, shortDate } from './copy';
import {
  buildContainers,
  countCells,
  isHidden,
  listKeyOf,
  monogram,
  type ContainerInput,
  type HubClientFacts,
  type HubLiveItem,
  type HubProjectFacts,
  type HubStateFacts,
} from './containers';
import { projectRealDate, taskRealDate } from './dates';
import { getIncident, linkOutageTasks, openIncidentsForHub } from './incidents';
import { attachDealCards, dealFeed, dealStep, loadDeal, OPEN_DEAL_WHERE, readDealRefs, stageLabel } from './deals';
import { loadFresh, type FreshRow } from './fresh';
import { loadMoneyItems, moneyCard, moneyScreen, type MoneyRead } from './money';
import { FRESH_CAP, HUB_ADMIN_HEADS, NEW_FROM_DAYS, QUIET_DAYS } from './rules';
import { returnDay } from './time';
import type {
  HubContainer,
  HubContainerScreen,
  HubCount,
  HubFresh,
  HubIncident,
  HubItem,
  HubList,
  HubListKey,
  HubProjectRow,
  HubScreen,
  HubSection,
} from './types';

const DAY_MS = 86_400_000;
const CLOSED_TASK = ['done', 'abandoned'];

/**
 * Whether an open question still belongs on his screen (task 2fa90cb1). A question of his homed on a card that is done, dropped or
 * deleted closed with that card (spec 7.6), even when the close never ran on it; a question to a client stays while it is open,
 * because it can still gate the work after the card that sent it is done.
 */
export function questionOnScreen(q: { state: string; asked_of_contact_id?: string | null; task?: { status: string; is_deleted: boolean } | null }): boolean {
  if (q.state !== 'open') return false;
  if (!q.task || q.asked_of_contact_id) return true;
  return !q.task.is_deleted && !CLOSED_TASK.includes(q.task.status);
}
const ACTIVE_PROJECT = ['ready', 'in_progress'] as const;

// ------------------------------------------------------------------------------------------------ settings and state

/** Mike's hub row, made on the first read with `new_from` that moment less two days (3.1). */
export async function ensureSettings(db: PrismaClient, ownerId: string, now: Date) {
  const found = await db.hubSettings.findUnique({ where: { user_id: ownerId } });
  if (found) return found;
  return db.hubSettings.upsert({ where: { user_id: ownerId }, create: { user_id: ownerId, new_from: new Date(now.getTime() - NEW_FROM_DAYS * DAY_MS) }, update: {} });
}

async function loadStates(db: PrismaClient, ownerId: string): Promise<Record<string, HubStateFacts>> {
  const rows = await db.hubItemState.findMany({ where: { user_id: ownerId }, select: { key: true, return_at: true, wrong_at: true, new_cleared_at: true, bumps: true, not_now_at: true } });
  const out: Record<string, HubStateFacts> = {};
  for (const r of rows) out[r.key] = { return_at: r.return_at?.toISOString() ?? null, wrong_at: r.wrong_at?.toISOString() ?? null, new_cleared_at: r.new_cleared_at?.toISOString() ?? null, bumps: r.bumps, not_now_at: r.not_now_at?.toISOString() ?? null };
  return out;
}

// ------------------------------------------------------------------------------------------------ live reads

interface LiveExtras {
  /** Facts the inner screens need beyond what containers read. */
  task: Map<string, { description: unknown; estimated_minutes: number | null; project_id: string | null; client_id: string | null }>;
  question: Map<string, { task_id: string | null; project_id: string | null; options: { id: string; label: string }[]; updated_at: Date }>;
  email: Map<string, { from: string | null; received: Date; gist: string | null; deep_link: string; draft: boolean; client_id: string | null; project_id: string | null }>;
}

/** The live state of every ref given, one batch per source (5.1). A ref whose read fails is left out, not guessed. */
async function readItems(db: PrismaClient, ownerId: string, refs: string[], noteTitles: Map<string, string>, triageRef: string | null, timezone: string): Promise<{ items: Record<string, HubLiveItem>; extras: LiveExtras }> {
  const taskIds = new Set<string>();
  const questionIds = new Set<string>();
  const threads: { account: string; thread_id: string }[] = [];
  const siteIds = new Set<string>();
  const notes: string[] = [];
  for (const ref of new Set(refs)) {
    const p = parseBoardRef(ref);
    if (!p) continue;
    if (p.kind === 'task') taskIds.add(p.id);
    else if (p.kind === 'question') questionIds.add(p.id);
    else if (p.kind === 'note') notes.push(ref);
    else if (p.item.kind === 'thread') threads.push({ account: p.item.account, thread_id: p.item.thread_id });
    else if (p.item.kind === 'site') siteIds.add(p.item.id);
  }
  const [tasks, questions, asks, sites] = await Promise.all([
    taskIds.size
      ? db.task.findMany({
          where: { id: { in: [...taskIds] } },
          select: { id: true, title: true, status: true, is_deleted: true, project_id: true, client_id: true, site_id: true, tags: true, accord_id: true, incident_id: true, hard_due_at: true, hard_due_source: true, created_at: true, estimated_minutes: true, description: true },
        })
      : Promise.resolve([]),
    questionIds.size
      ? db.taskQuestion.findMany({
          where: { id: { in: [...questionIds] } },
          select: { id: true, question: true, state: true, task_id: true, project_id: true, options: true, created_at: true, updated_at: true, asked_of_contact_id: true, task: { select: { status: true, is_deleted: true, project_id: true, client_id: true, site_id: true, hard_due_at: true, hard_due_source: true } }, project: { select: { client_id: true } } },
        })
      : Promise.resolve([]),
    threads.length
      ? db.emailAsk.findMany({
          where: { OR: threads },
          select: { account: true, thread_id: true, state: true, subject: true, from_name: true, gist: true, intent: true, client_id: true, project_id: true, received_at: true, deep_link: true, draft_url: true, task_id: true },
          orderBy: { received_at: 'desc' },
        })
      : Promise.resolve([]),
    siteIds.size
      ? db.homeSiteIncident.findMany({ where: { user_id: ownerId, site_id: { in: [...siteIds] } }, select: { site_id: true, domain: true, client_id: true, started_at: true, closed_at: true }, orderBy: { started_at: 'desc' } })
      : Promise.resolve([]),
  ]);

  const items: Record<string, HubLiveItem> = {};
  const extras: LiveExtras = { task: new Map(), question: new Map(), email: new Map() };
  for (const t of tasks) {
    const ref = `task:${t.id}`;
    items[ref] = {
      ref, type: 'task', title: t.title, open: !t.is_deleted && !CLOSED_TASK.includes(t.status) && t.status !== 'triage',
      client_id: t.client_id, project_id: t.project_id, site_id: t.site_id, tags: t.tags, accord_id: t.accord_id, email_intent: null,
      date: taskRealDate(t, timezone), created_at: t.created_at.toISOString(), minutes: t.estimated_minutes, triage: false, incident_id: t.incident_id,
    };
    extras.task.set(ref, { description: t.description, estimated_minutes: t.estimated_minutes, project_id: t.project_id, client_id: t.client_id });
  }
  for (const q of questions) {
    const ref = `question:${q.id}`;
    const opts = Array.isArray(q.options) ? (q.options as { id?: string; label?: string }[]).filter((o) => o && o.id && o.label).map((o) => ({ id: String(o.id), label: String(o.label) })) : [];
    items[ref] = {
      ref, type: 'question', title: q.question, open: questionOnScreen(q),
      client_id: q.task?.client_id ?? q.project?.client_id ?? null, project_id: q.task?.project_id ?? q.project_id ?? null, site_id: q.task?.site_id ?? null,
      tags: [], accord_id: null, email_intent: null, date: q.task ? taskRealDate(q.task, timezone) : null, created_at: q.created_at.toISOString(), minutes: 5, triage: false,
    };
    extras.question.set(ref, { task_id: q.task_id, project_id: q.project_id, options: opts, updated_at: q.updated_at });
  }
  const byThread = new Map<string, typeof asks>();
  for (const a of asks) {
    if (!a.thread_id) continue;
    const k = `thread:${a.account}:${a.thread_id}`;
    byThread.set(k, [...(byThread.get(k) ?? []), a]);
  }
  for (const [ref, list] of byThread) {
    const newest = list[0];
    const open = list.filter((a) => a.state === 'open');
    items[ref] = {
      ref, type: 'email', title: newest.subject, open: open.length > 0,
      client_id: list.find((a) => a.client_id)?.client_id ?? null, project_id: list.find((a) => a.project_id)?.project_id ?? null, site_id: null,
      tags: [], accord_id: null, email_intent: newest.intent ?? null, date: null, created_at: list[list.length - 1].received_at.toISOString(), minutes: 10, triage: false,
    };
    extras.email.set(ref, { from: newest.from_name, received: newest.received_at, gist: newest.gist, deep_link: newest.deep_link, draft: list.some((a) => !!a.draft_url), client_id: items[ref].client_id, project_id: items[ref].project_id });
  }
  const seenSite = new Set<string>();
  for (const s of sites) {
    if (seenSite.has(s.site_id)) continue; // newest first: the latest signal for the site
    seenSite.add(s.site_id);
    const ref = `site:${s.site_id}`;
    items[ref] = {
      ref, type: 'site', title: `${s.domain} is down`, open: !s.closed_at, client_id: s.client_id, project_id: null, site_id: s.site_id,
      tags: [], accord_id: null, email_intent: null, date: null, created_at: s.started_at.toISOString(), minutes: 15, triage: false,
    };
  }
  for (const ref of notes) {
    items[ref] = {
      ref, type: 'note', title: noteTitles.get(ref) ?? (ref === triageRef ? 'Look over the Triage pile' : 'A note from this morning'), open: true,
      client_id: null, project_id: null, site_id: null, tags: [], accord_id: null, email_intent: null, date: null, created_at: new Date(0).toISOString(), minutes: null, triage: ref === triageRef,
    };
  }
  return { items, extras };
}

async function readClients(db: PrismaClient, ids: string[]): Promise<Record<string, HubClientFacts>> {
  if (ids.length === 0) return {};
  const rows = await db.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, logo_url: true, logo_dark_url: true } });
  return Object.fromEntries(rows.map((c) => [c.id, c]));
}

/** Project facts (4.5): name, client, internal, the done meter and the real date (7.5). */
export async function readProjects(db: PrismaClient, ids: string[]): Promise<Record<string, HubProjectFacts & { status: string; last_movement: Date | null }>> {
  if (ids.length === 0) return {};
  const [rows, counts, setupCards] = await Promise.all([
    db.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, client_id: true, type: true, status: true, target_date: true, updated_at: true, client: { select: { name: true } } } }),
    db.task.groupBy({ by: ['project_id', 'status'], where: { project_id: { in: ids }, is_deleted: false, status: { not: 'triage' } }, _count: { _all: true } }),
    db.task.findMany({ where: { project_id: { in: ids }, triage_kind: 'project_setup', is_deleted: false }, select: { id: true, project_id: true } }),
  ]);
  const dateRows = setupCards.length
    ? await db.triageChange.findMany({ where: { task_id: { in: setupCards.map((c) => c.id) }, area: DATE_AREA, detail: { not: Prisma.DbNull } }, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 500, select: { task_id: true, line: true, by: true, created_at: true, detail: true } })
    : [];
  const cardProject = new Map(setupCards.map((c) => [c.id, c.project_id]));
  const out: Record<string, HubProjectFacts & { status: string; last_movement: Date | null }> = {};
  for (const p of rows) {
    const mine = counts.filter((c) => c.project_id === p.id);
    const total = mine.reduce((n, c) => n + c._count._all, 0);
    const done = mine.filter((c) => CLOSED_TASK.includes(c.status)).reduce((n, c) => n + c._count._all, 0);
    const target = p.target_date ? p.target_date.toISOString().slice(0, 10) : null;
    const sources = readDateSources(dateRows.filter((r) => cardProject.get(r.task_id) === p.id), { start_date: null, target_date: target });
    out[p.id] = {
      id: p.id,
      name: p.name,
      client_id: p.client_id,
      internal: isInternalProject({ type: p.type, client_name: p.client?.name ?? null }),
      done: total > 0 ? { done, total } : null,
      date: projectRealDate(p.target_date, sources.launch ? { kind: sources.launch.kind, label: sources.launch.label } : null),
      status: p.status,
      last_movement: p.updated_at,
    };
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the shared read

interface HubRead {
  now: Date;
  timezone: string;
  run: { id: string; date: string; built_at: string; ruleset: string; units: RankedUnit[]; groups: PriorityGroup[]; counts: { waiting_on_others: number; moving_without_you: number; held_for_admin_day: number } } | null;
  input: ContainerInput;
  containers: HubContainer[];
  fresh: FreshRow[];
  extras: LiveExtras;
  projects: Record<string, HubProjectFacts & { status: string; last_movement: Date | null }>;
  states: Record<string, HubStateFacts>;
  money: MoneyRead;
}

export async function readHub(db: PrismaClient, ownerId: string, now: Date, more: { refs?: string[]; projectIds?: string[]; showKeys?: string[] } = {}): Promise<HubRead> {
  const timezone = await resolveUserTimezone(ownerId);
  const today = getZonedDateString(now, timezone);
  const settings = await ensureSettings(db, ownerId, now);
  const [runRow, states, incidents, records, board, pinRows, groupRows] = await Promise.all([
    findMorningRun(db, ownerId, today),
    loadStates(db, ownerId),
    db.homeSiteIncident.findMany({ where: { user_id: ownerId, closed_at: null }, select: { site_id: true, domain: true } }),
    openIncidentsForHub(db),
    db.questBoardDay.findFirst({ where: { owner_user_id: ownerId, date: new Date(`${today}T00:00:00.000Z`) }, select: { items: { where: { group_key: 'new', state: 'open' }, select: { ref_key: true } } } }),
    db.hubPin.findMany({ where: { user_id: ownerId, day: new Date(`${today}T00:00:00.000Z`), removed_at: null }, orderBy: [{ placed_at: 'asc' }, { id: 'asc' }], select: { key: true, place: true, placed_at: true } }),
    db.hubGroup.findMany({ where: { user_id: ownerId, closed_at: null }, orderBy: { created_at: 'asc' }, select: { id: true, title: true, refs: true } }),
  ]);
  // Task 181b9b49: a pinned project card the run does not hold shows his work on it.
  const pinProjects = pinRows.map((p) => p.key).filter((k) => k.startsWith('c:project:'));
  const pinWork = await Promise.all(pinProjects.map(async (k) => [k, await myWork(db, ownerId, k.slice('c:project:'.length))] as const));
  const pinProjectRefs = Object.fromEntries(pinWork.map(([k, w]) => [k, [...w.tasks, ...w.questions, ...w.emails]]));
  const dto = runRow ? toRunDto(runRow) : null;
  const units = dto?.units ?? [];
  const arrivals = (board?.items ?? []).map((i) => i.ref_key);
  const [fresh, money] = await Promise.all([loadFresh(db, ownerId, settings.new_from, states), loadMoneyItems(db, now, timezone)]);

  const noteTitles = new Map<string, string>();
  for (const u of units) if (u.line.move && u.line.move.ref.startsWith('note:')) noteTitles.set(u.line.move.ref, u.line.move.text);
  const incidentRefs = records.flatMap((r) => [`site:${r.site_id}`, ...r.task_refs]);
  const refs = [...units.flatMap((u) => u.line.members), ...arrivals, ...fresh.map((f) => f.ref).filter((r) => !r.startsWith('report:')), ...incidentRefs, ...(more.refs ?? []),
    ...pinRows.map((p) => (p.key.startsWith('c:item:') ? p.key.slice('c:item:'.length) : p.key)).filter((k) => !k.startsWith('c:')), ...Object.values(pinProjectRefs).flat(), ...groupRows.flatMap((g) => g.refs)];
  const { items, extras } = await readItems(db, ownerId, refs, noteTitles, dto ? noteRef(`triage:${dto.date}`) : null, timezone);

  const clientIds = new Set<string>();
  const projectIds = new Set<string>([...(more.projectIds ?? []), ...pinProjects.map((k) => k.slice('c:project:'.length))]);
  for (const u of units) {
    if (u.line.client_id) clientIds.add(u.line.client_id);
    if (u.line.project_id) projectIds.add(u.line.project_id);
  }
  for (const r of records) if (r.client_id) clientIds.add(r.client_id);
  for (const it of Object.values(items)) {
    if (it.client_id) clientIds.add(it.client_id);
    if (it.project_id) projectIds.add(it.project_id);
  }
  const projects = await readProjects(db, [...projectIds]);
  for (const p of Object.values(projects)) if (p.client_id) clientIds.add(p.client_id);
  // Step 4: the open deals the run's units point at (a member task's accord, a source thread, the source unit).
  const taskAccordIds = [...new Set(Object.values(items).map((i) => i.accord_id).filter((v): v is string => !!v))];
  const deals = await readDealRefs(db, units, taskAccordIds);
  for (const d of deals) if (d.client_id) clientIds.add(d.client_id);
  const clients = await readClients(db, [...clientIds]);

  const input: ContainerInput = {
    units,
    groups: dto?.groups ?? [],
    items,
    clients,
    projects,
    // `showKeys`: build these containers as if not put off (the return cap reads a card's date while it is hidden)
    states: more.showKeys?.length ? Object.fromEntries(Object.entries(states).filter(([k]) => !more.showKeys!.includes(k))) : states,
    incident_sites: Object.fromEntries(incidents.map((i) => [i.site_id, i.domain])),
    incidents: records.map((r) => ({ id: r.id, site_id: r.site_id, title: r.title, client_id: r.client_id, last_event_at: r.last_event_at, task_refs: r.task_refs })),
    arrivals,
    new_refs: fresh.map((f) => f.ref),
    deals,
    money: { count: money.items.length, failed: money.failed.length },
    pins: pinRows.map((p) => ({ key: p.key, place: p.place, placed_at: p.placed_at.toISOString() })),
    made_groups: groupRows,
    pin_project_refs: pinProjectRefs,
    now,
    timezone,
  };
  const containers = buildContainers(input);
  await attachDealCards(db, containers, now);
  const moneyContainer = containers.find((c) => c.key === 'c:money');
  if (moneyContainer) moneyContainer.money = moneyCard(money);
  for (const f of fresh) f.container_key = containers.find((c) => c.kind !== 'emails' && c.item_refs.includes(f.ref))?.key ?? null;
  return {
    now,
    timezone,
    run: dto ? { id: dto.id, date: dto.date, built_at: dto.built_at, ruleset: dto.ruleset, units: dto.units, groups: dto.groups, counts: dto.counts } : null,
    input,
    containers,
    fresh,
    extras,
    projects,
    states,
    money,
  };
}

// ------------------------------------------------------------------------------------------------ GET /api/hub

async function countCard(key: HubCount['key'], label: string, href: string | null, read: () => Promise<Reading>): Promise<HubCount> {
  try {
    const r = await read();
    return { key, label, figure: r.figure, line: r.line, href, failed: false };
  } catch (error) {
    console.error('[hub] count read failed', key, error);
    return { key, label, figure: COULD_NOT_READ, line: null, href, failed: true };
  }
}

async function readCounts(db: PrismaClient, now: Date, timezone: string): Promise<HubCount[]> {
  return Promise.all([
    countCard('ready_to_invoice', 'Ready to invoice', '/billing', () => readReadyToInvoice(db, now, timezone)),
    countCard('owed', 'Owed to us', '/billing', () => readOwedToUs(db, now, timezone)),
    countCard('sales', 'Sales', '/hub/list/deal', () => readSales(db, now, timezone)),
    countCard('projects', 'Active projects', '/hub/list/projects', async () => {
      const n = await db.project.count({ where: { is_deleted: false, status: { in: [...ACTIVE_PROJECT] } } });
      return { value: n, figure: String(n), line: 'ready and in progress', fresh: 'Live', detail: [] };
    }),
    countCard('agents', 'Agents', null, async () => (await readAgents(db, now, timezone)).reading),
  ]);
}

function freshOut(f: FreshRow): HubFresh {
  return { ref: f.ref, kind: f.kind, title: f.title, container_key: f.container_key, url: f.url, when: f.when };
}

export async function loadHub(db: PrismaClient, ownerId: string, now: Date): Promise<HubScreen> {
  // Step 3 (9.1.1): an open outage task for a site with an open incident is linked to it, once, before the cards are built.
  try {
    await linkOutageTasks(db, now);
  } catch (error) {
    console.error('[hub] could not link outage tasks', error);
  }
  const h = await readHub(db, ownerId, now);
  const counts = await readCounts(db, now, h.timezone);
  const visible = h.containers.filter((c) => c.order !== null || c.kind === 'emails' || c.kind === 'money' || c.group === 'now' || c.group === 'today');
  const putOff = Object.values(h.states).filter((s) => !s.wrong_at && s.return_at && new Date(s.return_at).getTime() > now.getTime()).length;
  return {
    run: h.run ? { id: h.run.id, date: h.run.date, built_at: h.run.built_at, ruleset: h.run.ruleset } : null,
    read_at: now.toISOString(),
    timezone: h.timezone,
    counts,
    containers: visible,
    counted: countCells(h.containers),
    rest: {
      waiting_on_others: h.run?.counts.waiting_on_others ?? 0,
      moving_without_you: h.run?.counts.moving_without_you ?? 0,
      held_for_admin_day: h.run?.counts.held_for_admin_day ?? 0,
      put_off: putOff,
    },
    fresh: h.fresh.slice(0, FRESH_CAP).map(freshOut),
    fresh_more: Math.max(0, h.fresh.length - FRESH_CAP),
    next_day_label: returnDayLabel(returnDay(now, 1, h.timezone).toISOString(), h.timezone),
  };
}

// ------------------------------------------------------------------------------------------------ items for inner screens

function toItem(h: HubRead, ref: string, names: { clients: Record<string, HubClientFacts>; projects: Record<string, { name: string }> }): HubItem | null {
  const it = h.input.items[ref];
  if (!it) return null;
  const state = h.states[ref];
  const isNew = h.fresh.some((f) => f.ref === ref);
  const client = it.client_id ? names.clients[it.client_id]?.name ?? null : null;
  const project = it.project_id ? names.projects[it.project_id]?.name ?? null : null;
  const base: HubItem = {
    ref, type: it.type === 'site' ? 'note' : it.type === 'email' ? 'email' : it.type === 'question' ? 'question' : it.type === 'note' ? 'note' : 'task',
    title: it.title, detail: null, minutes: it.minutes, client, project, from: null, received: null, options: [], answer_route: null, answer_version: null,
    thread_url: null, citadel_url: null, task_id: null, bumps: state?.bumps ?? 0, date: it.date, draft_ready: false, is_new: isNew,
  };
  if (it.type === 'task') {
    const id = ref.slice(5);
    const x = h.extras.task.get(ref);
    return { ...base, detail: itemSummary(x?.description), citadel_url: `/tasks/${id}`, task_id: id };
  }
  if (it.type === 'question') {
    const x = h.extras.question.get(ref);
    const qid = ref.slice('question:'.length);
    const route = x?.task_id ? `/api/tasks/${x.task_id}/questions/${qid}/answer` : x?.project_id ? `/api/projects/${x.project_id}/questions/${qid}/answer` : null;
    return {
      ...base,
      options: x?.options ?? [],
      answer_route: route,
      // Both answer routes require the version he read (task 2fa90cb1: card questions sent none, so every tap was refused unseen).
      answer_version: x ? x.updated_at.toISOString() : null,
      citadel_url: x?.task_id ? `/tasks/${x.task_id}` : x?.project_id ? `/projects/${x.project_id}` : null,
    };
  }
  if (it.type === 'email') {
    const x = h.extras.email.get(ref);
    return { ...base, detail: x?.gist ?? null, from: x?.from ?? null, received: x ? shortDate(x.received.toISOString(), h.timezone) : null, thread_url: x?.deep_link ?? null, draft_ready: !!x?.draft };
  }
  return base;
}

// ------------------------------------------------------------------------------------------------ GET /api/hub/containers/:key

async function myWork(db: PrismaClient, ownerId: string, projectId: string): Promise<{ tasks: string[]; questions: string[]; emails: string[] }> {
  const [tasks, questions, asks, links] = await Promise.all([
    db.task.findMany({
      where: { project_id: projectId, assignee_id: ownerId, is_deleted: false, status: { in: ['not_started', 'in_progress'] }, ...noOpenBlockerWhere, NOT: { blocked_by_questions: { some: { state: 'open' } } } },
      select: { id: true },
      orderBy: { created_at: 'asc' },
    }),
    db.taskQuestion.findMany({
      where: { state: 'open', asked_of_contact_id: null, OR: [{ project_id: projectId }, { task: { project_id: projectId, is_deleted: false, status: { not: 'triage' } } }] },
      select: { id: true },
      orderBy: { created_at: 'asc' },
    }),
    db.emailAsk.findMany({ where: { state: 'open', thread_id: { not: null }, OR: [{ project_id: projectId }, { task: { project_id: projectId } }] }, select: { account: true, thread_id: true } }),
    db.task.findMany({ where: { project_id: projectId, is_deleted: false }, select: { id: true } }).then((cards) =>
      db.workLink.findMany({ where: { kind: 'email', state: 'active', OR: [{ project_id: projectId }, { task_id: { in: cards.map((c) => c.id) } }] }, select: { ref: true } }),
    ),
  ]);
  const linked = links.length ? await db.emailAsk.findMany({ where: { state: 'open', thread_id: { not: null }, conversation_key: { in: links.map((l) => l.ref) } }, select: { account: true, thread_id: true } }) : [];
  const emails = [...new Set([...asks, ...linked].map((a) => `thread:${a.account}:${a.thread_id}`))];
  return { tasks: tasks.map((t) => `task:${t.id}`), questions: questions.map((q) => `question:${q.id}`), emails };
}

function sectionsByType(refs: string[], items: Record<string, HubLiveItem>): HubSection[] {
  return [{ key: 'all', title: null, item_refs: refs.filter((r) => items[r]) }];
}

export async function loadContainer(db: PrismaClient, ownerId: string, key: string, now: Date): Promise<HubContainerScreen> {
  const projectId = key.startsWith('c:project:') ? key.slice('c:project:'.length) : null;
  const work = projectId ? await myWork(db, ownerId, projectId) : null;
  const incidentKeyId = key.startsWith('c:incident:') && !key.startsWith('c:incident:site:') ? key.slice('c:incident:'.length) : null;
  const incidentTasks = incidentKeyId ? (await db.task.findMany({ where: { incident_id: incidentKeyId, is_deleted: false }, select: { id: true } })).map((t) => `task:${t.id}`) : [];
  const dealId = key.startsWith('c:deal:') && !key.startsWith('c:deal:unit:') ? key.slice('c:deal:'.length) : null;
  const dealTasks = dealId ? (await db.task.findMany({ where: { accord_id: dealId, is_deleted: false, status: { notIn: ['done', 'abandoned', 'triage'] } }, select: { id: true }, orderBy: { created_at: 'asc' } })).map((t) => `task:${t.id}`) : [];
  const h = await readHub(db, ownerId, now, { refs: work ? [...work.tasks, ...work.questions, ...work.emails] : [...incidentTasks, ...dealTasks], projectIds: projectId ? [projectId] : [] });
  let container = h.containers.find((c) => c.key === key) ?? null;

  if (projectId) {
    const p = h.projects[projectId];
    if (!p) throw new ApiError('Not found', 404, 'not_found');
    const vis = (r: string) => !!h.input.items[r]?.open && !isHidden(h.states[r], now);
    const ready = work!.tasks.filter(vis);
    const questions = work!.questions.filter(vis);
    const emails = work!.emails.filter(vis);
    const inRun = container?.item_refs ?? [];
    const order = (list: string[]) => [...list.filter((r) => inRun.includes(r)).sort((a, b) => inRun.indexOf(a) - inRun.indexOf(b)), ...list.filter((r) => !inRun.includes(r))];
    const client = p.client_id ? h.input.clients[p.client_id] ?? null : null;
    const all = [...order(ready), ...order(questions), ...order(emails)];
    if (!container) {
      container = {
        key, kind: 'project', title: p.name, client: client ? { id: client.id, name: client.name } : null, internal: p.internal,
        mark: p.internal ? { logo_url: null, logo_dark_url: null, monogram: null, icon: 'project' } : { logo_url: client?.logo_url ?? null, logo_dark_url: client?.logo_dark_url ?? null, monogram: client?.logo_url ? null : monogram(client?.name), icon: 'project' },
        order: null, group: null, status: STATUS.plain, move: null, inside: { tasks: 0, questions: 0, emails: 0 }, done: p.done, quiet_since: null, date: p.date,
        person_waiting: null, new_count: 0, item_refs: [], citadel_url: `/projects/${projectId}`, unit_keys: [],
      };
    }
    container = {
      ...container,
      inside: { tasks: ready.length, questions: questions.length, emails: emails.length },
      item_refs: all,
      new_count: all.filter((r) => h.fresh.some((f) => f.ref === r)).length,
      citadel_url: `/projects/${projectId}`,
    };
    const names = { clients: h.input.clients, projects: h.projects };
    return {
      container,
      items: all.map((r) => toItem(h, r, names)).filter((i): i is HubItem => !!i),
      sections: [
        { key: 'ready', title: SECTION.ready, item_refs: order(ready) },
        { key: 'questions', title: SECTION.questions, item_refs: order(questions) },
        { key: 'emails', title: SECTION.emails, item_refs: order(emails) },
      ],
      read_at: now.toISOString(),
      timezone: h.timezone,
    };
  }

  if (incidentKeyId) return loadIncidentScreen(db, h, key, incidentKeyId, container, now);
  if (dealId) return loadDealScreen(db, h, key, dealId, dealTasks, container, now);
  if (key === 'c:money') return loadMoneyScreen(h, container, now);
  if (!container) throw new ApiError('Not found', 404, 'not_found');
  const names = { clients: h.input.clients, projects: h.projects };
  const items = container.item_refs.map((r) => toItem(h, r, names)).filter((i): i is HubItem => !!i);
  let sections: HubSection[];
  if (container.kind === 'admin') {
    const groups = new Map<string, HubSection>();
    for (const r of container.item_refs) {
      const it = h.input.items[r];
      if (!it) continue;
      const head = HUB_ADMIN_HEADS.find((x) => x.test({ type: it.type, tags: it.tags, email_intent: it.email_intent, triage: it.triage, title: it.title }))!;
      const g = groups.get(head.key) ?? { key: head.key, title: head.title, item_refs: [] };
      g.item_refs.push(r);
      groups.set(head.key, g);
    }
    sections = HUB_ADMIN_HEADS.map((x) => groups.get(x.key)).filter((g): g is HubSection => !!g);
  } else if (container.kind === 'emails') {
    const groups = new Map<string, HubSection>();
    for (const r of container.item_refs) {
      const it = h.input.items[r];
      if (!it) continue;
      const c = it.client_id ? h.input.clients[it.client_id]?.name ?? null : null;
      const p = it.project_id ? h.projects[it.project_id]?.name ?? SECTION.noProject : SECTION.noProject;
      const title = c ? `${c}, ${p}` : p;
      const g = groups.get(title) ?? { key: `g${groups.size}`, title, item_refs: [] };
      g.item_refs.push(r);
      groups.set(title, g);
    }
    sections = [...groups.values()];
  } else {
    sections = sectionsByType(container.item_refs, h.input.items);
  }
  let incident: HubIncident | undefined;
  if (container.kind === 'incident' && key.startsWith('c:incident:site:')) {
    const siteId = key.slice('c:incident:site:'.length);
    const inc = await db.homeSiteIncident.findFirst({ where: { user_id: ownerId, site_id: siteId, closed_at: null }, orderBy: { started_at: 'desc' } });
    if (inc) incident = { site_id: siteId, domain: inc.domain, since: inc.started_at.toISOString(), last_checked_at: inc.last_checked_at?.toISOString() ?? null, last_check_up: inc.last_check_up, summary: inc.check_summary };
  }
  return { container, items, sections, ...(incident ? { incident } : {}), read_at: now.toISOString(), timezone: h.timezone };
}

/**
 * An incident's inner screen (9.1.3): the card (or, once it is closed or put off, one built from the record), the timeline in
 * `at` order with client emails both ways and the drafted note, and its tasks as rows. A closed incident keeps its whole record.
 */
async function loadIncidentScreen(db: PrismaClient, h: HubRead, key: string, incidentId: string, found: HubContainer | null, now: Date): Promise<HubContainerScreen> {
  let rec: Awaited<ReturnType<typeof getIncident>>;
  try {
    rec = await getIncident(db, incidentId);
  } catch {
    throw new ApiError('Not found', 404, 'not_found');
  }
  const inc = rec.incident;
  const taskRefs = rec.tasks.filter((t) => !['done', 'abandoned'].includes(t.status)).map((t) => `task:${t.id}`);
  const client = inc.client_id ? h.input.clients[inc.client_id] ?? (await readClients(db, [inc.client_id]))[inc.client_id] ?? null : null;
  const container: HubContainer = found ?? {
    key, kind: 'incident', title: inc.title, client: client ? { id: client.id, name: client.name } : null, internal: false,
    mark: { logo_url: client?.logo_url ?? null, logo_dark_url: client?.logo_dark_url ?? null, monogram: client?.logo_url ? null : monogram(client?.name), icon: 'incident' },
    order: null, group: inc.state === 'open' ? 'now' : null, status: inc.state === 'open' ? STATUS.down : STATUS_CLOSED, move: null,
    inside: { tasks: 0, questions: 0, emails: 0 }, done: null, quiet_since: null, date: null, person_waiting: null, new_count: 0,
    item_refs: [], citadel_url: null, unit_keys: [],
  };
  const refs = [...container.item_refs, ...taskRefs.filter((r) => !container.item_refs.includes(r))].filter((r) => !!h.input.items[r] && (inc.state === 'closed' || h.input.items[r].open));
  const names = { clients: h.input.clients, projects: h.projects };
  const items = refs.map((r) => toItem(h, r, names)).filter((i): i is HubItem => !!i);
  const incident: HubIncident = {
    id: inc.id,
    site_id: inc.site_id,
    domain: inc.domain,
    since: inc.started_at,
    last_checked_at: inc.last_checked_at,
    last_check_up: inc.last_check_up,
    summary: inc.summary,
    state: inc.state,
    closed_at: inc.closed_at,
    client_name: inc.client_name,
    timeline: rec.events.map((e) => ({ id: e.id, at: e.at, kind: e.kind, text: e.text, by: e.by, url: e.url, draft: e.kind === 'draft_note' })),
  };
  return {
    container: { ...container, item_refs: refs, inside: { ...container.inside, tasks: items.filter((i) => i.type === 'task').length } },
    items,
    sections: sectionsByType(refs, h.input.items),
    incident,
    read_at: now.toISOString(),
    timezone: h.timezone,
  };
}

/**
 * A deal's inner screen (6.3, 9.2): the card (or, when it is put off or not in today's run, one built from the deal), the
 * stepper and facts, the three price options, the follow-ups, and the items inside: its card's items, then its open tasks.
 */
async function loadDealScreen(db: PrismaClient, h: HubRead, key: string, dealId: string, dealTasks: string[], found: HubContainer | null, now: Date): Promise<HubContainerScreen> {
  const deal = await loadDeal(db, dealId, found?.move?.text ?? null, now, h.timezone);
  if (!deal) throw new ApiError('Not found', 404, 'not_found');
  const a = await db.accord.findUnique({ where: { id: dealId }, select: { client_id: true } });
  const client = a?.client_id ? h.input.clients[a.client_id] ?? (await readClients(db, [a.client_id]))[a.client_id] ?? null : null;
  const { deal: _card, ...rest } = found ?? ({} as Partial<HubContainer>);
  void _card;
  const base: HubContainer = found
    ? (rest as HubContainer)
    : {
        key, kind: 'deal', title: deal.name, client: client ? { id: client.id, name: client.name } : null, internal: false,
        mark: { logo_url: client?.logo_url ?? null, logo_dark_url: client?.logo_dark_url ?? null, monogram: client?.logo_url ? null : monogram(client?.name), icon: 'deal' },
        order: null, group: null, status: STATUS.plain, move: null, inside: { tasks: 0, questions: 0, emails: 0 }, done: null, quiet_since: null, date: null,
        person_waiting: null, new_count: 0, item_refs: [], citadel_url: `/deals/${dealId}`, unit_keys: [],
      };
  const vis = (r: string) => !!h.input.items[r]?.open && !isHidden(h.states[r], now);
  const refs = [...base.item_refs, ...dealTasks.filter((r) => !base.item_refs.includes(r))].filter(vis);
  const names = { clients: h.input.clients, projects: h.projects };
  const items = refs.map((r) => toItem(h, r, names)).filter((i): i is HubItem => !!i);
  const { steps: _steps, name: _name, status: _status, client: _client, price_low: _pl, price_high: _ph, price: _p, options: _o, followups: _f, full_url: _u, ...card } = deal;
  void _steps; void _name; void _status; void _client; void _pl; void _ph; void _p; void _o; void _f; void _u;
  return {
    container: {
      ...base,
      title: deal.name,
      deal: card,
      citadel_url: `/deals/${dealId}`,
      item_refs: refs,
      inside: { tasks: items.filter((i) => i.type === 'task').length, questions: items.filter((i) => i.type === 'question').length, emails: items.filter((i) => i.type === 'email').length },
    },
    items,
    sections: sectionsByType(refs, h.input.items),
    deal,
    read_at: now.toISOString(),
    timezone: h.timezone,
  };
}

/**
 * The Money owed screen (9.3.3): every item with who, how much, how long, its drafted reminder and, at day 30, the take-offline
 * tap; then the run's money tasks that are not already a row. With nothing owed it says so rather than 404.
 */
function loadMoneyScreen(h: HubRead, found: HubContainer | null, now: Date): HubContainerScreen {
  const money = moneyScreen(h.money);
  const base: HubContainer = found ?? {
    key: 'c:money', kind: 'money', title: MONEY_TITLE, client: null, internal: false,
    mark: { logo_url: null, logo_dark_url: null, monogram: null, icon: 'money' },
    order: null, group: null, status: STATUS.go, move: null, inside: { tasks: 0, questions: 0, emails: 0 }, done: null, quiet_since: null, date: null,
    person_waiting: null, new_count: 0, item_refs: [], citadel_url: null, unit_keys: [], money: moneyCard(h.money),
  };
  const rowTasks = new Set(money.items.flatMap((i) => [i.task_id, i.day30?.task_id]).filter((v): v is string => !!v).map((id) => `task:${id}`));
  const vis = (r: string) => !!h.input.items[r]?.open && !isHidden(h.states[r], now) && !rowTasks.has(r);
  const refs = base.item_refs.filter(vis);
  const names = { clients: h.input.clients, projects: h.projects };
  const items = refs.map((r) => toItem(h, r, names)).filter((i): i is HubItem => !!i);
  return {
    container: { ...base, item_refs: refs, inside: { tasks: items.filter((i) => i.type === 'task').length, questions: items.filter((i) => i.type === 'question').length, emails: items.filter((i) => i.type === 'email').length } },
    items,
    sections: sectionsByType(refs, h.input.items),
    money,
    read_at: now.toISOString(),
    timezone: h.timezone,
  };
}

// ------------------------------------------------------------------------------------------------ GET /api/hub/list/:kind

export const LIST_KEYS: readonly HubListKey[] = ['deal', 'clientproject', 'client', 'own', 'emails', 'admin', 'money', 'incident', 'projects', 'new'];

export async function loadList(db: PrismaClient, ownerId: string, key: HubListKey, now: Date): Promise<HubList> {
  const h = await readHub(db, ownerId, now);
  const base = { key, title: LIST_TITLE[key], read_at: now.toISOString(), timezone: h.timezone };
  if (key === 'new') return { ...base, containers: [], fresh: h.fresh.map(freshOut) };
  if (key === 'projects') {
    const rows = await db.project.findMany({
      where: { is_deleted: false, status: { in: [...ACTIVE_PROJECT] } },
      select: { id: true },
      orderBy: { name: 'asc' },
    });
    const facts = await readProjects(db, rows.map((r) => r.id));
    const clients = await readClients(db, [...new Set(Object.values(facts).map((p) => p.client_id).filter((v): v is string => !!v))]);
    const projects: HubProjectRow[] = rows.map((r) => {
      const p = facts[r.id];
      const c = h.containers.find((x) => x.key === `c:project:${r.id}`);
      const client = p.client_id ? clients[p.client_id] ?? null : null;
      const quietDays = p.last_movement ? Math.floor((now.getTime() - p.last_movement.getTime()) / DAY_MS) : null;
      return {
        id: r.id,
        name: p.name,
        client: client ? { id: client.id, name: client.name } : null,
        internal: p.internal,
        mark: p.internal ? { logo_url: null, logo_dark_url: null, monogram: null, icon: 'project' } : { logo_url: client?.logo_url ?? null, logo_dark_url: client?.logo_dark_url ?? null, monogram: client?.logo_url ? null : monogram(client?.name), icon: 'project' },
        stage: p.status === 'ready' ? 'Ready' : 'In progress',
        status: c?.status ?? STATUS.plain,
        done: p.done,
        quiet_since: c?.quiet_since ?? (quietDays !== null && quietDays > QUIET_DAYS && p.last_movement ? shortDate(p.last_movement.toISOString(), h.timezone) : null),
        url: `/projects/${r.id}`,
        hub_url: `/hub/project/${r.id}`,
      };
    });
    return { ...base, containers: [], projects };
  }
  const containers = h.containers.filter((c) => listKeyOf(c) === key);
  if (key === 'deal') {
    const shown = new Set(containers.flatMap((c) => c.item_refs).filter((r) => r.startsWith('task:')).map((r) => r.slice(5)));
    const shownDeals = new Set(containers.filter((c) => c.deal).map((c) => c.deal!.id));
    const accords = await db.accord.findMany({
      where: OPEN_DEAL_WHERE,
      select: { id: true, name: true, status: true, deal_step: true, client: { select: { name: true } }, tasks: { select: { id: true } } },
      orderBy: { entered_current_status_at: 'asc' },
    });
    const others = accords
      .filter((a) => !shownDeals.has(a.id) && !a.tasks.some((t) => shown.has(t.id)))
      .map((a) => {
        const step = dealStep(a);
        return { id: a.id, name: a.name, client: a.client?.name ?? null, stage: step ? stageLabel(step) : a.status, url: `/deals/${a.id}`, hub_url: `/hub/open/${encodeURIComponent(`c:deal:${a.id}`)}` };
      });
    return { ...base, title: LIST_TITLE.deal, containers, others };
  }
  return { ...base, containers };
}

export const NOT_WAITING_TITLE = NOT_WAITING_ON_YOU;

// ------------------------------------------------------------------------------------------------ the return cap for a card
/**
 * The real date each container key shows (7.1, 7.5): the same earliest date the card carries, so a whole-card Not now never
 * hides it past that date. Item keys are left out; `not-now.ts` reads their own card date.
 */
export async function containerRealDates(db: PrismaClient, ownerId: string, keys: string[], now: Date): Promise<Record<string, Date | null>> {
  const wanted = [...new Set(keys)].filter((k) => k.startsWith('c:'));
  const out: Record<string, Date | null> = {};
  if (!wanted.length) return out;
  const h = await readHub(db, ownerId, now, { showKeys: wanted });
  for (const key of wanted) {
    const shown = h.containers.find((c) => c.key === key);
    if (shown) {
      out[key] = shown.date ? new Date(shown.date.at) : null;
      continue;
    }
    if (key.startsWith('c:project:')) {
      try {
        const screen = await loadContainer(db, ownerId, key, now);
        out[key] = screen.container.date ? new Date(screen.container.date.at) : null;
      } catch {
        out[key] = null;
      }
    } else {
      out[key] = null;
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ GET /api/hub/deals

/** The machine's feed (9.2.3, 9.2.6): every open deal, marked `on_hub` when it has a card on today's screen. */
export async function loadDealFeed(db: PrismaClient, ownerId: string, now: Date) {
  const h = await readHub(db, ownerId, now);
  const shown = new Set(h.containers.filter((c) => c.deal).map((c) => c.deal!.id));
  return { deals: await dealFeed(db, shown, now, h.timezone), read_at: now.toISOString() };
}

// ------------------------------------------------------------------------------------------------ Today's pins (task 181b9b49)

/** The card a pin shows as: a card key as itself, an item as the card that holds it, or its own item card. */
function pinCardKey(h: HubRead, key: string): string {
  const ref = key.startsWith('c:item:') ? key.slice('c:item:'.length) : null;
  if (key.startsWith('c:') && (!ref || h.containers.some((c) => c.key === key))) return key;
  const item = ref ?? key;
  return h.containers.find((c) => c.kind !== 'emails' && c.item_refs.includes(item))?.key ?? `c:item:${item}`;
}

/** GET /api/hub/today: the cards Mike put on Today for today, each with the card it shows as and whether it shows. */
export async function loadPins(db: PrismaClient, ownerId: string, now: Date) {
  const h = await readHub(db, ownerId, now);
  const day = new Date(`${getZonedDateString(now, h.timezone)}T00:00:00.000Z`);
  const rows = await db.hubPin.findMany({ where: { user_id: ownerId, day, removed_at: null }, orderBy: { created_at: 'asc' } });
  return {
    pins: rows.map((p) => {
      const card = pinCardKey(h, p.key);
      const shown = h.containers.find((c) => c.key === card);
      return { key: p.key, place: p.place, card_key: card, shown: !!shown?.pinned, group: shown?.group ?? null, today_place: shown?.today_place ?? null, words: p.words, by: p.lane ?? p.actor, at: p.created_at.toISOString() };
    }),
    read_at: now.toISOString(),
  };
}

/** The keys of today's pins that show as the card `key` (so "take that card off Today" finds an item's pin by its card). */
export async function pinKeysShowingAs(db: PrismaClient, ownerId: string, key: string, now: Date): Promise<string[]> {
  const out = await loadPins(db, ownerId, now);
  return out.pins.filter((p) => p.card_key === key || p.key === key).map((p) => p.key);
}
