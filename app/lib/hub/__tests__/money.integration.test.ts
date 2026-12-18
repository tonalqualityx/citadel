/**
 * Money owed against a scratch Postgres (dashboard version C step 5, task 2c5e8ea8; spec 9.3, 10 "step 5"): an invoice 31 days
 * late is an item with its own due date; one 29 days late, a paid one and a void one are not; the payment-stop clock's day 30
 * task joins the client's item with the tap on its open question; the Stripe pilot's failed, overdue and canceled alert tasks are
 * items dated and priced from their titles, not from the day the task was made; a bill Mike owes makes no item; the card shows on the hub
 * and its screen holds the rows; the reminder pass's feed says what needs a draft, a draft is recorded only for the amount
 * owed now, and a client with a recent payment-stop reminder is left alone. Skips unless DATABASE_URL names the scratch
 * database. It removes everything it seeds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { loadContainer, loadHub } from '../load';
import { loadMoneyItems, moneyFeed, recordMoneyDraft } from '../money';

const NY = 'America/New_York';
const NOW = new Date('2031-05-14T15:00:00Z'); // Wed 11:00 New York
const DAY = 86_400_000;
const tag = `money-${randomUUID().slice(0, 8)}`;
const ymd = (daysAgo: number) => new Date(Date.parse('2031-05-14T00:00:00.000Z') - daysAgo * DAY);

let clientA = '';
let clientB = '';
let clientC = '';
const sid = tag.slice(6);
const stripeIds = [`in_${sid}f`, `in_${sid}o`, `sub_${sid}c`];
let siteA = '';
const tasks: string[] = [];
const invoiceIds = [`${tag}-31`, `${tag}-29`, `${tag}-paid`, `${tag}-void`, `${tag}-b`];

/** Whether Mike's hub settings row was there before this file: a hub load at the test date makes one, and its new_from would
 * leak into the next file's New spot, so the row this file made is removed. */
let hadSettings = true;

async function cleanup() {
  if (!hadSettings) await prisma.hubSettings.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubMoneyDraft.deleteMany({ where: { item_key: { in: [...invoiceIds.map((i) => `qbo:${i}`), `stripe:failed:${stripeIds[0]}`] } } });
  await prisma.taskQuestion.deleteMany({ where: { task_id: { in: tasks } } });
  await prisma.comment.deleteMany({ where: { task_id: { in: tasks } } });
  await prisma.task.deleteMany({ where: { id: { in: tasks } } });
  await prisma.clientInvoice.deleteMany({ where: { qbo_invoice_id: { in: invoiceIds } } });
  if (siteA) await prisma.site.deleteMany({ where: { id: siteA } });
  await prisma.client.deleteMany({ where: { id: { in: [clientA, clientB, clientC].filter(Boolean) } } });
}

describe.skipIf(!SCRATCH)('money owed (real database)', () => {
  beforeAll(async () => {
    hadSettings = (await prisma.hubSettings.count({ where: { user_id: MIKE_USER_ID } })) > 0;
    clientA = (await prisma.client.create({ data: { name: `Money ${tag} Bakery`, type: 'direct', status: 'active' } })).id;
    clientB = (await prisma.client.create({ data: { name: `Money ${tag} Works`, type: 'direct', status: 'active' } })).id;
    clientC = (await prisma.client.create({ data: { name: `Money ${tag} Studio`, type: 'direct', status: 'active' } })).id;
    siteA = (await prisma.site.create({ data: { name: `${tag}.example.test`, client_id: clientA } })).id;
    const inv = (id: string, client: string, daysLate: number, balance: number, status: string) =>
      prisma.clientInvoice.create({ data: { client_id: client, qbo_invoice_id: id, doc_number: id.slice(-4), txn_date: ymd(daysLate + 30), due_date: ymd(daysLate), total: balance || 100, balance, status } });
    await inv(`${tag}-31`, clientA, 31, 45, 'overdue');
    await inv(`${tag}-29`, clientA, 29, 45, 'open');
    await inv(`${tag}-paid`, clientA, 60, 0, 'paid');
    await inv(`${tag}-void`, clientA, 60, 300, 'void');
    await inv(`${tag}-b`, clientB, 40, 1200.5, 'open');
    // The payment-stop clock's day 30 task for Mike on client A's site, with its open question.
    const day30 = await prisma.task.create({ data: { title: `${tag}: take the site offline?`, site_id: siteA, assignee_id: MIKE_USER_ID, status: 'not_started', tags: ['payment-stop:day30'] } });
    tasks.push(day30.id);
    await prisma.taskQuestion.create({
      data: {
        task_id: day30.id, question: 'Take the site offline?', what_it_is: 'w', sources: [], checked: 'c', unknown: 'u', if_nobody: 'n', if_nobody_action: 'wait',
        options: [{ id: 'take_offline', label: 'Take it offline', consequence: 'down' }, { id: 'wait', label: 'Give them a week', consequence: 'wait' }],
      },
    });
    // Client B had a payment-stop reminder drafted a week ago.
    tasks.push((await prisma.task.create({ data: { title: `${tag}: reminder`, client_id: clientB, assignee_id: MIKE_USER_ID, status: 'done', tags: ['payment-stop:reminder'], created_at: new Date(NOW.getTime() - 7 * DAY) } })).id);
    // The Stripe pilot's alerts for client C, made today about payments from earlier dates (its spec 5.2 tags and titles).
    const stripe = (id: string, kind: string, title: string) =>
      prisma.task.create({ data: { title, client_id: clientC, assignee_id: MIKE_USER_ID, status: 'not_started', tags: ['billing-alert', `stripe-alert:${id}`, `stripe-kind:${kind}`], created_at: NOW } });
    tasks.push((await stripe(stripeIds[0], 'failed', `Money ${tag} Studio: hosting payment failed on 2031-05-02 ($80.00)`)).id);
    tasks.push((await stripe(stripeIds[1], 'overdue', `Money ${tag} Studio: hosting payment overdue since Apr 20, 2031 ($1,040)`)).id);
    tasks.push((await stripe(stripeIds[2], 'canceled', `Money ${tag} Studio: hosting payment canceled on 2031-05-10 (amount unknown)`)).id);
    // A bill Mike owes: admin work, never money owed to us.
    tasks.push((await prisma.task.create({ data: { title: `${tag}: pay the hosting bill ($45)`, assignee_id: MIKE_USER_ID, status: 'not_started', tags: ['admin', 'priority:admin-due'] } })).id);
  });

  afterAll(async () => {
    if (!SCRATCH) return;
    await cleanup();
  });

  const mine = <T extends { client: { id: string } | null }>(rows: T[]) => rows.filter((r) => r.client && [clientA, clientB, clientC].includes(r.client.id));
  const bill = () => tasks[tasks.length - 1];

  it('reads invoices more than 30 days late with their own due date, joins the day 30 tap, and leaves out the rest', async () => {
    const read = await loadMoneyItems(prisma, NOW, NY);
    expect(read.failed).toEqual([]);
    const items = mine(read.items);
    expect(items.map((i) => i.key).sort()).toEqual([`qbo:${tag}-31`, `qbo:${tag}-b`, `stripe:failed:${stripeIds[0]}`, `stripe:overdue:${stripeIds[1]}`, `stripe:canceled:${stripeIds[2]}`].sort());
    const a = items.find((i) => i.key === `qbo:${tag}-31`)!;
    expect(a).toMatchObject({ amount: 45, since: '2031-04-13', days: 31, source: 'quickbooks' });
    expect(a.day30).toMatchObject({ task_id: tasks[0], site_id: siteA, option_id: 'take_offline' });
    expect(a.day30?.answer_route).toMatch(new RegExp(`^/api/tasks/${tasks[0]}/questions/[0-9a-f-]{36}/answer$`));
    expect(a.day30?.answer_version).toMatch(/^\d{4}-\d{2}-\d{2}T/); // the tap sends it back; the answer route requires it (task 2fa90cb1)
    expect(items.find((i) => i.key === `qbo:${tag}-b`)).toMatchObject({ amount: 1200.5, amount_label: '$1,200.50', days: 40, day30: null });
    // The bill Mike owes is on no item.
    expect(read.items.some((i) => i.task_id === bill() || i.day30?.task_id === bill())).toBe(false);
  });

  it('reads each Stripe alert kind from its title, never from the day the task was made', async () => {
    const items = mine((await loadMoneyItems(prisma, NOW, NY)).items);
    expect(items.find((i) => i.key === `stripe:failed:${stripeIds[0]}`)).toMatchObject({ source: 'stripe', what: 'Hosting payment failed', amount: 80, since: '2031-05-02', days: 12, task_id: tasks[2] });
    expect(items.find((i) => i.key === `stripe:overdue:${stripeIds[1]}`)).toMatchObject({ what: 'Hosting payment overdue', amount: 1040, amount_label: '$1,040', since: '2031-04-20', days: 24 });
    expect(items.find((i) => i.key === `stripe:canceled:${stripeIds[2]}`)).toMatchObject({ what: 'Hosting payment canceled', amount: null, amount_label: 'amount not read', since: '2031-05-10', days: 4 });
    const feed = mine((await moneyFeed(prisma, NOW, NY)).items);
    expect(feed.find((i) => i.key === `stripe:failed:${stripeIds[0]}`)?.needs_draft).toBe(true);
    expect(feed.find((i) => i.key === `stripe:canceled:${stripeIds[2]}`)?.needs_draft).toBe(false);
    const saved = await recordMoneyDraft(prisma, `stripe:failed:${stripeIds[0]}`, { draft_id: 's1', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=s1', for_amount: 80 }, NOW, NY);
    expect(saved.for_amount).toBe(80);
  });

  it('puts the card on the hub and the rows on its own screen', async () => {
    const hub = await loadHub(prisma, MIKE_USER_ID, NOW);
    const card = hub.containers.find((c) => c.key === 'c:money');
    expect(card?.money?.count).toBeGreaterThanOrEqual(2);
    expect(card?.money?.day30).toBeGreaterThanOrEqual(1);
    expect(hub.counted.find((c) => c.key === 'money')?.count).toBeGreaterThanOrEqual(2);
    const screen = await loadContainer(prisma, MIKE_USER_ID, 'c:money', NOW);
    expect(mine(screen.money!.items).map((i) => i.key)).toContain(`qbo:${tag}-31`);
    expect(screen.items.some((i) => i.task_id && tasks.includes(i.task_id))).toBe(false);
  });

  it('the feed says which items need a draft; a draft is kept only for the amount owed now', async () => {
    const feed = mine((await moneyFeed(prisma, NOW, NY)).items);
    expect(feed.find((i) => i.key === `qbo:${tag}-31`)).toMatchObject({ needs_draft: true, draft: null, recent_payment_stop_reminder: false });
    expect(feed.find((i) => i.key === `qbo:${tag}-b`)).toMatchObject({ needs_draft: false, recent_payment_stop_reminder: true });
    expect(JSON.stringify(feed)).not.toMatch(/@/);

    const url = 'https://mail.google.com/mail/u/0/#drafts?compose=m1';
    await expect(recordMoneyDraft(prisma, `qbo:${tag}-31`, { draft_id: 'm1', draft_url: url, for_amount: 40 }, NOW, NY)).rejects.toMatchObject({ statusCode: 409 });
    await expect(recordMoneyDraft(prisma, `qbo:${tag}-29`, { draft_id: 'm1', draft_url: url, for_amount: 45 }, NOW, NY)).rejects.toMatchObject({ statusCode: 404 });
    const saved = await recordMoneyDraft(prisma, `qbo:${tag}-31`, { draft_id: 'm1', draft_url: url, for_amount: 45 }, NOW, NY);
    expect(saved).toMatchObject({ item_key: `qbo:${tag}-31`, for_amount: 45, draft_url: url });
    const after = mine((await moneyFeed(prisma, NOW, NY)).items).find((i) => i.key === `qbo:${tag}-31`)!;
    expect(after).toMatchObject({ needs_draft: false, draft: { draft_id: 'm1', for_amount: 45 } });
    expect(mine((await loadMoneyItems(prisma, NOW, NY)).items).find((i) => i.key === `qbo:${tag}-31`)?.draft_url).toBe(url);

    // The balance changes: the old draft no longer shows, and a new one is asked for.
    await prisma.clientInvoice.update({ where: { qbo_invoice_id: `${tag}-31` }, data: { balance: 30 } });
    const changed = mine((await loadMoneyItems(prisma, NOW, NY)).items).find((i) => i.key === `qbo:${tag}-31`)!;
    expect(changed).toMatchObject({ draft_url: null, draft_for_other_amount: true });
    expect(mine((await moneyFeed(prisma, NOW, NY)).items).find((i) => i.key === `qbo:${tag}-31`)?.needs_draft).toBe(true);
  });
});
