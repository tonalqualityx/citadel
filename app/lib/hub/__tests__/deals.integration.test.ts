/**
 * Deals against a scratch Postgres (dashboard version C step 4, task baedf855; spec 3.3, 9.2, 10 "step 4"): a run with a lead
 * unit makes one deal and moves Mike's put-off state to the deal's key; a second run on the same unanswered lead, task-backed
 * and thread-only, makes none; publication mail makes none; a shown deal is a card with its stage, days, price range then
 * price and next step; it carries three price options and Mike's pick sets the price; a follow-up clock is scheduled from our
 * last message, stops when the client writes, and once due its draft link lands on Mike's task, never sent. Skips unless
 * DATABASE_URL names the scratch database. It removes everything it seeds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import type { RankedUnit } from '@/lib/priority/types';
import { afterMorningRun } from '../after-run';
import { dealStepPatch, pickOption, recordFollowup, recordFollowupDraft, setPriceOptions, syncDealsFromRun } from '../deals';
import { loadContainer, loadDealFeed, loadHub, loadList } from '../load';

const NY = 'America/New_York';
const NOW = new Date('2031-05-14T15:00:00Z'); // Wed 11:00 New York
const RUN_DATE = '2031-05-14';
const HOUR = 3_600_000;
const tag = `deal-${randomUUID().slice(0, 8)}`;
// Our own mailbox (a made-up local part on our domain) and a publication's.
const OURS = `${tag}@becomeindelible.com`;
const PUB = `${tag}@publication.example.test`;
const THREAD = `thread:${OURS}:t-lead`;
const PUB_THREAD = `thread:${PUB}:t-pitch`;

let clientId = '';
let leadTask = '';
let runId = '';
const accords: string[] = [];
const extraTasks: string[] = [];

function unit(position: number, key: string, members: string[], o: Partial<RankedUnit['line']> & { rung?: RankedUnit['rung'] } = {}): RankedUnit {
  const { rung, ...line } = o;
  return {
    rung: rung ?? 'fresh_lead', tier: null, shifted_index: 0, sort_key: [], position, why: [],
    line: {
      unit_key: key, kind: key.startsWith('person:') ? 'person' : 'item', title: `Lead ${position}`, client_id: null, project_id: null, site_id: null,
      money: { amount: null, basis: 'none', at_finish: false }, still: { since: null, days: null, basis: 'movement' },
      waits_on: { who: 'mike', name: null, since: null },
      move: { ref: members[0], text: `Answer lead ${position}`, ask_kind: 'reply', minutes: 10, minutes_basis: 'estimate', real_action: true },
      members, checked_at: NOW.toISOString(), ...line,
    },
  } as RankedUnit;
}

/** Whether Mike's hub settings row was there before this file: a hub load at the test date makes one, and its new_from would
 * leak into the next file's New spot, so the row this file made is removed. */
let hadSettings = true;

async function cleanup() {
  if (!hadSettings) await prisma.hubSettings.deleteMany({ where: { user_id: MIKE_USER_ID } });
  const mine = await prisma.accord.findMany({ where: { OR: [{ id: { in: accords } }, { source_thread_key: { in: [THREAD, PUB_THREAD] } }, { source_unit_key: { contains: tag } }, ...(clientId ? [{ client_id: clientId }] : [])] }, select: { id: true } });
  const ids = mine.map((a) => a.id);
  await prisma.hubItemState.deleteMany({ where: { user_id: MIKE_USER_ID, key: { in: [...ids.map((i) => `c:deal:${i}`), `c:deal:unit:item:task:${leadTask}`] } } });
  await prisma.wait.deleteMany({ where: { accord_id: { in: ids } } });
  const tasks = [leadTask, ...extraTasks].filter(Boolean);
  await prisma.comment.deleteMany({ where: { task_id: { in: tasks } } });
  await prisma.task.deleteMany({ where: { id: { in: tasks } } });
  await prisma.accord.deleteMany({ where: { id: { in: ids } } });
  await prisma.emailAsk.deleteMany({ where: { account: { in: [OURS, PUB] } } });
  if (runId) await prisma.priorityRun.deleteMany({ where: { id: runId } });
  if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
}

describe.skipIf(!SCRATCH)('deals (real database)', () => {
  const units = () => [
    unit(0, `item:task:${leadTask}`, [`task:${leadTask}`], { client_id: clientId, title: `${tag} bakery rebuild` }),
    unit(1, `person:email:lead@${tag}.example.test`, [THREAD], { title: `${tag} new lead` }),
    unit(2, `person:email:pitch@${tag}.example.test`, [PUB_THREAD], { title: `${tag} a pitch` }),
  ];

  beforeAll(async () => {
    hadSettings = (await prisma.hubSettings.count({ where: { user_id: MIKE_USER_ID } })) > 0;
    await prisma.priorityRun.deleteMany({ where: { owner_user_id: MIKE_USER_ID, date: new Date(`${RUN_DATE}T00:00:00.000Z`) } });
    clientId = (await prisma.client.create({ data: { name: `Deal ${tag} Bakery`, type: 'direct', status: 'active' } })).id;
    leadTask = (await prisma.task.create({ data: { title: 'Reply to the bakery about a rebuild', client_id: clientId, assignee_id: MIKE_USER_ID, status: 'not_started' } })).id;
    for (const [account, thread, subject] of [[OURS, 't-lead', 'A new site for us?'], [PUB, 't-pitch', 'Guest post offer']]) {
      await prisma.emailAsk.create({
        data: { message_id: `${tag}-${thread}`, thread_id: thread, account, from_name: 'Sam Sender', from_email: `sam@${tag}.example.test`, subject, gist: 'Asks about a new site.', deep_link: `https://mail.example.test/${thread}`, received_at: new Date(NOW.getTime() - 5 * HOUR) },
      });
    }
    // Mike put the lead's step 1 card off before the deal existed.
    await prisma.hubItemState.create({ data: { user_id: MIKE_USER_ID, key: `c:deal:unit:item:task:${leadTask}`, bumps: 1, not_now_at: new Date(NOW.getTime() - HOUR), return_at: new Date(NOW.getTime() + 20 * HOUR) } });
  });

  afterAll(async () => {
    if (!SCRATCH) return;
    await cleanup();
  });

  it('a run with lead units makes one deal each and moves the put-off state; publication mail makes none', async () => {
    const r = await afterMorningRun(prisma, { units: units() }, NOW);
    expect(r.deals?.made).toHaveLength(2);
    accords.push(...r.deals!.made);
    const task = await prisma.task.findUnique({ where: { id: leadTask }, select: { accord_id: true } });
    expect(task?.accord_id).toBeTruthy();
    const taskDeal = await prisma.accord.findUnique({ where: { id: task!.accord_id! } });
    expect(taskDeal).toMatchObject({ status: 'lead', deal_step: 2, owner_id: MIKE_USER_ID, client_id: clientId, source_unit_key: `item:task:${leadTask}`, ask_summary: null });
    const threadDeal = await prisma.accord.findFirst({ where: { source_thread_key: THREAD } });
    expect(threadDeal?.name).toBe(`${tag} new lead`);
    expect(await prisma.accord.count({ where: { OR: [{ source_thread_key: PUB_THREAD }, { source_unit_key: `person:email:pitch@${tag}.example.test` }] } })).toBe(0);
    expect(await prisma.hubItemState.findUnique({ where: { user_id_key: { user_id: MIKE_USER_ID, key: `c:deal:${taskDeal!.id}` } } })).toMatchObject({ bumps: 1 });
    expect(await prisma.hubItemState.count({ where: { user_id: MIKE_USER_ID, key: `c:deal:unit:item:task:${leadTask}` } })).toBe(0);
  });

  it('a second run on the same unanswered leads, task-backed and thread-only, makes no new deal', async () => {
    const again = await syncDealsFromRun(prisma, { units: units() }, new Date(NOW.getTime() + 24 * HOUR));
    expect(again.made).toEqual([]);
    // The thread-only lead under another unit key still finds its deal by the thread.
    const moved = await syncDealsFromRun(prisma, { units: [unit(0, `person:contact:${randomUUID()}`, [THREAD])] }, NOW);
    expect(moved.made).toEqual([]);
    expect(await prisma.accord.count({ where: { id: { in: accords } } })).toBe(2);
  });

  it('a shown deal is a card with its stage, days in stage, price and next step; the put-off one opens from the record', async () => {
    runId = (
      await prisma.priorityRun.create({
        data: {
          owner_user_id: MIKE_USER_ID, date: new Date(`${RUN_DATE}T00:00:00.000Z`), kind: 'morning', ruleset: 'test', built_at: new Date('2031-05-14T09:00:00Z'),
          units: units() as never, groups: [{ key: 'now', label: 'Now', unit_keys: [] }, { key: 'today', label: 'Today', unit_keys: units().map((u) => u.line.unit_key) }] as never,
          day: {} as never, counts: { waiting_on_others: 0, moving_without_you: 0, held_for_admin_day: 0 } as never,
        },
      })
    ).id;
    const threadDeal = (await prisma.accord.findFirst({ where: { source_thread_key: THREAD } }))!;
    const taskDeal = (await prisma.task.findUnique({ where: { id: leadTask }, select: { accord_id: true } }))!.accord_id!;
    const screen = await loadHub(prisma, MIKE_USER_ID, NOW);
    const card = screen.containers.find((c) => c.key === `c:deal:${threadDeal.id}`);
    expect(card).toMatchObject({ kind: 'deal', title: `${tag} new lead`, citadel_url: `/deals/${threadDeal.id}` });
    expect(card?.deal).toMatchObject({ step: 2, stage: 'Conversation', stage_line: 'Step 2 of 8: Conversation', days_in_stage: 0, price_label: null, range_label: null, next: { text: 'Answer lead 1', whose: 'you' } });
    // The put-off card is hidden on the main screen; the pitch is not a deal.
    expect(screen.containers.some((c) => c.key === `c:deal:${taskDeal}`)).toBe(false);
    expect(screen.containers.some((c) => c.kind === 'deal' && c.unit_keys.includes(`person:email:pitch@${tag}.example.test`))).toBe(false);
    const inner = await loadContainer(prisma, MIKE_USER_ID, `c:deal:${taskDeal}`, NOW);
    expect(inner.deal).toMatchObject({ id: taskDeal, client: `Deal ${tag} Bakery`, steps: expect.arrayContaining(['Reach out', 'Signed']), options: [], followups: [] });
    expect(inner.items.map((i) => i.ref)).toContain(`task:${leadTask}`);
    const list = await loadList(prisma, MIKE_USER_ID, 'deal', NOW);
    expect(list.containers.map((c) => c.key)).toContain(`c:deal:${threadDeal.id}`);
    expect(list.others?.find((o) => o.id === taskDeal)).toMatchObject({ stage: 'Conversation', hub_url: `/hub/open/${encodeURIComponent(`c:deal:${taskDeal}`)}` });
  });

  it('the feed marks the shown deal; three options, Mike\'s pick sets the price and the stage moves with its own clock', async () => {
    const threadDeal = (await prisma.accord.findFirst({ where: { source_thread_key: THREAD } }))!;
    let feed = await loadDealFeed(prisma, MIKE_USER_ID, NOW);
    const row = feed.deals.find((d) => d.id === threadDeal.id)!;
    expect(row).toMatchObject({ on_hub: true, has_options: false, thread_keys: [THREAD], step_label: 'Conversation' });
    await expect(setPriceOptions(prisma, threadDeal.id, [{ kind: 'lean', amount: 3000, reason: 'r', basis: 'b' }, { kind: 'full', amount: 6500, reason: 'r', basis: 'b' }, { kind: 'full', amount: 7000, reason: 'r', basis: 'b' }], 'bast', NOW)).rejects.toThrow();
    await expect(setPriceOptions(prisma, threadDeal.id, [{ kind: 'lean', amount: 5000, reason: 'r', basis: 'b' }, { kind: 'recommended', amount: 4500, reason: 'r', basis: 'b' }, { kind: 'full', amount: 6500, reason: 'r', basis: 'b' }], 'bast', NOW)).rejects.toThrow();
    const opts = await setPriceOptions(
      prisma,
      threadDeal.id,
      [
        { kind: 'lean', amount: 3000, reason: 'The five page site from the catalog.', basis: 'Offer catalog: five page site, $3,000.' },
        { kind: 'recommended', amount: 4500, reason: 'Adds the booking page they asked for.', basis: 'Offer catalog plus 15 hours at the hourly rate.' },
        { kind: 'full', amount: 6500, reason: 'Prices in the menu import they may want.', basis: 'Hours range, high estimate.' },
      ],
      'bast',
      NOW,
    );
    expect(opts.map((o) => [o.kind, o.amount_label])).toEqual([['lean', '$3,000'], ['recommended', '$4,500'], ['full', '$6,500']]);
    await prisma.accord.update({ where: { id: threadDeal.id }, data: { price_low: 3000, price_high: 6500, work_type: 'Website rebuild', ask_summary: 'They want a new site with online booking.', ...(await dealStepPatch(prisma, threadDeal.id, 4, NOW)) } });
    feed = await loadDealFeed(prisma, MIKE_USER_ID, NOW);
    expect(feed.deals.find((d) => d.id === threadDeal.id)).toMatchObject({ has_options: true, step: 4 });

    const rec = opts.find((o) => o.kind === 'recommended')!;
    const picked = await pickOption(prisma, threadDeal.id, rec.id, false, MIKE_USER_ID, NOW);
    expect(picked.price).toBe(4500);
    expect(picked.options.filter((o) => o.picked).map((o) => o.kind)).toEqual(['recommended']);
    let inner = await loadContainer(prisma, MIKE_USER_ID, `c:deal:${threadDeal.id}`, NOW);
    expect(inner.deal).toMatchObject({ step: 4, stage: 'The number', work_type: 'Website rebuild', ask: 'They want a new site with online booking.', range_label: '$3,000 to $6,500', price_label: '$4,500', price: 4500 });
    expect(inner.container.deal).toMatchObject({ price_label: '$4,500' });
    // Rewriting the options with the same amount keeps the pick; another option's pick clears it.
    await setPriceOptions(prisma, threadDeal.id, opts.map((o) => ({ kind: o.kind, amount: o.amount, reason: o.reason, basis: o.basis })), 'bast', NOW);
    expect((await pickOption(prisma, threadDeal.id, opts[2].id, false, MIKE_USER_ID, NOW)).options.filter((o) => o.picked).map((o) => o.kind)).toEqual(['full']);
    const cleared = await pickOption(prisma, threadDeal.id, opts[2].id, true, MIKE_USER_ID, NOW);
    expect(cleared.price).toBeNull();
    // A pick on another deal's option is not found.
    const other = accords.find((a) => a !== threadDeal.id)!;
    await expect(pickOption(prisma, other, rec.id, false, MIKE_USER_ID, NOW)).rejects.toThrow('Not found');
    inner = await loadContainer(prisma, MIKE_USER_ID, `c:deal:${threadDeal.id}`, NOW);
    expect(inner.deal?.price_label).toBeNull();
  });

  it('a follow-up clock runs five business days from our last message, stops when they write, and its draft lands on Mike\'s task', async () => {
    const threadDeal = (await prisma.accord.findFirst({ where: { source_thread_key: THREAD } }))!;
    const ours = new Date(NOW.getTime() - 2 * HOUR); // Wed 09:00 New York
    const f1 = await recordFollowup(prisma, threadDeal.id, { thread_key: THREAD, last_message_at: ours, last_message_ref: `<${tag}-1@mail.example.test>`, last_from: 'us' }, NOW, NY);
    expect(f1).toMatchObject({ state: 'scheduled', thread_key: THREAD, task_id: null, draft_url: null });
    expect(f1!.label).toBe('Follow-up on May 21');
    const again = await recordFollowup(prisma, threadDeal.id, { thread_key: THREAD, last_message_at: ours, last_message_ref: `<${tag}-1@mail.example.test>`, last_from: 'us' }, NOW, NY);
    expect(again?.wait_id).toBe(f1!.wait_id);
    const w = await prisma.wait.findUnique({ where: { id: f1!.wait_id } });
    expect(w).toMatchObject({ template_key: 'deal.followup_draft', terminal_action: 'task', owner_user_id: MIKE_USER_ID, accord_id: threadDeal.id, title: `Follow up on ${tag} new lead`, state: 'waiting' });

    // The client wrote back: the clock stops.
    expect(await recordFollowup(prisma, threadDeal.id, { thread_key: THREAD, last_message_at: NOW, last_message_ref: `<${tag}-2@mail.example.test>`, last_from: 'them' }, NOW, NY)).toBeNull();
    expect((await prisma.wait.findUnique({ where: { id: f1!.wait_id } }))?.resolution).toBe('cancelled');
    // A message older than ten business days starts nothing.
    expect(await recordFollowup(prisma, threadDeal.id, { thread_key: THREAD, last_message_at: new Date(NOW.getTime() - 30 * 24 * HOUR), last_message_ref: `<${tag}-0@mail.example.test>`, last_from: 'us' }, NOW, NY)).toBeNull();

    // We wrote again; the clock fires (as the sweeper does: Mike's task made), then the machine records its draft.
    const f3 = (await recordFollowup(prisma, threadDeal.id, { thread_key: THREAD, last_message_at: NOW, last_message_ref: `<${tag}-3@mail.example.test>`, last_from: 'us' }, NOW, NY))!;
    await expect(recordFollowupDraft(prisma, f3.wait_id, { draft_id: 'd1', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1' }, NOW, NY)).rejects.toThrow('not due');
    const mikeTask = (await prisma.task.create({ data: { title: `Follow up on ${tag} new lead`, assignee_id: MIKE_USER_ID, status: 'not_started', accord_id: threadDeal.id, tags: ['wait-handoff'] } })).id;
    extraTasks.push(mikeTask);
    const fw = (await prisma.wait.findUnique({ where: { id: f3.wait_id } }))!;
    await prisma.wait.update({ where: { id: f3.wait_id }, data: { state: 'done', resolution: 'task_created', fired_at: NOW, action_payload: { ...(fw.action_payload as object), created_task_id: mikeTask } } });
    let inner = await loadContainer(prisma, MIKE_USER_ID, `c:deal:${threadDeal.id}`, NOW);
    expect(inner.deal?.followups[0]).toMatchObject({ wait_id: f3.wait_id, state: 'due', task_id: mikeTask });
    const drafted = await recordFollowupDraft(prisma, f3.wait_id, { draft_id: 'd1', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1' }, NOW, NY);
    expect(drafted).toMatchObject({ state: 'drafted', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1' });
    expect(drafted.label).toMatch(/drafted for you$/);
    await recordFollowupDraft(prisma, f3.wait_id, { draft_id: 'd1', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1' }, NOW, NY);
    const notes = await prisma.comment.findMany({ where: { task_id: mikeTask } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ is_internal: true, client_visible: false, mentioned_user_ids: [] });
    expect(notes[0].content).toContain('https://mail.google.com/mail/u/0/#drafts?compose=d1');
    inner = await loadContainer(prisma, MIKE_USER_ID, `c:deal:${threadDeal.id}`, NOW);
    expect(inner.deal?.followups.map((f) => f.state)).toEqual(['drafted']);
    // Nothing was queued to send.
    expect(await prisma.wait.count({ where: { accord_id: threadDeal.id, terminal_action: 'send' } })).toBe(0);
  });
});
