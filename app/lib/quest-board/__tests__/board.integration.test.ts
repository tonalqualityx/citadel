/**
 * The Quest Board against a scratch Postgres (task 95cfe4ed): the migration's tables, one board per day with the carry, set /
 * add / reorder / drop, Not today and Tomorrow recorded and read back as skips, emergencies (flagged, rule, Handled, Not an
 * emergency), the act table's refusals, source sync, the board cleared moment, talk holding a question, and the summary.
 * Skips unless DATABASE_URL names the scratch database. It removes Mike's scratch boards and everything it seeds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { readBoard } from '../board';
import { actOnItem, addItem, editItem, listSkips, reorderBoard, setBoard, type Writer } from '../service';
import { loadSummary } from '../summary';
import type { QuestBoardResponse } from '../types';

const MIKE: Writer = { ownerId: MIKE_USER_ID, actor: 'mike', lane: null, setBy: 'mike' };
const FRONT: Writer = { ownerId: MIKE_USER_ID, actor: 'bast', lane: 'front-session', setBy: 'front-session' };
const DAY1 = new Date('2027-01-14T15:00:00Z'); // 10:00 New York
const DAY2 = new Date('2027-01-15T15:00:00Z');
const tag = `qb-${randomUUID().slice(0, 8)}`;

let clientId = '';
let siteId = '';
let taskA = '';
let taskB = '';
let ruleTask = '';
let questionId = '';
let incidentId = '';
const noteN = `note:${randomUUID()}`;
const noteM = `note:${randomUUID()}`;
const eventId = `${tag}-meeting`;

async function board(now: Date): Promise<QuestBoardResponse> {
  return (await readBoard(prisma, MIKE_USER_ID, now)) as QuestBoardResponse;
}
const card = (b: QuestBoardResponse, ref: string) => b.items.find((i) => i.ref_key === ref);
const mine = (b: QuestBoardResponse) => b.items.filter((i) => [`task:${taskA}`, `task:${taskB}`, noteN, noteM, `question:${questionId}`].includes(i.ref_key));

describe.skipIf(!SCRATCH)('Quest Board (real database)', () => {
  beforeAll(async () => {
    await prisma.questBoardDay.deleteMany({ where: { owner_user_id: MIKE_USER_ID } });
    const client = await prisma.client.create({ data: { name: `Quest ${tag} Co`, type: 'direct', status: 'active' } });
    clientId = client.id;
    const site = await prisma.site.create({ data: { name: `${tag}.example.test`, url: `${tag}.example.test`, client_id: client.id } });
    siteId = site.id;
    const a = await prisma.task.create({ data: { title: `Quest ${tag} Co: homepage review`, client_id: client.id, site_id: site.id, status: 'not_started', estimated_minutes: 40, staging_preview_url: 'https://preview.example.test' } });
    const b = await prisma.task.create({ data: { title: 'Plain chore for the board', client_id: client.id, status: 'not_started' } });
    taskA = a.id;
    taskB = b.id;
    const q = await prisma.taskQuestion.create({
      data: {
        task_id: a.id, question: 'Which hero image?', what_it_is: 'x', sources: [], checked: 'x', unknown: 'x',
        options: [{ id: 'a', label: 'The lake', consequence: 'x' }, { id: 'b', label: 'The barn', consequence: 'y' }],
        if_nobody: 'x', if_nobody_action: 'go_with_recommendation',
      },
    });
    questionId = q.id;
    await prisma.calendarEvent.create({ data: { event_id: eventId, title: 'Kickoff call', starts_at: new Date('2027-01-14T16:00:00Z'), ends_at: new Date('2027-01-14T17:00:00Z'), meet_url: 'https://meet.example.test/abc' } });
  });

  afterAll(async () => {
    await prisma.questBoardDay.deleteMany({ where: { owner_user_id: MIKE_USER_ID } });
    if (incidentId) await prisma.homeSiteIncident.deleteMany({ where: { id: incidentId } });
    await prisma.calendarEvent.deleteMany({ where: { event_id: eventId } });
    await prisma.taskQuestion.deleteMany({ where: { id: questionId } });
    await prisma.task.deleteMany({ where: { client_id: clientId } });
    await prisma.site.deleteMany({ where: { id: siteId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
  });

  it('an empty day answers, and since_version equal to the version is unchanged', async () => {
    const b = await board(DAY1);
    expect(b.date).toBe('2027-01-14');
    expect(b.timezone).toBeTruthy();
    const again = await readBoard(prisma, MIKE_USER_ID, DAY1, b.version);
    expect(again).toEqual({ unchanged: true, version: b.version, date: '2027-01-14' });
  });

  it('the front session sets the list in its order; cards read live and carry the same fields', async () => {
    const b = await setBoard(prisma, FRONT, {
      items: [
        { ref: `task:${taskA}`, reason: 'Kue asked Tuesday; launch waits on it', ask_kind: 'review' },
        { ref: noteN, label: 'Call Dan back', size_minutes: 5, links: [{ label: 'His note', href: 'https://mail.example.test/1' }] },
        { ref: `question:${questionId}`, ask_kind: 'decide' },
      ],
    }, DAY1);
    expect(mine(b).map((c) => c.ref_key)).toEqual([`task:${taskA}`, noteN, `question:${questionId}`]);
    const a = card(b, `task:${taskA}`)!;
    expect(a.title).toBe('homepage review');
    expect(a.minutes).toBe(40);
    expect(a.client).toEqual({ id: clientId, name: `Quest ${tag} Co` });
    expect(a.site?.url).toBe(`https://${tag}.example.test`);
    expect(a.links.map((l) => l.label)).toEqual(['Open the card', 'The site', 'The preview']);
    expect(a.picture).toMatchObject({ kind: 'icon', icon: 'Building2', alt: `Quest ${tag} Co icon` }); // the logos lookup labels an icon "<name> icon" (task 5a0a0348)
    expect(a.actions.map((x) => x.id)).toEqual(['accept', 'reject', 'talk', 'not_today', 'tomorrow']);
    const n = card(b, noteN)!;
    expect(n).toMatchObject({ title: 'Call Dan back', minutes: 5, size_words: 'A few minutes', client: null });
    expect(n.links).toEqual([{ label: 'His note', href: 'https://mail.example.test/1' }]);
    const q = card(b, `question:${questionId}`)!;
    expect(q.title).toBe('Which hero image?');
    expect(q.actions.slice(0, 3).map((x) => x.label)).toEqual(['The lake', 'The barn', 'Talk it through']);
    // An answer tap sends this back as `version` (task 747b5073): it is the question row's own version.
    const qRow = await prisma.taskQuestion.findUniqueOrThrow({ where: { id: questionId }, select: { updated_at: true } });
    expect(q.source.question_version).toBe(qRow.updated_at.toISOString());
    expect(a.source.question_version).toBeNull();
    expect(q.source.question_project_id).toBeNull(); // a card question answers on its task
    const day = await prisma.questBoardDay.findFirstOrThrow({ where: { owner_user_id: MIKE_USER_ID, date: new Date('2027-01-14T00:00:00Z') } });
    expect(day.set_by).toBe('front-session');
    const ev = await prisma.questBoardEvent.findFirstOrThrow({ where: { day_id: day.id, action: 'set' } });
    expect(ev).toMatchObject({ actor: 'bast', lane: 'front-session' });
  });

  it('refuses a restating reason, a ref that does not exist and more than 60 cards, with nothing written', async () => {
    const before = (await board(DAY1)).version;
    await expect(setBoard(prisma, FRONT, { items: [{ ref: `task:${taskA}`, reason: `This is work on Quest ${tag} Co` }] }, DAY1)).rejects.toMatchObject({ statusCode: 422, code: 'restates_card' });
    await expect(setBoard(prisma, FRONT, { items: [{ ref: `task:${randomUUID()}` }] }, DAY1)).rejects.toMatchObject({ statusCode: 422, code: 'bad_ref' });
    await expect(setBoard(prisma, FRONT, { items: Array.from({ length: 61 }, () => ({ ref: `note:${randomUUID()}` })) }, DAY1)).rejects.toMatchObject({ statusCode: 422, code: 'too_many' });
    expect((await board(DAY1)).version).toBe(before);
  });

  it('Not today moves a card to the end and Tomorrow takes it off, both recorded; Mike\'s tap beats a stale set', async () => {
    const b0 = await board(DAY1);
    const readVersion = b0.version;
    const a = card(b0, `task:${taskA}`)!;
    const r1 = await actOnItem(prisma, MIKE, a.id, { action: 'not_today' }, DAY1);
    expect(r1.item_state).toBe('not_today');
    expect(r1.board.version).toBe(readVersion + 1);
    const moved = mine(r1.board);
    expect(moved[moved.length - 1]).toMatchObject({ ref_key: `task:${taskA}`, slot: 'later' });
    const n = card(r1.board, noteN)!;
    const r2 = await actOnItem(prisma, MIKE, n.id, { action: 'tomorrow' }, DAY1);
    expect(r2.item_state).toBe('tomorrow');
    expect(card(r2.board, noteN)).toBeUndefined();

    // Bast sets the list it read before Mike's taps: his Not today holds; the tomorrow card is not in the list and stays off.
    const r3 = await setBoard(prisma, FRONT, { based_on_version: readVersion, items: [{ ref: `task:${taskA}` }, { ref: `question:${questionId}` }] }, DAY1);
    expect(card(r3, `task:${taskA}`)?.state).toBe('not_today');
    expect(card(r3, noteN)).toBeUndefined();

    const skips = await listSkips(prisma, MIKE_USER_ID, 7, DAY1);
    const s = skips.items.filter((i) => i.ref_key === `task:${taskA}` || i.ref_key === noteN);
    expect(s.map((i) => [i.ref_key, i.action, i.actor])).toEqual(expect.arrayContaining([[`task:${taskA}`, 'not_today', 'mike'], [noteN, 'tomorrow', 'mike']]));
    expect(s.find((i) => i.ref_key === `task:${taskA}`)).toMatchObject({ not_today_count: 1, still_on_board: true, title: 'homepage review', date: '2027-01-14' });
    expect(s.find((i) => i.ref_key === noteN)?.still_on_board).toBe(false);
  });

  it('add puts a card where asked, reorder moves the open cards, edit changes a card, drop takes it off', async () => {
    const b1 = await addItem(prisma, FRONT, { ref: noteM, label: 'Text the plumber', position: 0 }, DAY1);
    const open1 = mine(b1).filter((c) => c.slot === 'open').map((c) => c.ref_key);
    expect(open1[0]).toBe(noteM);
    const b2 = await reorderBoard(prisma, FRONT, { refs: [`question:${questionId}`, noteM] }, DAY1);
    expect(mine(b2).filter((c) => c.slot === 'open').map((c) => c.ref_key)).toEqual([`question:${questionId}`, noteM]);
    await expect(reorderBoard(prisma, FRONT, { refs: [`note:${randomUUID()}`] }, DAY1)).rejects.toMatchObject({ statusCode: 422, code: 'bad_ref' });
    const m = card(b2, noteM)!;
    const b3 = await editItem(prisma, FRONT, m.id, { reason: 'He is only free before noon', size_minutes: 10 }, DAY1);
    expect(card(b3, noteM)).toMatchObject({ reason: 'He is only free before noon', minutes: 10 });
    const r = await actOnItem(prisma, FRONT, m.id, { action: 'drop' }, DAY1);
    expect(r.item_state).toBe('dropped');
    expect(card(r.board, noteM)).toBeUndefined();
    // Tomorrow's card comes back when added again.
    const b4 = await addItem(prisma, FRONT, { ref: noteN }, DAY1);
    expect(card(b4, noteN)?.state).toBe('open');
  });

  it('a lane key cannot take Mike\'s actions, and a finished card refuses a second finish', async () => {
    const b = await board(DAY1);
    const n = card(b, noteN)!;
    await expect(actOnItem(prisma, FRONT, n.id, { action: 'finish' }, DAY1)).rejects.toMatchObject({ statusCode: 403, code: 'not_allowed' });
    await actOnItem(prisma, MIKE, n.id, { action: 'finish', outcome: 'done' }, DAY1);
    await expect(actOnItem(prisma, MIKE, n.id, { action: 'finish' }, DAY1)).rejects.toMatchObject({ statusCode: 409, code: 'not_open' });
    const re = await actOnItem(prisma, MIKE, n.id, { action: 'reopen' }, new Date(DAY1.getTime() + 60_000));
    expect(re.item_state).toBe('open');
  });

  it('emergencies take the first slots; Handled finishes one and Not an emergency puts it back', async () => {
    const b = await board(DAY1);
    const n = card(b, noteN)!;
    const r = await actOnItem(prisma, FRONT, n.id, { action: 'flag_emergency' }, DAY1);
    expect(r.board.items[0]).toMatchObject({ ref_key: noteN, slot: 'emergency', emergency: { by: 'bast' } });
    expect(r.board.items[0].actions.slice(0, 2).map((x) => x.id)).toEqual(['handled', 'not_emergency']);
    const ne = await actOnItem(prisma, MIKE, n.id, { action: 'not_emergency' }, DAY1);
    expect(card(ne.board, noteN)).toMatchObject({ slot: 'open', emergency: null });
    await expect(actOnItem(prisma, MIKE, n.id, { action: 'handled' }, DAY1)).rejects.toMatchObject({ statusCode: 409, code: 'not_open' });
  });

  it('a crisis task of Mike\'s and an open site incident reach the board as rule emergencies, and a set never drops them', async () => {
    // The board calls the ranking's isCrisis (priority-rework spec 8.6): a site down is a crisis; a leaked key is not (the ranking places it).
    const t = await prisma.task.create({ data: { title: 'Checkout is down after the plugin update', client_id: clientId, status: 'not_started', assignee_id: MIKE_USER_ID, tags: ['site-down'] } });
    ruleTask = t.id;
    const key = await prisma.task.create({ data: { title: 'Rotate the API key that leaked', client_id: clientId, status: 'not_started', assignee_id: MIKE_USER_ID, tags: ['security'] } });
    const inc = await prisma.homeSiteIncident.create({ data: { user_id: MIKE_USER_ID, site_id: siteId, domain: `${tag}.example.test`, client_id: clientId, source: 'kuma', started_at: DAY1 } });
    incidentId = inc.id;
    const b = await board(DAY1);
    expect(card(b, `task:${ruleTask}`)).toMatchObject({ slot: 'emergency', emergency: { by: 'rule' } });
    expect(card(b, `site:${siteId}`)).toMatchObject({ slot: 'emergency', title: `${tag}.example.test is down`, site: { id: siteId } });
    expect(card(b, `task:${key.id}`)).toBeUndefined();
    await prisma.task.update({ where: { id: key.id }, data: { status: 'done' } });
    const s = await setBoard(prisma, FRONT, { based_on_version: b.version, items: [{ ref: `question:${questionId}` }] }, DAY1);
    expect(card(s, `task:${ruleTask}`)?.slot).toBe('emergency');
    // Handled holds for the day: the rule does not flag it again.
    const h = await actOnItem(prisma, MIKE, card(s, `site:${siteId}`)!.id, { action: 'handled' }, DAY1);
    expect(card(h.board, `site:${siteId}`)).toMatchObject({ state: 'finished', finished: { outcome: 'handled' } });
    expect(card(await board(DAY1), `site:${siteId}`)?.state).toBe('finished');
    await prisma.homeSiteIncident.update({ where: { id: inc.id }, data: { closed_at: DAY1 } });
  });

  it('work finished elsewhere is written finished at the source; talk holds the question; the board cleared moment fires once', async () => {
    await prisma.task.update({ where: { id: ruleTask }, data: { status: 'done' } });
    let b = await board(DAY1);
    expect(card(b, `task:${ruleTask}`)).toMatchObject({ state: 'finished', finished: { outcome: 'source_done' } });

    const q = card(b, `question:${questionId}`)!;
    const t = await actOnItem(prisma, MIKE, q.id, { action: 'talk' }, DAY1);
    expect(card(t.board, `question:${questionId}`)?.talk_requested).toBe(true);
    const held = await prisma.taskQuestion.findUniqueOrThrow({ where: { id: questionId } });
    expect(held.held_for_chat_at).not.toBeNull();
    expect(held.if_nobody_action).toBe('wait');
    expect((await listSkips(prisma, MIKE_USER_ID, 7, DAY1)).items.some((i) => i.ref_key === `question:${questionId}` && i.action === 'talk')).toBe(true);
    const talked = await actOnItem(prisma, FRONT, q.id, { action: 'talked' }, DAY1);
    expect(card(talked.board, `question:${questionId}`)?.talk_requested).toBe(false);

    // Finish everything still countable; only the last finish reports the board cleared.
    b = await board(DAY1);
    const left = b.items.filter((c) => c.state !== 'finished');
    let clearedCount = 0;
    for (const c of left) {
      const r = await actOnItem(prisma, MIKE, c.id, { action: 'finish' }, DAY1);
      if (r.board_cleared) clearedCount += 1;
    }
    expect(clearedCount).toBe(1);
    b = await board(DAY1);
    expect(b.cleared_at).not.toBeNull();
    expect(b.counts.open).toBe(0);
    expect(b.battle.done_minutes).toBeGreaterThan(0);
    expect(b.battle.goal_minutes).toBe(b.items.reduce((sum, c) => sum + c.minutes, 0));
    expect(b.battle.done_minutes).toBe(b.battle.goal_minutes);
    expect(b.battle.won).toBe(true);
  });

  it('the screen finishes the work first, then the card: Mike\'s finish lands with his outcome, even after a poll synced the source', async () => {
    // Task card: the screen approves the task, then posts finish accepted (no poll in between).
    const t = await prisma.task.create({ data: { title: 'Approve the brochure', client_id: clientId, status: 'review' } });
    let b = await addItem(prisma, FRONT, { ref: `task:${t.id}`, ask_kind: 'review' }, DAY1);
    await prisma.task.update({ where: { id: t.id }, data: { status: 'done' } });
    const finisher = randomUUID();
    const r = await actOnItem(prisma, MIKE, card(b, `task:${t.id}`)!.id, { action: 'finish', outcome: 'accepted', finisher_id: finisher }, DAY1);
    expect(r.item_state).toBe('finished');
    expect(card(r.board, `task:${t.id}`)?.finished).toMatchObject({ outcome: 'accepted', finisher_id: finisher });

    // Question card: the answer lands, a poll syncs the source in between, then the finish still records Mike's outcome.
    const q = await prisma.taskQuestion.create({ data: { task_id: taskB, question: 'Which day works?', what_it_is: 'x', sources: [], checked: 'x', unknown: 'x', if_nobody: 'x', if_nobody_action: 'wait' } });
    b = await addItem(prisma, FRONT, { ref: `question:${q.id}`, ask_kind: 'answer' }, DAY1);
    await prisma.taskQuestion.update({ where: { id: q.id }, data: { state: 'answered', answer_text: 'Tuesday', answered_at: DAY1 } });
    const polled = await board(DAY1);
    expect(card(polled, `question:${q.id}`)?.finished?.outcome).toBe('source_done');
    const r2 = await actOnItem(prisma, MIKE, card(b, `question:${q.id}`)!.id, { action: 'finish', outcome: 'answered' }, DAY1);
    expect(card(r2.board, `question:${q.id}`)?.finished?.outcome).toBe('answered');
    const row = await prisma.questBoardItem.findFirstOrThrow({ where: { ref_key: `question:${q.id}` } });
    expect(row.state_by).toBe('mike');
    await expect(actOnItem(prisma, MIKE, row.id, { action: 'finish' }, DAY1)).rejects.toMatchObject({ code: 'not_open' });
    await prisma.taskQuestion.delete({ where: { id: q.id } });
  });

  it('a screen holding yesterday\'s board at the same version is never told unchanged', async () => {
    const d1 = await board(DAY1);
    const d2 = await board(DAY2);
    expect(await readBoard(prisma, MIKE_USER_ID, DAY2, d2.version, '2027-01-15')).toEqual({ unchanged: true, version: d2.version, date: '2027-01-15' });
    const stale = await readBoard(prisma, MIKE_USER_ID, DAY2, d2.version, d1.date);
    expect(stale).toMatchObject({ date: '2027-01-15' });
    expect('items' in stale).toBe(true);
    await prisma.questBoardDay.deleteMany({ where: { owner_user_id: MIKE_USER_ID, date: new Date('2027-01-15T00:00:00Z') } });
  });

  it('the next day carries open, Not today and Tomorrow cards (Tomorrow first) and leaves finished ones', async () => {
    // The note was dropped by the last set; adding it again puts it back on, then Mike moves it to tomorrow.
    const b1 = await addItem(prisma, FRONT, { ref: noteN }, DAY1);
    const n = card(b1, noteN)!;
    await actOnItem(prisma, MIKE, n.id, { action: 'tomorrow' }, new Date(DAY1.getTime() + 61_000));
    await addItem(prisma, FRONT, { ref: `task:${taskB}` }, DAY1);
    const b2 = await board(DAY2);
    expect(b2.date).toBe('2027-01-15');
    expect(b2.carried_from).toBe('2027-01-14');
    const refs = mine(b2).map((c) => c.ref_key);
    expect(refs).toEqual([noteN, `task:${taskB}`]);
    const carried = await prisma.questBoardItem.findMany({ where: { day: { date: new Date('2027-01-15T00:00:00Z'), owner_user_id: MIKE_USER_ID } } });
    expect(carried.every((c) => c.added_by === 'carry' || c.added_by === 'rule')).toBe(true);
    expect(carried.find((c) => c.ref_key === noteN)?.label).toBe('Call Dan back');
  });

  it('the summary returns the tiles, today\'s calendar with its meeting link and the free minutes', async () => {
    const s = await loadSummary(prisma, MIKE_USER_ID, DAY1);
    expect(s.date).toBe('2027-01-14');
    expect(s.money).toMatchObject({ href: '/billing' });
    expect(s.pipeline).toMatchObject({ href: '/deals' });
    expect(s.projects).toMatchObject({ href: '/projects' });
    // Other real-database files add and remove Triage cards while this runs, so the exact count is pinned in summary.test.ts.
    expect(s.triage?.href).toBe('/dashboard?view=home&tile=triage');
    expect(Number.isInteger(s.triage?.count)).toBe(true);
    expect(s.triage!.count).toBeGreaterThanOrEqual(0);
    expect(s.calendar?.find((e) => e.id === eventId)).toMatchObject({ title: 'Kickoff call', meet_url: 'https://meet.example.test/abc', all_day: false });
    expect(typeof s.free_minutes).toBe('number');
    expect(s.free_minutes as number).toBeLessThanOrEqual(7 * 60 - 90);
  });

  it('an email card links its thread and the open card that carries a split half of it (task c7bf76df)', async () => {
    const acct = `${tag}@example.test`;
    const subject = `Professional Liability ${tag}`;
    const mk = (thread: string, subj: string, at: string) => ({
      message_id: `<${tag}-${thread}@example.test>`, thread_id: thread, account: acct, from_email: 'ashlei@example.test', subject: subj,
      deep_link: `https://mail.google.com/mail/u/0/#inbox/${thread}`, received_at: new Date(at),
    });
    const old = `${tag}old`;
    const fresh = `${tag}new`;
    await prisma.emailAsk.createMany({ data: [mk(old, subject, '2027-01-10T15:00:00Z'), mk(fresh, `RE: ${subject}`, '2027-01-13T15:00:00Z')] });
    const carrier = await prisma.task.create({
      data: { title: 'Answer Ashlei', client_id: clientId, status: 'not_started', description: JSON.stringify([{ type: 'link', href: `https://mail.google.com/mail/u/?authuser=${acct}#all/${fresh}` }]) },
    });
    const ref = `thread:${acct}:${old}`;
    try {
      const b = await setBoard(prisma, FRONT, { items: [{ ref, label: 'Reply to Ashlei', ask_kind: 'answer' }] }, DAY2);
      const c = card(b, ref)!;
      expect(c.links).toEqual([
        { label: 'The email thread', href: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(acct)}#all/${old}` },
        { label: 'Open the card', href: `/tasks/${carrier.id}` },
      ]);
      expect(c.actions.find((a) => a.id === 'open')?.href).toBe(c.links[0].href);
      expect(c.email).toMatchObject({ from: 'ashlei@example.test', subject, messages: [{ from: 'ashlei@example.test', gist: null }] });
    } finally {
      await prisma.emailAsk.deleteMany({ where: { account: acct } });
      await prisma.task.deleteMany({ where: { id: carrier.id } });
    }
  });
});
