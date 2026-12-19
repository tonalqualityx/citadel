/**
 * Money owed on the hub (dashboard version C step 5, task 2c5e8ea8; spec 9.3): items read from invoices more than 30 days late
 * carry the invoice's own due date, their drafted reminder for the current amount, and the day 30 tap joined from the
 * payment-stop clock's task; money units go to the Money owed card; a bill Mike owes stays on Admin; the card shows only when
 * something is owed. Synthetic fixtures only.
 */
import { describe, it, expect, vi } from 'vitest';
import type { PriorityGroup, RankedUnit, RungId } from '@/lib/priority/types';
import { buildContainers, countCells, isMoneyTask, type ContainerInput, type HubLiveItem } from '../containers';
import { buildMoneyItems, daysSince, loadMoneyItems, moneyCard, parseAlertDate, parseStripeAlertTitle, takeOfflineOption, type MoneyInvoiceRow, type MoneyStopRow, type MoneyStripeRow } from '../money';
import { MONEY_WAIVED_QBO_INVOICE_IDS } from '../rules';
import { moneyDraftSchema, moneyItemKeySchema } from '../schemas';

const TODAY = '2027-01-14';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LAKE = { id: id(900), name: 'Lakeside Bakery', logo_url: 'https://img.example.test/l.png', logo_dark_url: null };
const RIVER = { id: id(901), name: 'River Works', logo_url: null, logo_dark_url: null };
const SITE = id(700);

function invoice(n: string, due: string, balance: number, client: MoneyInvoiceRow['client'] = LAKE): MoneyInvoiceRow {
  return { qbo_invoice_id: n, doc_number: `10${n}`, due_date: new Date(`${due}T00:00:00.000Z`), balance, client };
}

function stop(task: number, client: MoneyStopRow['client'], options = [{ id: 'take_offline', label: 'Take it offline' }, { id: 'wait', label: 'Give them a week' }]): MoneyStopRow {
  return { task_id: id(task), site_id: SITE, client, question: options ? { id: id(task + 1000), options, version: '2031-01-01T00:00:00.000Z' } : null };
}

function alert(n: number, kind: string, title: string, client: MoneyStripeRow['client'] = LAKE, site: string | null = SITE): MoneyStripeRow {
  return { task_id: id(n), stripe_id: `in_${n}Abc`, kind, title, site_id: site, client };
}

describe('Stripe alerts (9.3.1)', () => {
  // Every payment date differs from the day the alert task was made: the item reads the title, never the task.
  it('reads all three kinds from the title, with the payment date and amount', () => {
    const items = buildMoneyItems({
      invoices: [],
      stripe: [
        alert(1, 'failed', 'Lakeside Bakery: hosting payment failed on 2026-12-20 ($1,250.00)'),
        alert(2, 'overdue', 'River Works: hosting payment overdue since Nov 30, 2026 ($45)', RIVER, null),
        alert(3, 'canceled', 'River Works: hosting payment canceled on Dec 2, 2026 ($99.50)', RIVER, null),
      ],
      stops: [],
      drafts: [],
      todayYmd: TODAY,
    });
    expect(items.map((i) => i.key)).toEqual(['stripe:overdue:in_2Abc', 'stripe:canceled:in_3Abc', 'stripe:failed:in_1Abc']);
    expect(items[0]).toMatchObject({ source: 'stripe', what: 'Hosting payment overdue', amount: 45, amount_label: '$45', since: '2026-11-30', since_label: 'since Nov 30', days: 45, task_id: id(2) });
    expect(items[1]).toMatchObject({ what: 'Hosting payment canceled', amount: 99.5, since: '2026-12-02', days: 43 });
    expect(items[2]).toMatchObject({ what: 'Hosting payment failed', amount: 1250, amount_label: '$1,250', since: '2026-12-20', days: 25, site_id: SITE });
  });

  it('says what it could not read instead of guessing', () => {
    expect(parseStripeAlertTitle('Lakeside Bakery: hosting payment failed on someday ($12.00)')).toEqual({ amount: 12, since: null });
    expect(parseStripeAlertTitle('Lakeside Bakery: hosting payment failed on 2026-12-20 (twelve dollars)')).toEqual({ amount: null, since: '2026-12-20' });
    expect(parseStripeAlertTitle('Lakeside Bakery: payment trouble')).toEqual({ amount: null, since: null });
    expect(parseAlertDate('2026-02-30')).toBeNull();
    expect(parseAlertDate('Foo 3, 2026')).toBeNull();
    expect(parseAlertDate('December 3, 2026')).toBe('2026-12-03');
    const [item] = buildMoneyItems({ invoices: [], stripe: [alert(4, 'failed', 'Lakeside Bakery: hosting payment failed on soon')], stops: [], drafts: [], todayYmd: TODAY });
    expect(item).toMatchObject({ amount: null, amount_label: 'amount not read', since: null, since_label: 'date not read', days: null });
  });

  it('one item per Stripe alert, and the day 30 tap joins the alert on the same site first', () => {
    const items = buildMoneyItems({
      invoices: [invoice('1', '2026-11-01', 300)],
      stripe: [alert(1, 'failed', 'Lakeside Bakery: hosting payment failed on 2026-12-20 ($40)'), alert(9, 'failed', 'Lakeside Bakery: hosting payment failed on 2026-12-20 ($40)')].map((a, i) => (i ? { ...a, stripe_id: 'in_1Abc' } : a)),
      stops: [stop(5, LAKE)],
      drafts: [],
      todayYmd: TODAY,
    });
    expect(items.map((i) => i.key)).toEqual(['stripe:failed:in_1Abc', 'qbo:1']);
    expect(items[0].day30?.task_id).toBe(id(5));
  });
});

describe('money items (9.3.1)', () => {
  it('an invoice 31 days late is an item with its own due date, amount and age', () => {
    const [item] = buildMoneyItems({ invoices: [invoice('7', '2026-12-14', 1200)], stops: [], drafts: [], todayYmd: TODAY });
    expect(item).toMatchObject({ key: 'qbo:7', source: 'quickbooks', amount: 1200, amount_label: '$1,200', since: '2026-12-14', since_label: 'since Dec 14', days: 31, what: 'Invoice 107', draft_url: null, day30: null });
    expect(item.client).toEqual({ id: LAKE.id, name: LAKE.name });
    expect(item.mark.logo_url).toBe(LAKE.logo_url);
  });

  it('lists the oldest first and counts whole days in the civil calendar', () => {
    const items = buildMoneyItems({ invoices: [invoice('2', '2026-12-01', 50, RIVER), invoice('1', '2026-11-13', 99.5)], stops: [], drafts: [], todayYmd: TODAY });
    expect(items.map((i) => i.key)).toEqual(['qbo:1', 'qbo:2']);
    expect(items[0].amount_label).toBe('$99.50');
    expect(items[1].mark.monogram).toBe('RW');
    expect(daysSince('2026-12-31', '2027-01-01')).toBe(1);
  });

  it('shows the drafted reminder only while it names the current amount', () => {
    const drafts = [{ item_key: 'qbo:7', draft_id: 'd1', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1', for_amount: 1200, drafted_at: new Date() }];
    const same = buildMoneyItems({ invoices: [invoice('7', '2026-12-14', 1200)], stops: [], drafts, todayYmd: TODAY })[0];
    expect(same.draft_url).toBe(drafts[0].draft_url);
    expect(same.draft_for_other_amount).toBe(false);
    const changed = buildMoneyItems({ invoices: [invoice('7', '2026-12-14', 800)], stops: [], drafts, todayYmd: TODAY })[0];
    expect(changed.draft_url).toBeNull();
    expect(changed.draft_for_other_amount).toBe(true);
  });

  it('joins the day 30 task to the same client\'s item, with the tap on the clock\'s own question', () => {
    const items = buildMoneyItems({ invoices: [invoice('2', '2026-12-01', 50, RIVER), invoice('7', '2026-12-14', 45)], stops: [stop(5, LAKE)], drafts: [], todayYmd: TODAY });
    expect(items[0].key).toBe('qbo:7'); // day 30 first
    expect(items[0].day30).toEqual({ task_id: id(5), site_id: SITE, question_id: id(1005), option_id: 'take_offline', answer_route: `/api/tasks/${id(5)}/questions/${id(1005)}/answer`, answer_version: '2031-01-01T00:00:00.000Z' });
    expect(items[1].day30).toBeNull();
  });

  it('a day 30 task with no item for its client stands as its own item, and never asks for a reminder draft', () => {
    const items = buildMoneyItems({ invoices: [], stops: [stop(5, RIVER)], drafts: [], todayYmd: TODAY });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: `stop:${id(5)}`, source: 'payment_stop', amount: null, amount_label: 'amount not read', since: null, task_id: id(5) });
    expect(items[0].day30?.answer_route).toContain(id(5));
  });

  it('gives no tap when the clock\'s question is not open or has no take-offline option', () => {
    expect(buildMoneyItems({ invoices: [], stops: [{ ...stop(5, RIVER), question: null }], drafts: [], todayYmd: TODAY })[0].day30).toMatchObject({ question_id: null, answer_route: null, answer_version: null });
    expect(buildMoneyItems({ invoices: [], stops: [stop(5, RIVER, [{ id: 'a', label: 'Send another reminder' }])], drafts: [], todayYmd: TODAY })[0].day30).toMatchObject({ option_id: null, answer_route: null });
  });

  it('reads the take-offline option by its id, else by a label that says so', () => {
    expect(takeOfflineOption([{ id: 'x', label: 'Wait' }, { id: 'take_offline', label: 'Go' }])).toBe('take_offline');
    expect(takeOfflineOption([{ id: 'x', label: 'Wait' }, { id: 'y', label: 'Take the site offline' }])).toBe('y');
    expect(takeOfflineOption([{ id: 'x', label: 'Wait a week' }])).toBeNull();
  });

  it('the card counts every item and totals what was read', () => {
    const items = buildMoneyItems({ invoices: [invoice('7', '2026-12-14', 1200), invoice('8', '2026-12-10', 300)], stops: [stop(5, RIVER)], drafts: [], todayYmd: TODAY });
    expect(moneyCard({ items, failed: [] })).toEqual({ count: 3, total_label: '$1,500', day30: 1, failed: [] });
    expect(moneyCard({ items: [], failed: ['QuickBooks invoices'] })).toEqual({ count: 0, total_label: null, day30: 0, failed: ['QuickBooks invoices'] });
  });

  it('keys and draft bodies are checked', () => {
    for (const k of ['qbo:123', `stop:${id(5)}`, 'stripe:failed:in_1Abc']) expect(moneyItemKeySchema.safeParse(k).success).toBe(true);
    for (const k of ['qbo:', 'stripe:refund:x', 'stop:abc', 'c:money', 'qbo:1/../x']) expect(moneyItemKeySchema.safeParse(k).success).toBe(false);
    expect(moneyDraftSchema.safeParse({ draft_id: 'd', draft_url: 'https://mail.google.com/x', for_amount: 10 }).success).toBe(true);
    expect(moneyDraftSchema.safeParse({ draft_id: 'd', draft_url: 'https://evil.example.test/x', for_amount: 10 }).success).toBe(false);
    expect(moneyDraftSchema.safeParse({ draft_id: 'd', draft_url: 'https://mail.google.com/x', for_amount: 0 }).success).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ the card (4.2, 9.3.3)

const NOW = new Date(`${TODAY}T15:00:00Z`);

function unit(position: number, key: string, members: string[], rung: RungId = 'client_waiting', o: Partial<RankedUnit['line']> = {}): RankedUnit {
  return {
    rung, tier: null, shifted_index: 0, sort_key: [], position, why: [],
    line: {
      unit_key: key, kind: 'item', title: `Unit ${position}`, client_id: null, project_id: null, site_id: null,
      money: { amount: null, basis: 'none', at_finish: false }, still: { since: null, days: 0, basis: 'movement' },
      waits_on: { who: 'mike', name: null, since: null },
      move: { ref: members[0], text: `Do unit ${position}`, ask_kind: 'do', minutes: 5, minutes_basis: 'estimate', real_action: true },
      members, checked_at: NOW.toISOString(), ...o,
    },
  };
}

function item(ref: string, o: Partial<HubLiveItem> = {}): HubLiveItem {
  return { ref, type: ref.startsWith('thread:') ? 'email' : 'task', title: ref, open: true, client_id: null, project_id: null, site_id: null, tags: [], accord_id: null, email_intent: null, date: null, created_at: '2027-01-10T00:00:00Z', minutes: 10, triage: false, ...o };
}

function input(units: RankedUnit[], items: HubLiveItem[], money?: ContainerInput['money']): ContainerInput {
  const groups: PriorityGroup[] = [{ key: 'now', label: 'Needs you now', unit_keys: [] }, { key: 'today', label: 'Today', unit_keys: units.map((u) => u.line.unit_key) }];
  return { units, groups, items: Object.fromEntries(items.map((i) => [i.ref, i])), clients: {}, projects: {}, states: {}, incident_sites: {}, arrivals: [], new_refs: [], now: NOW, timezone: 'America/New_York', ...(money ? { money } : {}) };
}

describe('the Money owed card', () => {
  it('a billing alert or a payment-stop task is money work', () => {
    expect(isMoneyTask(['billing-alert', 'stripe-alert:in_1', 'stripe-kind:failed'])).toBe(true);
    expect(isMoneyTask(['payment-stop:day30'])).toBe(true);
    expect(isMoneyTask(['payment-stop:reminder'])).toBe(true);
    expect(isMoneyTask(['admin', 'bill'])).toBe(false);
  });

  it('takes the units with money tasks and the money owed rung, and is not there on a day nothing is owed', () => {
    const units = [unit(1, 'item:task:a', ['task:a']), unit(2, 'item:task:b', ['task:b'], 'money_owed'), unit(3, 'item:task:c', ['task:c'], 'client_waiting', { client_id: LAKE.id })];
    const items = [item('task:a', { tags: ['billing-alert'], client_id: LAKE.id }), item('task:b'), item('task:c', { client_id: LAKE.id })];
    const cards = buildContainers(input(units, items, { count: 1, failed: 0 }));
    const money = cards.find((c) => c.key === 'c:money')!;
    expect(money).toMatchObject({ kind: 'money', title: 'Money owed to us', client: null, order: 1, citadel_url: null, status: { word: 'Your move', shape: 'go' } });
    expect(money.item_refs).toEqual(['task:a', 'task:b']);
    expect(cards.find((c) => c.key === `c:client:${LAKE.id}`)?.item_refs).toEqual(['task:c']);

    expect(buildContainers(input([unit(3, 'item:task:c', ['task:c'])], [item('task:c')])).some((c) => c.kind === 'money')).toBe(false);
    expect(buildContainers(input([], [], { count: 0, failed: 0 })).some((c) => c.kind === 'money')).toBe(false);
  });

  it('with nothing owed, a money task keeps its ordinary card so it is still seen', () => {
    const units = [unit(1, 'item:task:a', ['task:a'], 'client_waiting', { client_id: LAKE.id }), unit(2, 'item:task:b', ['task:b'], 'money_owed')];
    const items = [item('task:a', { tags: ['payment-stop:reminder'], client_id: LAKE.id }), item('task:b')];
    const cards = buildContainers(input(units, items, { count: 0, failed: 0 }));
    expect(cards.some((c) => c.kind === 'money')).toBe(false);
    expect(cards.find((c) => c.key === `c:client:${LAKE.id}`)?.item_refs).toEqual(['task:a']);
    expect(cards.flatMap((c) => c.item_refs)).toContain('task:b');
    expect(countCells(cards).find((c) => c.key === 'money')?.count ?? 0).toBe(0);
  });

  it('shows on a day something is owed even when the run holds no money unit, and when a read failed', () => {
    const owed = buildContainers(input([], [], { count: 2, failed: 0 }));
    expect(owed).toHaveLength(1);
    expect(owed[0]).toMatchObject({ key: 'c:money', kind: 'money', order: null, group: null, item_refs: [] });
    expect(buildContainers(input([], [], { count: 0, failed: 1 })).map((c) => c.key)).toEqual(['c:money']);
  });

  it('keeps a bill Mike owes on Admin, even on the money owed rung', () => {
    const units = [unit(1, 'item:task:bill', ['task:bill'], 'money_owed'), unit(2, 'item:thread:x', ['thread:x@example.test:t1'], 'money_owed')];
    const items = [item('task:bill', { tags: ['admin'] }), item('thread:x@example.test:t1', { email_intent: 'admin' })];
    const cards = buildContainers(input(units, items));
    expect(cards.some((c) => c.kind === 'money')).toBe(false);
    expect(cards.find((c) => c.key === 'c:admin')?.item_refs).toEqual(['task:bill', 'thread:x@example.test:t1']);
  });

  it('the counted cell counts what is owed', () => {
    const cards = buildContainers(input([], [], { count: 3, failed: 0 }));
    cards[0].money = { count: 3, total_label: '$1,500', day30: 1, failed: [] };
    expect(countCells(cards).find((c) => c.key === 'money')).toMatchObject({ count: 3, icon: 'money', label: 'Money owed' });
  });
});

describe('waived invoices', () => {
  it('the invoice read leaves out the Red House Press invoices Mike waived, which stay open in QuickBooks', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const db = { clientInvoice: { findMany }, task: { findMany: vi.fn().mockResolvedValue([]) }, hubMoneyDraft: { findMany: vi.fn().mockResolvedValue([]) }, $queryRaw: vi.fn().mockResolvedValue([]) };
    await loadMoneyItems(db as never, new Date('2027-01-14T15:00:00Z'), 'America/New_York');
    expect(findMany).toHaveBeenCalledTimes(1);
    const where = findMany.mock.calls[0][0].where;
    expect(where.qbo_invoice_id).toEqual({ notIn: ['12032', '12033', '14330', '14331'] });
    expect(MONEY_WAIVED_QBO_INVOICE_IDS).toHaveLength(4);
  });
});
