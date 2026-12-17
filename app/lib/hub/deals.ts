/**
 * Deals on the hub (dashboard version C step 4, task baedf855; spec ~/Documents/projects/dashboard-version-c/work/architecture.md
 * 3.3 and 9.2). A deal is an `Accord`: its stage among eight, its words, a price range, three price options Mike can pick from,
 * and follow-ups on a waiting deal that are scheduled and drafted for him, never sent. Prices are proposals on the deal for
 * Mike; nothing here quotes a client.
 */
import { createHash } from 'crypto';
import { Prisma, type AccordStatus, type PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import type { PriorityRunDto } from '@/lib/priority/run';
import type { RankedUnit } from '@/lib/priority/types';
import { addBusinessDays } from '@/lib/waits/business-days';
import { prismaSweepStore } from '@/lib/waits/prisma-store';
import { resolveWait } from '@/lib/waits/sweeper';
import { buildWaitData } from '@/lib/waits/templates';
import { DEAL_STEPS, DEAL_UI, money, moneyRange, shortDate } from './copy';
import { CLOSED_DEAL_STATUSES, DEAL_FOLLOWUP_BUSINESS_DAYS, DEAL_FOLLOWUP_MAX_AGE_BUSINESS_DAYS } from './rules';
import type { DealOptionKind, HubContainer, HubDeal, HubDealCard, HubDealFeedRow, HubDealFollowup, HubDealOption } from './types';

const DAY_MS = 86_400_000;
type Db = PrismaClient | Prisma.TransactionClient;

/** The template the follow-up clocks run on (9.2.6). */
export const DEAL_FOLLOWUP_TEMPLATE = 'deal.followup_draft';
const OPEN_WAIT_STATES = ['waiting', 'needs_human', 'paused', 'blocked_by_switch'] as const;
export const DEAL_OPTION_KINDS: readonly DealOptionKind[] = ['lean', 'recommended', 'full'];

/** Open deals: not deleted, not lost, signed or active (9.2.2). */
export const OPEN_DEAL_WHERE: Prisma.AccordWhereInput = { is_deleted: false, status: { notIn: CLOSED_DEAL_STATUSES as AccordStatus[] } };

// ------------------------------------------------------------------------------------------------ stages (9.2.1)

const STATUS_STEP: Record<string, number | null> = { lead: 2, meeting: 3, proposal: 5, contract: 7, signed: 8, active: 8, lost: null };

/** The deal's step, 1 to 8: `deal_step`, else read from its status. Null for a lost deal. */
export function dealStep(a: { deal_step: number | null; status: string }): number | null {
  if (a.deal_step && a.deal_step >= 1 && a.deal_step <= DEAL_STEPS.length) return a.deal_step;
  return STATUS_STEP[a.status] ?? null;
}

export function stageLabel(step: number): string {
  return DEAL_STEPS[step - 1] ?? DEAL_STEPS[0];
}

/** Whole days in the current stage: from `deal_step_at` when the step was set, else from the status change. */
export function daysInStage(a: { deal_step: number | null; deal_step_at: Date | null; entered_current_status_at: Date }, now: Date): number {
  const since = a.deal_step && a.deal_step_at ? a.deal_step_at : a.entered_current_status_at;
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY_MS));
}

// The pure matching rules (which units are deals, 9.2.2) live in deal-match.ts so the container builder stays pure.
export { threadAccount, isDealMailbox, isPublicationUnit, resolveDealForUnit, isDealUnit, type HubDealRef } from './deal-match';
import { threadAccount, isDealMailbox, resolveDealForUnit, isDealUnit, type HubDealRef } from './deal-match';

// ------------------------------------------------------------------------------------------------ making deals from the run

export interface DealSyncResult {
  made: string[];
  linked: string[];
  tasks_linked: number;
  states_moved: number;
}

/**
 * `syncDealsFromRun` (9.2.2): for each sales unit of the morning run, resolve its open deal or make one, link its tasks, and
 * move Mike's put-off state from the step 1 key to the deal's. One advisory lock for the whole sync, so two runs on the same
 * unanswered lead make one deal.
 */
export async function syncDealsFromRun(db: PrismaClient, run: Pick<PriorityRunDto, 'units'>, now: Date): Promise<DealSyncResult> {
  const units = run.units.filter(isDealUnit);
  const out: DealSyncResult = { made: [], linked: [], tasks_linked: 0, states_moved: 0 };
  if (units.length === 0) return out;
  await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hub:deals:sync'))`;
      const taskIds = [...new Set(units.flatMap((u) => u.line.members).filter((m) => m.startsWith('task:')).map((m) => m.slice(5)))];
      const tasks = taskIds.length ? await tx.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, accord_id: true } }) : [];
      const taskAccord = new Map(tasks.map((t) => [`task:${t.id}`, t.accord_id]));
      const threads = [...new Set(units.flatMap((u) => u.line.members).filter((m) => m.startsWith('thread:')))];
      const accordIds = [...new Set(tasks.map((t) => t.accord_id).filter((v): v is string => !!v))];
      const found = await tx.accord.findMany({
        where: {
          ...OPEN_DEAL_WHERE,
          OR: [
            ...(accordIds.length ? [{ id: { in: accordIds } }] : []),
            ...(threads.length ? [{ source_thread_key: { in: threads } }] : []),
            { source_unit_key: { in: units.map((u) => u.line.unit_key) } },
          ],
        },
        select: { id: true, name: true, client_id: true, source_unit_key: true, source_thread_key: true },
      });
      const deals: HubDealRef[] = [...found];
      for (const unit of units) {
        const line = unit.line;
        const firstThread = line.members.find((m) => m.startsWith('thread:') && isDealMailbox(threadAccount(m))) ?? null;
        let deal = resolveDealForUnit(unit, (r) => taskAccord.get(r) ?? null, deals);
        if (deal) {
          out.linked.push(deal.id);
          // Fill a missing source key so a later run resolves the same deal without its task.
          const fill: Prisma.AccordUpdateInput = {};
          if (!deal.source_unit_key) fill.source_unit_key = line.unit_key.slice(0, 300);
          if (!deal.source_thread_key && firstThread) fill.source_thread_key = firstThread.slice(0, 300);
          if (Object.keys(fill).length) {
            await tx.accord.update({ where: { id: deal.id }, data: fill });
            deal.source_unit_key = deal.source_unit_key ?? line.unit_key;
            deal.source_thread_key = deal.source_thread_key ?? firstThread;
          }
        } else {
          const made = await tx.accord.create({
            data: {
              name: (line.title || 'A new lead').slice(0, 255),
              status: 'lead',
              deal_step: 2,
              deal_step_at: now,
              owner_id: MIKE_USER_ID,
              client_id: line.client_id,
              source_unit_key: line.unit_key.slice(0, 300),
              source_thread_key: firstThread ? firstThread.slice(0, 300) : null,
              entered_current_status_at: now,
            },
            select: { id: true, name: true, client_id: true, source_unit_key: true, source_thread_key: true },
          });
          deal = made;
          deals.push(made);
          out.made.push(made.id);
        }
        const unlinked = line.members.filter((m) => m.startsWith('task:') && !taskAccord.get(m)).map((m) => m.slice(5));
        if (unlinked.length) {
          const r = await tx.task.updateMany({ where: { id: { in: unlinked }, accord_id: null }, data: { accord_id: deal.id } });
          out.tasks_linked += r.count;
          for (const id of unlinked) taskAccord.set(`task:${id}`, deal.id);
        }
        out.states_moved += await moveState(tx, `c:deal:unit:${line.unit_key}`, `c:deal:${deal.id}`);
      }
    },
    { timeout: 30_000 },
  );
  return out;
}

/** Move Mike's hub state from the step 1 key to the deal's key (4.2). A state already on the new key wins. */
async function moveState(tx: Prisma.TransactionClient, from: string, to: string): Promise<number> {
  if (from === to) return 0;
  const has = await tx.hubItemState.findUnique({ where: { user_id_key: { user_id: MIKE_USER_ID, key: to } }, select: { id: true } });
  if (has) return 0;
  const r = await tx.hubItemState.updateMany({ where: { user_id: MIKE_USER_ID, key: from }, data: { key: to } });
  return r.count;
}

/** The open deals a set of units and their tasks point at, for the container builder. */
export async function readDealRefs(db: Db, units: RankedUnit[], taskAccordIds: string[]): Promise<HubDealRef[]> {
  const threads = [...new Set(units.flatMap((u) => u.line.members).filter((m) => m.startsWith('thread:')))];
  const unitKeys = units.map((u) => u.line.unit_key);
  if (!taskAccordIds.length && !threads.length && !unitKeys.length) return [];
  return db.accord.findMany({
    where: {
      ...OPEN_DEAL_WHERE,
      OR: [
        ...(taskAccordIds.length ? [{ id: { in: taskAccordIds } }] : []),
        ...(threads.length ? [{ source_thread_key: { in: threads } }] : []),
        ...(unitKeys.length ? [{ source_unit_key: { in: unitKeys } }] : []),
      ],
    },
    select: { id: true, name: true, client_id: true, source_unit_key: true, source_thread_key: true },
  });
}

// ------------------------------------------------------------------------------------------------ reading a deal

const DEAL_SELECT = {
  id: true,
  name: true,
  status: true,
  client_id: true,
  client: { select: { id: true, name: true } },
  deal_step: true,
  deal_step_at: true,
  entered_current_status_at: true,
  work_type: true,
  ask_summary: true,
  price_low: true,
  price_high: true,
  total_value: true,
  source_unit_key: true,
  source_thread_key: true,
  is_deleted: true,
} satisfies Prisma.AccordSelect;

type DealRow = Prisma.AccordGetPayload<{ select: typeof DEAL_SELECT }>;

const num = (d: Prisma.Decimal | null | undefined): number | null => (d === null || d === undefined ? null : Number(d));

/** Next step and whose (9.2.5): never stored. The run's move on the deal's card, else its open wait, else its earliest open task. */
async function nextSteps(db: Db, ids: string[], moves: Map<string, string>): Promise<Map<string, { text: string; whose: string }>> {
  const out = new Map<string, { text: string; whose: string }>();
  for (const [id, text] of moves) out.set(id, { text, whose: DEAL_UI.whoseMike });
  const rest = ids.filter((id) => !out.has(id));
  if (!rest.length) return out;
  const [waits, tasks] = await Promise.all([
    db.wait.findMany({
      where: { accord_id: { in: rest }, state: { in: [...OPEN_WAIT_STATES] } },
      orderBy: { due_at: 'asc' },
      select: { accord_id: true, title: true, owner_contact_id: true, owner_user_id: true, owner_user: { select: { name: true } }, owner_contact: { select: { name: true } }, action_payload: true },
    }),
    db.task.findMany({
      where: { accord_id: { in: rest }, is_deleted: false, status: { notIn: ['done', 'abandoned', 'triage'] } },
      orderBy: { created_at: 'asc' },
      select: { accord_id: true, title: true, assignee_id: true, assignee: { select: { name: true } } },
    }),
  ]);
  for (const id of rest) {
    const w = waits.find((x) => x.accord_id === id);
    if (w) {
      const role = w.action_payload && typeof w.action_payload === 'object' ? (w.action_payload as Record<string, unknown>).owner_role : null;
      const whose = w.owner_contact_id ? w.owner_contact?.name ?? DEAL_UI.whoseClient
        : w.owner_user_id ? (w.owner_user_id === MIKE_USER_ID ? DEAL_UI.whoseMike : w.owner_user?.name ?? DEAL_UI.whoseMike)
        : role === 'client' ? DEAL_UI.whoseClient
        : DEAL_UI.whoseMike;
      out.set(id, { text: w.title, whose });
      continue;
    }
    const t = tasks.find((x) => x.accord_id === id);
    if (t) out.set(id, { text: t.title, whose: !t.assignee_id || t.assignee_id === MIKE_USER_ID ? DEAL_UI.whoseMike : t.assignee?.name ?? DEAL_UI.whoseMike });
  }
  return out;
}

function cardOf(a: DealRow, next: { text: string; whose: string } | null, now: Date): HubDealCard | null {
  const step = dealStep(a);
  if (!step) return null;
  const stage = stageLabel(step);
  const price = num(a.total_value);
  return {
    id: a.id,
    step,
    stage,
    stage_line: DEAL_UI.stepOf(step, DEAL_STEPS.length, stage),
    days_in_stage: daysInStage(a, now),
    work_type: a.work_type,
    ask: a.ask_summary,
    range_label: moneyRange(num(a.price_low), num(a.price_high)),
    price_label: price !== null ? money(price) : null,
    next,
  };
}

/** Put each deal record's facts on its card (step 4): `c:deal:<accord id>` cards only. Titles become the deal's name. */
export async function attachDealCards(db: Db, containers: HubContainer[], now: Date): Promise<void> {
  const cards = containers.filter((c) => c.kind === 'deal' && c.key.startsWith('c:deal:') && !c.key.startsWith('c:deal:unit:'));
  if (!cards.length) return;
  const ids = cards.map((c) => c.key.slice('c:deal:'.length));
  const rows = await db.accord.findMany({ where: { id: { in: ids } }, select: DEAL_SELECT });
  const moves = new Map<string, string>();
  for (const c of cards) if (c.move) moves.set(c.key.slice('c:deal:'.length), c.move.text);
  const next = await nextSteps(db, ids, moves);
  for (const c of cards) {
    const a = rows.find((r) => r.id === c.key.slice('c:deal:'.length));
    if (!a) continue;
    const card = cardOf(a, next.get(a.id) ?? null, now);
    if (!card) continue;
    c.deal = card;
    c.title = a.name;
    c.citadel_url = `/deals/${a.id}`;
  }
}

/** The follow-ups of some deals (9.2.6), newest clock first. `closed` ones are left out unless asked for. */
export async function readFollowups(db: Db, ids: string[], timezone: string, opts: { withClosed?: boolean } = {}): Promise<Map<string, HubDealFollowup[]>> {
  const out = new Map<string, HubDealFollowup[]>();
  if (!ids.length) return out;
  const waits = await db.wait.findMany({
    where: { accord_id: { in: ids }, template_key: DEAL_FOLLOWUP_TEMPLATE },
    orderBy: { started_at: 'desc' },
    select: { id: true, accord_id: true, state: true, resolution: true, started_at: true, due_at: true, fired_at: true, action_payload: true, email_account: true, email_thread_id: true },
  });
  const taskIds = waits.map((w) => payloadOf(w.action_payload).created_task_id).filter((v): v is string => typeof v === 'string');
  const tasks = taskIds.length ? await db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, status: true, is_deleted: true } }) : [];
  for (const w of waits) {
    const p = payloadOf(w.action_payload);
    const taskId = typeof p.created_task_id === 'string' ? p.created_task_id : null;
    const task = taskId ? tasks.find((t) => t.id === taskId) : null;
    const taskOpen = !!task && !task.is_deleted && !['done', 'abandoned'].includes(task.status);
    const draftId = typeof p.draft_id === 'string' ? p.draft_id : null;
    const draftUrl = typeof p.draft_url === 'string' ? p.draft_url : null;
    const open = (OPEN_WAIT_STATES as readonly string[]).includes(w.state);
    const state: HubDealFollowup['state'] = open ? 'scheduled' : w.resolution === 'task_created' && taskOpen ? (draftUrl ? 'drafted' : 'due') : 'closed';
    if (state === 'closed' && !opts.withClosed) continue;
    const day = shortDate(w.due_at.toISOString(), timezone);
    const list = out.get(w.accord_id!) ?? [];
    list.push({
      wait_id: w.id,
      state,
      started_at: w.started_at.toISOString(),
      due_at: w.due_at.toISOString(),
      label: state === 'drafted' ? DEAL_UI.followupDrafted(day) : state === 'due' ? DEAL_UI.followupDue(day) : DEAL_UI.followupScheduled(day),
      last_message_ref: typeof p.reference === 'string' ? p.reference : null,
      thread_key: w.email_account && w.email_thread_id ? `thread:${w.email_account}:${w.email_thread_id}` : null,
      task_id: taskId,
      draft_id: draftId,
      draft_url: draftUrl,
    });
    out.set(w.accord_id!, list);
  }
  return out;
}

function payloadOf(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function optionOut(o: { id: string; kind: string; amount: Prisma.Decimal; reason: string; basis: string; picked_at: Date | null }): HubDealOption {
  const amount = Number(o.amount);
  return { id: o.id, kind: o.kind as DealOptionKind, name: DEAL_UI.optionNames[o.kind] ?? o.kind, amount, amount_label: money(amount), reason: o.reason, basis: o.basis, picked: !!o.picked_at };
}

/** A deal's inner screen (6.3, 9.2). Null when there is no such deal or it is lost. */
export async function loadDeal(db: Db, id: string, move: string | null, now: Date, timezone: string): Promise<HubDeal | null> {
  const a = await db.accord.findUnique({ where: { id }, select: DEAL_SELECT });
  if (!a || a.is_deleted) return null;
  const [next, options, followups] = await Promise.all([
    nextSteps(db, [id], move ? new Map([[id, move]]) : new Map()),
    db.dealPriceOption.findMany({ where: { accord_id: id }, select: { id: true, kind: true, amount: true, reason: true, basis: true, picked_at: true } }),
    readFollowups(db, [id], timezone),
  ]);
  const card = cardOf(a, next.get(id) ?? null, now);
  if (!card) return null;
  return {
    ...card,
    name: a.name,
    status: a.status,
    steps: DEAL_STEPS,
    client: a.client?.name ?? null,
    price_low: num(a.price_low),
    price_high: num(a.price_high),
    price: num(a.total_value),
    options: DEAL_OPTION_KINDS.map((k) => options.find((o) => o.kind === k)).filter((o): o is (typeof options)[number] => !!o).map(optionOut),
    followups: followups.get(id) ?? [],
    full_url: `/deals/${id}`,
  };
}

// ------------------------------------------------------------------------------------------------ writes

/** The step's own change time, set whenever `deal_step` is written to a new value (9.2.1). */
export async function dealStepPatch(db: Db, id: string, step: number | null | undefined, now: Date): Promise<{ deal_step?: number | null; deal_step_at?: Date | null }> {
  if (step === undefined) return {};
  const cur = await db.accord.findUnique({ where: { id }, select: { deal_step: true } });
  if (!cur) throw new ApiError('Accord not found', 404);
  if (cur.deal_step === step) return { deal_step: step };
  return { deal_step: step, deal_step_at: step === null ? null : now };
}

export interface PriceOptionInput {
  kind: DealOptionKind;
  amount: number;
  reason: string;
  basis: string;
}

/**
 * PUT /api/accords/:id/price-options (9.2.3): the three options, written by Bast. Rewriting keeps Mike's pick on the kind he
 * picked when its amount is unchanged, and clears it otherwise. It writes no price anywhere else.
 */
export async function setPriceOptions(db: PrismaClient, id: string, options: PriceOptionInput[], by: 'bast' | 'mike', now: Date): Promise<HubDealOption[]> {
  const kinds = options.map((o) => o.kind).sort();
  if (options.length !== 3 || kinds.join() !== [...DEAL_OPTION_KINDS].sort().join()) throw new ApiError('Send exactly three options: lean, recommended and full.', 400, 'three_options');
  const amt = (k: DealOptionKind) => options.find((o) => o.kind === k)!.amount;
  if (!(amt('lean') <= amt('recommended') && amt('recommended') <= amt('full'))) throw new ApiError('Lean must not be above recommended, nor recommended above full.', 400, 'option_order');
  return db.$transaction(async (tx) => {
    const a = await tx.accord.findUnique({ where: { id }, select: { id: true, is_deleted: true } });
    if (!a || a.is_deleted) throw new ApiError('Accord not found', 404);
    const existing = await tx.dealPriceOption.findMany({ where: { accord_id: id } });
    for (const o of options) {
      const old = existing.find((e) => e.kind === o.kind);
      const keepPick = !!old?.picked_at && Number(old.amount) === o.amount;
      await tx.dealPriceOption.upsert({
        where: { accord_id_kind: { accord_id: id, kind: o.kind } },
        create: { accord_id: id, kind: o.kind, amount: o.amount, reason: o.reason, basis: o.basis, written_by: by, written_at: now },
        update: { amount: o.amount, reason: o.reason, basis: o.basis, written_by: by, written_at: now, ...(keepPick ? {} : { picked_at: null, picked_by_id: null }) },
      });
    }
    const rows = await tx.dealPriceOption.findMany({ where: { accord_id: id }, select: { id: true, kind: true, amount: true, reason: true, basis: true, picked_at: true } });
    return DEAL_OPTION_KINDS.map((k) => rows.find((r) => r.kind === k)!).map(optionOut);
  });
}

/**
 * POST /api/accords/:id/price-options/:optionId/pick (9.2.4): Mike's tap. Picks one option, clears the others and sets the
 * deal's price (`total_value`) to it. With `unpick` it clears the pick and the price. Nothing is sent to anyone.
 */
export async function pickOption(db: PrismaClient, id: string, optionId: string, unpick: boolean, userId: string, now: Date): Promise<{ options: HubDealOption[]; price: number | null }> {
  return db.$transaction(async (tx) => {
    const opt = await tx.dealPriceOption.findUnique({ where: { id: optionId } });
    if (!opt || opt.accord_id !== id) throw new ApiError('Not found', 404, 'not_found');
    if (unpick) {
      await tx.dealPriceOption.update({ where: { id: optionId }, data: { picked_at: null, picked_by_id: null } });
      if (opt.picked_at) await tx.accord.update({ where: { id }, data: { total_value: null } });
    } else {
      await tx.dealPriceOption.updateMany({ where: { accord_id: id, id: { not: optionId } }, data: { picked_at: null, picked_by_id: null } });
      await tx.dealPriceOption.update({ where: { id: optionId }, data: { picked_at: now, picked_by_id: userId } });
      await tx.accord.update({ where: { id }, data: { total_value: opt.amount } });
    }
    const rows = await tx.dealPriceOption.findMany({ where: { accord_id: id }, select: { id: true, kind: true, amount: true, reason: true, basis: true, picked_at: true } });
    const a = await tx.accord.findUnique({ where: { id }, select: { total_value: true } });
    return { options: DEAL_OPTION_KINDS.map((k) => rows.find((r) => r.kind === k)).filter((r): r is (typeof rows)[number] => !!r).map(optionOut), price: num(a?.total_value) };
  });
}

export interface FollowupReport {
  thread_key: string;
  last_message_at: Date;
  last_message_ref: string;
  last_from: 'us' | 'them';
}

function splitThread(key: string): { account: string; thread_id: string } {
  const account = threadAccount(key);
  if (!account) throw new ApiError('thread_key must be thread:<account>:<thread id>.', 400, 'bad_thread');
  return { account, thread_id: key.slice(`thread:${account}:`.length) };
}

/**
 * POST /api/hub/deals/:id/followups (9.2.6). The machine reports the newest message on the deal's thread. When we wrote last,
 * one follow-up clock runs five business days from it (idempotent on that message); an older clock on an earlier message is
 * stopped. When they wrote last, every open clock stops. A message older than ten business days starts nothing.
 */
export async function recordFollowup(db: PrismaClient, id: string, r: FollowupReport, now: Date, timezone: string): Promise<HubDealFollowup | null> {
  const a = await db.accord.findUnique({ where: { id }, select: { id: true, name: true, client_id: true, status: true, is_deleted: true } });
  if (!a || a.is_deleted) throw new ApiError('Not found', 404, 'not_found');
  const { account, thread_id } = splitThread(r.thread_key);
  const ref = r.last_message_ref.slice(0, 500);
  const store = prismaSweepStore(db);
  const open = await db.wait.findMany({ where: { accord_id: id, template_key: DEAL_FOLLOWUP_TEMPLATE, state: { in: [...OPEN_WAIT_STATES] } } });
  const closedDeal = (CLOSED_DEAL_STATUSES as readonly string[]).includes(a.status);
  const keep = r.last_from === 'us' && !closedDeal ? ref : null;
  for (const w of open) {
    if (keep && payloadOf(w.action_payload).reference === keep) continue;
    await resolveWait(store, w, 'cancelled', { now, source: 'api', reason: r.last_from === 'them' ? 'The client wrote back, so no follow-up is needed.' : 'A newer message moved the follow-up.' });
  }
  if (!keep) return null;
  const tooOld = addBusinessDays(r.last_message_at, DEAL_FOLLOWUP_MAX_AGE_BUSINESS_DAYS).getTime() < now.getTime();
  if (tooOld) return null;
  const data = buildWaitData({
    template_key: DEAL_FOLLOWUP_TEMPLATE,
    subject: a.name,
    detail: DEAL_UI.draftOnly,
    started_at: r.last_message_at,
    owner_user_id: MIKE_USER_ID,
    client_id: a.client_id,
    accord_id: a.id,
    email_account: account,
    email_thread_id: thread_id,
    action_payload: { reference: ref },
    created_by_automation: 'deal-pass',
    idempotency_key: `deal-followup:${a.id}:${createHash('sha256').update(ref).digest('hex').slice(0, 32)}`,
  });
  const made = await store.insertIdempotent(data);
  if (made.created) {
    await store.addEvent({ wait_id: made.wait.id, kind: 'created', to_state: 'waiting', to_due_at: made.wait.due_at, reason: `Follow-up ${DEAL_FOLLOWUP_BUSINESS_DAYS} business days after our last message.`, source: 'api' });
  }
  const list = await readFollowups(db, [id], timezone, { withClosed: true });
  return list.get(id)?.find((f) => f.wait_id === made.wait.id) ?? null;
}

/**
 * PUT /api/hub/deals/followups/:waitId/draft (9.2.6): the machine drafted the follow-up in Mike's inbox. The draft is kept on
 * the clock, and its link goes on Mike's task as one internal note (never a send, never a mention).
 */
export async function recordFollowupDraft(db: PrismaClient, waitId: string, d: { draft_id: string; draft_url: string }, now: Date, timezone: string): Promise<HubDealFollowup> {
  const w = await db.wait.findUnique({ where: { id: waitId } });
  if (!w || w.template_key !== DEAL_FOLLOWUP_TEMPLATE || !w.accord_id) throw new ApiError('Not found', 404, 'not_found');
  const p = payloadOf(w.action_payload);
  const taskId = typeof p.created_task_id === 'string' ? p.created_task_id : null;
  if (!taskId) throw new ApiError('This follow-up is not due yet.', 409, 'not_due');
  const first = p.draft_id !== d.draft_id;
  await db.wait.update({ where: { id: waitId }, data: { action_payload: { ...p, draft_id: d.draft_id, draft_url: d.draft_url, drafted_at: now.toISOString() } } });
  if (first) {
    await db.comment.create({
      data: {
        task_id: taskId,
        user_id: BAST_USER_ID,
        content: `The follow-up is drafted in your inbox: ${d.draft_url}\n${DEAL_UI.draftOnly} ~ Bast`,
        mentioned_user_ids: [],
        is_internal: true,
        client_visible: false,
        client_question: false,
        actor_lane: 'bast',
      },
    });
  }
  const list = await readFollowups(db, [w.accord_id], timezone, { withClosed: true });
  return list.get(w.accord_id)!.find((f) => f.wait_id === waitId)!;
}

/** GET /api/hub/deals (9.2.3, 9.2.6): every open deal with what the machine needs; `on_hub` when it has a card today. */
export async function dealFeed(db: PrismaClient, shownDealIds: Set<string>, now: Date, timezone: string): Promise<HubDealFeedRow[]> {
  const rows = await db.accord.findMany({
    where: OPEN_DEAL_WHERE,
    orderBy: { entered_current_status_at: 'asc' },
    select: { ...DEAL_SELECT, tasks: { where: { is_deleted: false }, select: { id: true } }, _count: { select: { price_options: true } } },
  });
  const ids = rows.map((r) => r.id);
  const [followups, asks] = await Promise.all([
    readFollowups(db, ids, timezone, { withClosed: true }),
    db.emailAsk.findMany({ where: { task_id: { in: rows.flatMap((r) => r.tasks.map((t) => t.id)) }, thread_id: { not: null } }, select: { account: true, thread_id: true, task_id: true } }),
  ]);
  return rows.flatMap((a) => {
    const step = dealStep(a);
    if (!step) return [];
    const taskIds = a.tasks.map((t) => t.id);
    const threads = [...new Set([a.source_thread_key, ...asks.filter((x) => x.task_id && taskIds.includes(x.task_id)).map((x) => `thread:${x.account}:${x.thread_id}`)].filter((t): t is string => !!t && isDealMailbox(threadAccount(t))))];
    return [{
      id: a.id,
      name: a.name,
      status: a.status,
      step,
      step_label: stageLabel(step),
      on_hub: shownDealIds.has(a.id),
      client: a.client ? { id: a.client.id, name: a.client.name } : null,
      work_type: a.work_type,
      ask_summary: a.ask_summary,
      price_low: num(a.price_low),
      price_high: num(a.price_high),
      total_value: num(a.total_value),
      has_options: a._count.price_options >= 3,
      source_unit_key: a.source_unit_key,
      source_thread_key: a.source_thread_key,
      thread_keys: threads,
      task_ids: taskIds,
      followups: followups.get(a.id) ?? [],
    }];
  });
}
