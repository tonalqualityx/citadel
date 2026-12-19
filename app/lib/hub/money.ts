/**
 * Money owed to Indelible on the hub (dashboard version C step 5, task 2c5e8ea8; spec 9.3). Items are read live, never stored:
 * QuickBooks invoices more than 30 days past due, the Stripe pilot's open alert tasks (failed, overdue and canceled hosting
 * payments, task 90f0727a), and the payment-stop clock's day 30 task for Mike, which adds the take-offline tap to the same
 * site's item, else the same client's. The drafted reminders the machine writes in Mike's inbox are kept in
 * `hub_money_drafts`, one per item and amount. Bills Mike owes are never read here: they stay on the Admin card.
 * Nothing here sends anything to a client, and the hub takes nothing offline: the tap answers the clock's own question.
 *
 * A Stripe alert is a task tagged `billing-alert`, `stripe-alert:<stripe id>` and `stripe-kind:<kind>`; its amount and payment
 * date are read from its title (9.3.1). A part of the title that cannot be read shows as not read, never as a guess.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { getZonedDateString } from '@/lib/utils/time';
import { MONEY_UI, money, ymdLabel } from './copy';
import { monogram } from './containers';
import {
  MONEY_INVOICE_LATE_DAYS,
  MONEY_OPEN_INVOICE_STATUSES,
  MONEY_WAIVED_QBO_INVOICE_IDS,
  MONEY_REMINDER_QUIET_DAYS,
  PAYMENT_STOP_DAY30_TAG,
  PAYMENT_STOP_REMINDER_TAG,
  MONEY_TAG,
  STRIPE_ALERT_PREFIX,
  STRIPE_KIND_PREFIX,
  STRIPE_KINDS,
  TAKE_OFFLINE_LABEL_RE,
  TAKE_OFFLINE_OPTION_ID,
} from './rules';
import { moneyItemKeySchema } from './schemas';
import type { HubMoney, HubMoneyCard, HubMoneyDay30, HubMoneyFeedRow, HubMoneyItem } from './types';

const DAY_MS = 86_400_000;

export interface MoneyClient {
  id: string;
  name: string;
  logo_url: string | null;
  logo_dark_url: string | null;
}

export interface MoneyInvoiceRow {
  qbo_invoice_id: string;
  doc_number: string | null;
  due_date: Date | null;
  balance: number;
  client: MoneyClient | null;
}

export interface MoneyStopRow {
  task_id: string;
  site_id: string;
  client: MoneyClient | null;
  question: { id: string; options: { id: string; label: string }[]; version?: string | null } | null;
}

export interface MoneyStripeRow {
  task_id: string;
  stripe_id: string;
  kind: string; // failed | overdue | canceled
  title: string;
  site_id: string | null;
  client: MoneyClient | null;
}

export interface MoneyDraftRow {
  item_key: string;
  draft_id: string;
  draft_url: string;
  for_amount: number;
  drafted_at: Date;
}

export interface MoneyRead {
  items: HubMoneyItem[];
  failed: string[];
}

function num(v: Prisma.Decimal | number | string | null | undefined): number {
  if (v === null || v === undefined) return 0;
  return typeof v === 'number' ? v : Number(v.toString());
}

function cents(n: number): number {
  return Math.round(n * 100);
}

function ymdOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Whole days from a civil date to today in Mike's zone. */
export function daysSince(ymd: string, todayYmd: string): number {
  return Math.round((Date.parse(`${todayYmd}T00:00:00.000Z`) - Date.parse(`${ymd}T00:00:00.000Z`)) / DAY_MS);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const STRIPE_AMOUNT_RE = /\(\$([\d,]+(?:\.\d{2})?)\)/;
const STRIPE_DATE_RE = /(?:failed on|overdue since|canceled on) (.+?) \(/;

function validYmd(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** A title's date part, read as YYYY-MM-DD or "Mon D, YYYY"; anything else is not read. */
export function parseAlertDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (iso) return validYmd(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const named = /^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})$/.exec(text.trim());
  if (!named) return null;
  const word = named[1].toLowerCase();
  const m = MONTHS.indexOf(word.slice(0, 3));
  const full = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][m];
  if (m < 0 || !(word.length === 3 || word === full || (word === 'sept' && m === 8))) return null;
  return validYmd(Number(named[3]), m + 1, Number(named[2]));
}

/** A Stripe alert title's amount and payment date (9.3.1). Either may be null: not read. */
export function parseStripeAlertTitle(title: string): { amount: number | null; since: string | null } {
  const a = STRIPE_AMOUNT_RE.exec(title);
  const amount = a ? Number(a[1].replace(/,/g, '')) : null;
  const d = STRIPE_DATE_RE.exec(title);
  return { amount: amount !== null && Number.isFinite(amount) && amount > 0 ? amount : null, since: d ? parseAlertDate(d[1]) : null };
}

function markFor(client: MoneyClient | null): HubMoneyItem['mark'] {
  if (!client) return { logo_url: null, logo_dark_url: null, monogram: null, icon: 'money' };
  return { logo_url: client.logo_url, logo_dark_url: client.logo_dark_url, monogram: client.logo_url ? null : monogram(client.name), icon: 'money' };
}

/** The day 30 question's option that takes the site offline: the id the clock defines, else a label that says so. */
export function takeOfflineOption(options: { id: string; label: string }[]): string | null {
  return options.find((o) => o.id === TAKE_OFFLINE_OPTION_ID)?.id ?? options.find((o) => TAKE_OFFLINE_LABEL_RE.test(o.label))?.id ?? null;
}

function day30Of(stop: MoneyStopRow): HubMoneyDay30 {
  const option = stop.question ? takeOfflineOption(stop.question.options) : null;
  return {
    task_id: stop.task_id,
    site_id: stop.site_id,
    question_id: stop.question && option ? stop.question.id : null,
    option_id: stop.question ? option : null,
    answer_route: stop.question && option ? `/api/tasks/${stop.task_id}/questions/${stop.question.id}/answer` : null,
    answer_version: stop.question && option ? stop.question.version ?? null : null,
  };
}

/**
 * The items, pure (9.3.1): one per invoice more than 30 days late, oldest first; a day 30 task joins the same client's oldest
 * item, or stands as its own item when the client has none. Day 30 items come first. A part that cannot be read says so.
 */
export function buildMoneyItems(input: { invoices: MoneyInvoiceRow[]; stripe?: MoneyStripeRow[]; stops: MoneyStopRow[]; drafts: MoneyDraftRow[]; todayYmd: string }): HubMoneyItem[] {
  const drafts = new Map(input.drafts.map((d) => [d.item_key, d]));
  const withDraft = (item: Omit<HubMoneyItem, 'draft_url' | 'draft_for_other_amount'>): HubMoneyItem => {
    const d = drafts.get(item.key);
    const current = !!d && item.amount !== null && cents(d.for_amount) === cents(item.amount);
    return { ...item, draft_url: current ? d!.draft_url : null, draft_for_other_amount: !!d && !current };
  };

  const invoiceItems: HubMoneyItem[] = input.invoices
    .filter((inv) => inv.due_date && inv.balance > 0)
    .map((inv) => {
      const since = ymdOf(inv.due_date!);
      return withDraft({
        key: `qbo:${inv.qbo_invoice_id}`,
        source: 'quickbooks',
        client: inv.client ? { id: inv.client.id, name: inv.client.name } : null,
        mark: markFor(inv.client),
        what: MONEY_UI.invoice(inv.doc_number),
        amount: inv.balance,
        amount_label: money(inv.balance),
        since,
        since_label: MONEY_UI.since(ymdLabel(since)),
        days: daysSince(since, input.todayYmd),
        task_id: null,
        site_id: null,
        day30: null,
      });
    });

  const seen = new Set<string>();
  const stripeItems: HubMoneyItem[] = [];
  for (const alert of input.stripe ?? []) {
    const key = `stripe:${alert.kind}:${alert.stripe_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const { amount, since } = parseStripeAlertTitle(alert.title);
    stripeItems.push(
      withDraft({
        key,
        source: 'stripe',
        client: alert.client ? { id: alert.client.id, name: alert.client.name } : null,
        mark: markFor(alert.client),
        what: MONEY_UI.stripe[alert.kind] ?? MONEY_UI.stripe.failed,
        amount,
        amount_label: amount === null ? MONEY_UI.amountNotRead : money(amount),
        since,
        since_label: since ? MONEY_UI.since(ymdLabel(since)) : MONEY_UI.dateNotRead,
        days: since ? daysSince(since, input.todayYmd) : null,
        task_id: alert.task_id,
        site_id: alert.site_id,
        day30: null,
      }),
    );
  }

  // Oldest first; an item whose date was not read goes last.
  const items = [...invoiceItems, ...stripeItems].sort(
    (a, b) => (a.since === null ? 1 : 0) - (b.since === null ? 1 : 0) || (a.since ?? '').localeCompare(b.since ?? '') || a.key.localeCompare(b.key),
  );

  const standalone: HubMoneyItem[] = [];
  for (const stop of input.stops) {
    const joined =
      (stop.site_id ? items.find((i) => i.site_id === stop.site_id && !i.day30) : undefined) ??
      (stop.client ? items.find((i) => i.client?.id === stop.client!.id && !i.day30) : undefined);
    if (joined) {
      joined.day30 = day30Of(stop);
      continue;
    }
    standalone.push({
      key: `stop:${stop.task_id}`,
      source: 'payment_stop',
      client: stop.client ? { id: stop.client.id, name: stop.client.name } : null,
      mark: markFor(stop.client),
      what: MONEY_UI.paymentStop,
      amount: null,
      amount_label: MONEY_UI.amountNotRead,
      since: null,
      since_label: MONEY_UI.stopped30,
      days: null,
      draft_url: null,
      draft_for_other_amount: false,
      task_id: stop.task_id,
      site_id: stop.site_id || null,
      day30: day30Of(stop),
    });
  }
  const all = [...standalone, ...items];
  return [...all.filter((i) => i.day30), ...all.filter((i) => !i.day30)];
}

export function moneyTotal(items: HubMoneyItem[]): string | null {
  const read = items.filter((i) => i.amount !== null);
  return read.length ? money(read.reduce((s, i) => s + i.amount!, 0)) : null;
}

/** The Money owed card's facts (9.3.3). */
export function moneyCard(read: MoneyRead): HubMoneyCard {
  return { count: read.items.length, total_label: moneyTotal(read.items), day30: read.items.filter((i) => i.day30).length, failed: read.failed };
}

export function moneyScreen(read: MoneyRead): HubMoney {
  return { items: read.items, total_label: moneyTotal(read.items), failed: read.failed };
}

// ------------------------------------------------------------------------------------------------ the live reads

async function readInvoices(db: PrismaClient, todayYmd: string): Promise<MoneyInvoiceRow[]> {
  const cut = new Date(Date.parse(`${todayYmd}T00:00:00.000Z`) - MONEY_INVOICE_LATE_DAYS * DAY_MS);
  const rows = await db.clientInvoice.findMany({
    where: { status: { in: [...MONEY_OPEN_INVOICE_STATUSES] }, balance: { gt: 0 }, due_date: { lt: cut }, qbo_invoice_id: { notIn: [...MONEY_WAIVED_QBO_INVOICE_IDS] } },
    select: { qbo_invoice_id: true, doc_number: true, due_date: true, balance: true, client: { select: { id: true, name: true, logo_url: true, logo_dark_url: true } } },
  });
  return rows.map((r) => ({ qbo_invoice_id: r.qbo_invoice_id, doc_number: r.doc_number, due_date: r.due_date, balance: num(r.balance), client: r.client }));
}

/** Task ids carrying `tag`, or `tag:<anything>` (arrays of tags cannot be prefix-matched through the client). */
async function taskIdsTagged(db: PrismaClient, tag: string, more: Prisma.Sql): Promise<string[]> {
  const like = `${tag}:%`;
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM tasks WHERE is_deleted = false AND EXISTS (SELECT 1 FROM unnest(tags) AS t WHERE t = ${tag} OR t LIKE ${like}) ${more}`;
  return rows.map((r) => r.id);
}

async function readStops(db: PrismaClient): Promise<MoneyStopRow[]> {
  const ids = await taskIdsTagged(db, PAYMENT_STOP_DAY30_TAG, Prisma.sql`AND status::text NOT IN ('done', 'abandoned', 'triage') AND assignee_id = ${MIKE_USER_ID}::uuid`);
  if (!ids.length) return [];
  const [tasks, questions] = await Promise.all([
    db.task.findMany({
      where: { id: { in: ids } },
      select: { id: true, site_id: true, created_at: true, client: { select: { id: true, name: true, logo_url: true, logo_dark_url: true } }, site: { select: { client: { select: { id: true, name: true, logo_url: true, logo_dark_url: true } } } } },
      orderBy: { created_at: 'asc' },
    }),
    db.taskQuestion.findMany({ where: { task_id: { in: ids }, state: 'open' }, select: { id: true, task_id: true, options: true, updated_at: true }, orderBy: { created_at: 'asc' } }),
  ]);
  return tasks.map((t) => {
    const q = questions.find((x) => x.task_id === t.id) ?? null;
    const opts = q && Array.isArray(q.options) ? (q.options as { id?: string; label?: string }[]).filter((o) => o && o.id && o.label).map((o) => ({ id: String(o.id), label: String(o.label) })) : [];
    return {
      task_id: t.id,
      site_id: t.site_id ?? '',
      client: t.client ?? t.site?.client ?? null,
      question: q ? { id: q.id, options: opts, version: q.updated_at.toISOString() } : null,
    };
  });
}

const CLIENT_SELECT = { select: { id: true, name: true, logo_url: true, logo_dark_url: true } } as const;

/** The Stripe pilot's open alert tasks: `billing-alert` plus `stripe-alert:<id>` and `stripe-kind:<kind>` (9.3.1). */
async function readStripe(db: PrismaClient): Promise<MoneyStripeRow[]> {
  const rows = await db.task.findMany({
    where: { is_deleted: false, tags: { has: MONEY_TAG }, status: { notIn: ['done', 'abandoned'] } },
    select: { id: true, title: true, tags: true, site_id: true, client: CLIENT_SELECT, site: { select: { client: CLIENT_SELECT } } },
    orderBy: { created_at: 'asc' },
  });
  const out: MoneyStripeRow[] = [];
  for (const t of rows) {
    const id = t.tags.find((x) => x.startsWith(STRIPE_ALERT_PREFIX))?.slice(STRIPE_ALERT_PREFIX.length);
    const raw = t.tags.find((x) => x.startsWith(STRIPE_KIND_PREFIX))?.slice(STRIPE_KIND_PREFIX.length);
    const kind = raw === 'payment_failed' ? 'failed' : raw;
    if (!id || !kind || !STRIPE_KINDS.includes(kind)) continue;
    out.push({ task_id: t.id, stripe_id: id, kind, title: t.title, site_id: t.site_id, client: t.client ?? t.site?.client ?? null });
  }
  return out;
}

async function readDrafts(db: PrismaClient): Promise<MoneyDraftRow[]> {
  const rows = await db.hubMoneyDraft.findMany({ select: { item_key: true, draft_id: true, draft_url: true, for_amount: true, drafted_at: true } });
  return rows.map((r) => ({ ...r, for_amount: num(r.for_amount) }));
}

/** Every money item, live (9.3.1). A source whose read fails is named in `failed`; the others still show. */
export async function loadMoneyItems(db: PrismaClient, now: Date, timezone: string): Promise<MoneyRead> {
  const todayYmd = getZonedDateString(now, timezone);
  const failed: string[] = [];
  const settle = async <T,>(what: string, read: Promise<T>, empty: T): Promise<T> => {
    try {
      return await read;
    } catch (error) {
      console.error('[hub] money read failed', what, error);
      failed.push(what);
      return empty;
    }
  };
  const [invoices, stripe, stops, drafts] = await Promise.all([
    settle(MONEY_UI.sourceInvoices, readInvoices(db, todayYmd), [] as MoneyInvoiceRow[]),
    settle(MONEY_UI.sourceStripe, readStripe(db), [] as MoneyStripeRow[]),
    settle(MONEY_UI.sourceStops, readStops(db), [] as MoneyStopRow[]),
    settle(MONEY_UI.sourceDrafts, readDrafts(db), [] as MoneyDraftRow[]),
  ]);
  return { items: buildMoneyItems({ invoices, stripe, stops, drafts, todayYmd }), failed };
}

// ------------------------------------------------------------------------------------------------ the machine's feed and writes

/** Clients with a payment-stop reminder task made in the last 14 days (9.3.2): the reminder pass leaves them alone. */
async function recentStopReminderClients(db: PrismaClient, now: Date): Promise<Set<string>> {
  const since = new Date(now.getTime() - MONEY_REMINDER_QUIET_DAYS * DAY_MS);
  const ids = await taskIdsTagged(db, PAYMENT_STOP_REMINDER_TAG, Prisma.sql`AND created_at >= ${since}`);
  if (!ids.length) return new Set();
  const rows = await db.task.findMany({ where: { id: { in: ids } }, select: { client_id: true, site: { select: { client_id: true } } } });
  return new Set(rows.map((r) => r.client_id ?? r.site?.client_id ?? null).filter((v): v is string => !!v));
}

/** GET /api/hub/money: every item with its draft and whether a reminder is owed. Names and amounts only; no email address. */
export async function moneyFeed(db: PrismaClient, now: Date, timezone: string): Promise<{ items: HubMoneyFeedRow[]; failed: string[]; read_at: string }> {
  const read = await loadMoneyItems(db, now, timezone);
  if (read.failed.length) throw new ApiError(`Could not read ${read.failed.join(', ')}`, 503, 'money_read_failed');
  const [drafts, quiet] = await Promise.all([readDrafts(db), recentStopReminderClients(db, now)]);
  const byKey = new Map(drafts.map((d) => [d.item_key, d]));
  const items = read.items.map((i): HubMoneyFeedRow => {
    const d = byKey.get(i.key);
    const recent = !!i.client && quiet.has(i.client.id);
    return {
      key: i.key,
      source: i.source,
      client: i.client,
      what: i.what,
      amount: i.amount,
      since: i.since,
      days: i.days,
      draft: d ? { draft_id: d.draft_id, draft_url: d.draft_url, for_amount: d.for_amount, drafted_at: d.drafted_at.toISOString() } : null,
      needs_draft: i.source !== 'payment_stop' && i.amount !== null && !i.draft_url && !recent && moneyItemKeySchema.safeParse(i.key).success,
      recent_payment_stop_reminder: recent,
    };
  });
  return { items, failed: [], read_at: now.toISOString() };
}

/** PUT /api/hub/money/drafts/:item_key (9.3.2): record the reminder drafted for this item's current amount. */
export async function recordMoneyDraft(
  db: PrismaClient,
  itemKey: string,
  body: { client_id?: string | null; draft_id: string; draft_url: string; for_amount: number },
  now: Date,
  timezone: string,
) {
  const read = await loadMoneyItems(db, now, timezone);
  const item = read.items.find((i) => i.key === itemKey);
  if (!item) {
    if (read.failed.length) throw new ApiError(`Could not read ${read.failed.join(', ')}`, 503, 'money_read_failed');
    throw new ApiError('No money item has that key today.', 404, 'not_found');
  }
  if (item.source === 'payment_stop') throw new ApiError('The payment-stop clock drafts its own reminders.', 409, 'clock_drafts');
  if (item.amount === null || cents(item.amount) !== cents(body.for_amount)) throw new ApiError('The draft names a different amount from what is owed now.', 409, 'amount_changed');
  const data = { client_id: item.client?.id ?? body.client_id ?? null, draft_id: body.draft_id, draft_url: body.draft_url, drafted_at: now, for_amount: new Prisma.Decimal(body.for_amount.toFixed(2)) };
  const row = await db.hubMoneyDraft.upsert({ where: { item_key: itemKey }, create: { item_key: itemKey, ...data }, update: data });
  return { item_key: row.item_key, draft_id: row.draft_id, draft_url: row.draft_url, for_amount: num(row.for_amount), drafted_at: row.drafted_at.toISOString() };
}
