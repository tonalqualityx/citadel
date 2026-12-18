/**
 * The hub against a scratch Postgres (dashboard version C, task 7dd16cd6): the migration's tables, GET /api/hub's read of a
 * stored morning run (cards, today, counts, the New spot with a report), the my-work view, Admin and Emails, the lists, and
 * Mike's taps: Not now three times hands a card to Dox (comment, asked-dox), Wrong on an email dismisses its asks, Undo puts
 * everything back. Skips unless DATABASE_URL names the scratch database. It removes everything it seeds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { DOX_USER_ID } from '@/lib/dox/identity';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import type { RankedUnit } from '@/lib/priority/types';
import { containerRealDates, loadContainer, loadHub, loadList } from '../load';
import { notNow, type HubActor } from '../not-now';
import { undo, wrong } from '../wrong';
import { upsertReport } from '../new-items';
import { closeHandoff, listHandoffs } from '../handoffs';
import { recordDateChanges } from '@/lib/tasks/date-changes';
import { checkTaskAccess, patchTask } from '@/lib/services/task-patch';
import { answerQuestion } from '@/lib/tasks/questions';
import { questionAnswerSchema } from '@/lib/tasks/question-context';
import type { HubContainer, HubDate, HubItem, HubListKey } from '../types';

const NY = 'America/New_York';
const NOW = new Date('2031-03-12T15:00:00Z'); // Wed 11:00 New York
const RUN_DATE = '2031-03-12';
const MIKE: HubActor = { ownerId: MIKE_USER_ID, actor: 'mike', lane: null };
const tag = `hub-${randomUUID().slice(0, 8)}`;
const ACCOUNT = `${tag}@example.test`;

let clientId = '';
let projectId = '';
let taskA = '';
let taskB = '';
let taskNew = '';
let adminTask = '';
let questionId = '';
let runId = '';
const thread = `thread:${ACCOUNT}:t1`;

function unit(position: number, key: string, members: string[], line: Partial<RankedUnit['line']> = {}): RankedUnit {
  const kind = key.startsWith('project:') ? 'project' : key.startsWith('person:') ? 'person' : 'item';
  return {
    rung: 'client_waiting', tier: null, shifted_index: 0, sort_key: [], position, why: [],
    line: {
      unit_key: key, kind, title: `Unit ${position}`, client_id: null, project_id: kind === 'project' ? key.slice(8) : null, site_id: null,
      money: { amount: null, basis: 'none', at_finish: false }, still: { since: null, days: 0, basis: 'movement' },
      waits_on: { who: 'mike', name: null, since: null },
      move: { ref: members[0], text: `Next on unit ${position}`, ask_kind: 'do', minutes: 20, minutes_basis: 'estimate', real_action: true },
      members, checked_at: NOW.toISOString(), ...line,
    },
  };
}

async function cleanHub() {
  await prisma.hubItemState.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubEvent.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubHandoff.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubNewItem.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubSettings.deleteMany({ where: { user_id: MIKE_USER_ID } });
}

describe.skipIf(!SCRATCH)('the hub (real database)', () => {
  beforeAll(async () => {
    await cleanHub();
    const client = await prisma.client.create({ data: { name: `Hub ${tag} Co`, type: 'direct', status: 'active' } });
    clientId = client.id;
    const project = await prisma.project.create({ data: { name: `Hub ${tag} rebuild`, client_id: client.id, status: 'in_progress' } });
    projectId = project.id;
    taskA = (await prisma.task.create({ data: { title: 'Approve the homepage copy', client_id: client.id, project_id: project.id, assignee_id: MIKE_USER_ID, status: 'not_started', estimated_minutes: 30 } })).id;
    taskB = (await prisma.task.create({ data: { title: 'Pick the hero photo', client_id: client.id, project_id: project.id, assignee_id: MIKE_USER_ID, status: 'not_started' } })).id;
    await prisma.task.create({ data: { title: 'Build the contact form', client_id: client.id, project_id: project.id, status: 'done' } });
    taskNew = (await prisma.task.create({ data: { title: 'Sign the hosting renewal', assignee_id: MIKE_USER_ID, status: 'not_started', created_at: new Date('2031-03-11T15:00:00Z') } })).id;
    adminTask = (await prisma.task.create({ data: { title: 'File the quarterly sales tax', assignee_id: MIKE_USER_ID, status: 'not_started', tags: ['business-admin'] } })).id;
    questionId = (
      await prisma.taskQuestion.create({
        data: {
          project_id: project.id, question: 'Which launch week?', what_it_is: 'x', sources: [], checked: 'x', unknown: 'x',
          options: [{ id: 'a', label: 'March', consequence: 'x' }, { id: 'b', label: 'April', consequence: 'y' }], if_nobody: 'x', if_nobody_action: 'go_with_recommendation',
        },
      })
    ).id;
    for (const [i, subject] of ['Homepage notes', 'Re: Homepage notes'].entries()) {
      await prisma.emailAsk.create({
        data: { message_id: `${tag}-m${i}`, thread_id: 't1', account: ACCOUNT, from_name: 'Dana Client', from_email: `dana@${tag}.example.test`, subject, gist: 'She sent notes on the homepage.', client_id: client.id, project_id: project.id, deep_link: 'https://mail.example.test/t1', received_at: new Date(`2031-03-1${i}T12:00:00Z`) },
      });
    }
    const units = [
      unit(0, `project:${projectId}`, [`task:${taskA}`, thread, `task:${taskB}`], { client_id: clientId, title: `Hub ${tag} rebuild` }),
      unit(1, `item:task:${adminTask}`, [`task:${adminTask}`], { title: 'File the quarterly sales tax' }),
    ];
    runId = (
      await prisma.priorityRun.create({
        data: {
          owner_user_id: MIKE_USER_ID, date: new Date(`${RUN_DATE}T00:00:00.000Z`), kind: 'morning', ruleset: 'test', built_at: new Date('2031-03-12T09:00:00Z'),
          units: units as never, groups: [{ key: 'now', label: 'Now', unit_keys: [] }, { key: 'today', label: 'Today', unit_keys: units.map((u) => u.line.unit_key) }] as never,
          day: {} as never, counts: { waiting_on_others: 4, moving_without_you: 2, held_for_admin_day: 0 } as never,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (!SCRATCH) return;
    await cleanHub();
    await prisma.priorityRun.deleteMany({ where: { id: runId } });
    await prisma.emailAsk.deleteMany({ where: { account: ACCOUNT } });
    await prisma.comment.deleteMany({ where: { task: { project_id: projectId } } });
    await prisma.taskQuestion.deleteMany({ where: { project_id: projectId } });
    await prisma.task.deleteMany({ where: { OR: [{ project_id: projectId }, { id: { in: [taskNew, adminTask] } }] } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
  });

  it('reads the stored run into cards, today, counts, the rest line and the New spot', async () => {
    await upsertReport(prisma, MIKE_USER_ID, { kind: 'report', slug: `${tag}-r`, title: 'Ads options', url: 'https://reports.becomeindelible.com/x/', mike_task_ids: [taskNew], sent_at: '2031-03-01T12:00:00Z' });
    const s = await loadHub(prisma, MIKE_USER_ID, NOW);
    expect(s.run?.id).toBe(runId);
    expect(s.timezone).toBe(NY);
    const project = s.containers.find((c) => c.key === `c:project:${projectId}`)!;
    expect(project).toMatchObject({ kind: 'project', group: 'today', order: 0, done: { done: 1, total: 3 }, inside: { tasks: 2, questions: 0, emails: 1 } });
    expect(project.move?.text).toBe('Next on unit 0');
    expect(s.containers.find((c) => c.key === 'c:admin')).toMatchObject({ group: 'today', item_refs: [`task:${adminTask}`] });
    expect(s.containers.find((c) => c.key === 'c:emails')?.item_refs).toEqual([thread]);
    expect(s.counts.map((c) => c.key)).toEqual(['ready_to_invoice', 'owed', 'sales', 'projects', 'agents']);
    expect(s.rest).toEqual({ waiting_on_others: 4, moving_without_you: 2, held_for_admin_day: 0, put_off: 0 });
    // New: the task made after new_from (two days before the first load), and the report page whatever its date.
    expect(s.fresh.map((f) => f.ref)).toEqual(expect.arrayContaining([`task:${taskNew}`, `report:${tag}-r`]));
    expect(s.fresh.find((f) => f.ref === `task:${adminTask}`)).toBeUndefined();
    expect(s.next_day_label).toBe('Thu, Mar 13');
  });

  it('the my-work view lists his ready tasks, the open questions and the emails, with the answer route', async () => {
    const v = await loadContainer(prisma, MIKE_USER_ID, `c:project:${projectId}`, NOW);
    expect(v.sections.map((s) => [s.key, s.item_refs])).toEqual([
      ['ready', [`task:${taskA}`, `task:${taskB}`]],
      ['questions', [`question:${questionId}`]],
      ['emails', [thread]],
    ]);
    const q = v.items.find((i) => i.ref === `question:${questionId}`)!;
    expect(q.answer_route).toBe(`/api/projects/${projectId}/questions/${questionId}/answer`);
    expect(q.answer_version).not.toBeNull();
    expect(q.options).toEqual([{ id: 'a', label: 'March' }, { id: 'b', label: 'April' }]);
    const email = v.items.find((i) => i.ref === thread)!;
    expect(email).toMatchObject({ type: 'email', from: 'Dana Client', received: 'Mar 11', thread_url: 'https://mail.example.test/t1' });
    expect(JSON.stringify(v)).not.toContain(`dana@${tag}`);
    const admin = await loadContainer(prisma, MIKE_USER_ID, 'c:admin', NOW);
    expect(admin.sections[0]).toMatchObject({ key: 'other', title: 'Other admin' });
  });

  it('the lists: client projects, active projects and the whole New spot', async () => {
    expect((await loadList(prisma, MIKE_USER_ID, 'clientproject', NOW)).containers.map((c) => c.key)).toEqual([`c:project:${projectId}`]);
    const projects = await loadList(prisma, MIKE_USER_ID, 'projects', NOW);
    expect(projects.projects?.find((p) => p.id === projectId)).toMatchObject({ stage: 'In progress', hub_url: `/hub/project/${projectId}` });
    expect((await loadList(prisma, MIKE_USER_ID, 'new', NOW)).fresh?.length).toBeGreaterThanOrEqual(2);
  });

  it('Not now hides a key until its return; the third hands it to Dox with a comment; Undo voids it', async () => {
    const key = `task:${taskB}`;
    const one = await notNow(prisma, MIKE, { keys: [key], reasons: ['too_big'] }, NOW, NY);
    expect(one.results[0]).toMatchObject({ bumps: 1, return_at: '2031-03-13T09:00:00.000Z', handed_to_dox: false });
    let s = await loadHub(prisma, MIKE_USER_ID, NOW);
    expect(s.containers.find((c) => c.key === `c:project:${projectId}`)?.item_refs).not.toContain(key);
    expect(s.rest.put_off).toBe(1);
    // The next morning's run holds the same unit; the key is back once its return has passed.
    const base = await prisma.priorityRun.findUniqueOrThrow({ where: { id: runId } });
    const next = await prisma.priorityRun.create({ data: { owner_user_id: MIKE_USER_ID, date: new Date('2031-03-13T00:00:00.000Z'), kind: 'morning', ruleset: 'test', built_at: new Date('2031-03-13T09:00:00Z'), units: base.units as never, groups: base.groups as never, day: {} as never, counts: base.counts as never } });
    s = await loadHub(prisma, MIKE_USER_ID, new Date('2031-03-13T10:00:00Z'));
    await prisma.priorityRun.delete({ where: { id: next.id } });
    expect(s.containers.find((c) => c.key === `c:project:${projectId}`)?.item_refs).toContain(key);

    await notNow(prisma, MIKE, { keys: [key], reasons: ['wrong_day'] }, NOW, NY);
    const three = await notNow(prisma, MIKE, { keys: [key], note: 'Someone else should pick it' }, NOW, NY);
    expect(three.results[0]).toMatchObject({ bumps: 3, handed_to_dox: true });
    const [h] = await listHandoffs(prisma, { state: 'open' });
    expect(h).toMatchObject({ key, kind: 'third_not_now', task_id: taskB, project_id: projectId, reasons: ['too_big', 'wrong_day'] });
    const comment = await prisma.comment.findFirst({ where: { task_id: taskB }, orderBy: { created_at: 'desc' } });
    expect(comment?.content).toMatch(/^@Dox Mike put this off three times\./);
    expect(comment?.mentioned_user_ids).toEqual([DOX_USER_ID]);
    expect((await prisma.task.findUnique({ where: { id: taskB } }))?.tags).toContain('asked-dox');

    await undo(prisma, MIKE, three.event_ids, NOW);
    expect((await prisma.hubHandoff.findUnique({ where: { id: h.id } }))?.state).toBe('void');
    expect((await prisma.hubItemState.findFirst({ where: { user_id: MIKE_USER_ID, key } }))?.bumps).toBe(2);
    const last = await prisma.comment.findFirst({ where: { task_id: taskB }, orderBy: { created_at: 'desc' } });
    expect(last?.content).toBe('Mike undid this. Nothing to do. ~ Bast');
    expect(last?.mentioned_user_ids).toEqual([]);
  });

  it('a handoff Dox closes frees the hold', async () => {
    const key = `task:${taskA}`;
    for (let i = 0; i < 3; i++) await notNow(prisma, MIKE, { keys: [key] }, NOW, NY);
    const [h] = (await listHandoffs(prisma, { state: 'open' })).filter((x) => x.key === key);
    await closeHandoff(prisma, h.id, { outcome: 'kept', outcome_note: 'Still his' }, { actor: 'dox', lane: 'dox' }, NOW);
    expect((await prisma.hubItemState.findFirst({ where: { user_id: MIKE_USER_ID, key } }))?.return_at).toBeNull();
    await expect(closeHandoff(prisma, h.id, { outcome: 'kept' }, { actor: 'dox', lane: 'dox' }, NOW)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('Wrong on an email dismisses its open asks with a training note, in both places at once; Undo reopens them', async () => {
    const out = await wrong(prisma, MIKE, { keys: [thread], reason: 'not_mine', note: 'Sabeen has it' }, NOW);
    expect(out.results[0]).toMatchObject({ handoff_id: null, closed: true });
    const asks = await prisma.emailAsk.findMany({ where: { account: ACCOUNT } });
    expect(asks.every((a) => a.state === 'dismissed' && a.closed_by === 'mike' && a.training_note === 'Not for Mike: Not mine. Sabeen has it')).toBe(true);
    const s = await loadHub(prisma, MIKE_USER_ID, NOW);
    expect(s.containers.find((c) => c.key === 'c:emails')).toBeUndefined();
    await undo(prisma, MIKE, out.event_ids, NOW);
    expect((await prisma.emailAsk.findMany({ where: { account: ACCOUNT } })).every((a) => a.state === 'open')).toBe(true);
  });

  it('a New spot Not now only clears the row; the report leaves when his task closes', async () => {
    await notNow(prisma, MIKE, { keys: [`task:${taskNew}`], scope: 'new' }, NOW, NY);
    let s = await loadHub(prisma, MIKE_USER_ID, NOW);
    expect(s.fresh.map((f) => f.ref)).not.toContain(`task:${taskNew}`);
    expect((await prisma.hubItemState.findFirst({ where: { user_id: MIKE_USER_ID, key: `task:${taskNew}` } }))?.bumps).toBe(0);
    await prisma.task.update({ where: { id: taskNew }, data: { status: 'done' } });
    s = await loadHub(prisma, MIKE_USER_ID, NOW);
    expect(s.fresh.map((f) => f.ref)).not.toContain(`report:${tag}-r`);
  });

  it('a whole-card Not now is capped by the date the card shows, even while the card is put off', async () => {
    const key = `c:project:${projectId}`;
    await prisma.task.update({ where: { id: taskA }, data: { hard_due_at: new Date('2031-03-14T16:00:00Z'), hard_due_source: 'Client email, Mar 10' } });
    try {
      const first = await notNow(prisma, MIKE, { keys: [key] }, NOW, NY, await containerRealDates(prisma, MIKE_USER_ID, [key], NOW));
      expect(first.results[0].return_at).toBe('2031-03-13T09:00:00.000Z'); // Thu 05:00 New York, the business day before Fri
      // put off now, so the card is hidden: its date still caps the second bump, which would otherwise run to Mon
      const dates = await containerRealDates(prisma, MIKE_USER_ID, [key], NOW);
      expect(dates[key]?.toISOString()).toBe('2031-03-14T16:00:00.000Z');
      const second = await notNow(prisma, MIKE, { keys: [key] }, NOW, NY, dates);
      expect(second.results[0]).toMatchObject({ bumps: 2, return_at: '2031-03-13T09:00:00.000Z', held_by_date: true });
    } finally {
      await prisma.task.update({ where: { id: taskA }, data: { hard_due_at: null, hard_due_source: null } });
    }
  });

  // Step 2 (task 066d4fd5, spec 7.6): a card's own question leaves with it; the project's question stays on the project's card.
  it('closing a card takes its own question off the project card and keeps the project question there', async () => {
    const card = (await prisma.task.create({ data: { title: 'Choose the menu order', client_id: clientId, project_id: projectId, assignee_id: MIKE_USER_ID, status: 'in_progress' } })).id;
    const own = (await prisma.taskQuestion.create({ data: { task_id: card, question: 'Drinks before food?', what_it_is: 'x', sources: [], checked: 'x', unknown: 'x', if_nobody: 'x', if_nobody_action: 'wait' } })).id;
    const questions = async () => (await loadContainer(prisma, MIKE_USER_ID, `c:project:${projectId}`, NOW)).sections.find((x) => x.key === 'questions')?.item_refs ?? [];
    expect(await questions()).toEqual(expect.arrayContaining([`question:${questionId}`, `question:${own}`]));
    const actor = await prisma.user.findUniqueOrThrow({ where: { id: MIKE_USER_ID } });
    const out = await patchTask({ actor: { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session', name: actor.name } as never, id: card, body: { status: 'done' } });
    expect(out.ok).toBe(true);
    expect((await prisma.taskQuestion.findUniqueOrThrow({ where: { id: own } })).state).toBe('withdrawn');
    expect((await prisma.taskQuestion.findUniqueOrThrow({ where: { id: questionId } })).state).toBe('open');
    const after = await questions();
    expect(after).toContain(`question:${questionId}`);
    expect(after).not.toContain(`question:${own}`);
    await prisma.taskQuestion.deleteMany({ where: { id: own } });
  });

  // Task 2fa90cb1: Mike tapped In scope on a question whose card had been dropped and nothing was recorded. The screen sent no
  // version for a card question, which the answer route requires. The tap now carries it, records on the closed card, and a
  // question of his left open on a closed card no longer shows.
  it('a tap on a card question records the answer even after its card was dropped, and the question leaves the screen', async () => {
    const card = (await prisma.task.create({ data: { title: 'Ticker scope', client_id: clientId, project_id: projectId, assignee_id: MIKE_USER_ID, status: 'in_progress' } })).id;
    const qid = (await prisma.taskQuestion.create({
      data: { task_id: card, question: 'Is the ticker inside the SOW?', what_it_is: 'x', sources: [], checked: 'x', unknown: 'x', if_nobody: 'x', if_nobody_action: 'wait', options: [{ id: 'in_scope', label: 'In scope', consequence: 'x' }, { id: 'quote', label: 'Extra, quote it', consequence: 'x' }] as never },
    })).id;
    try {
      const shown = await loadContainer(prisma, MIKE_USER_ID, `c:project:${projectId}`, NOW);
      const item = shown.items.find((i) => i.ref === `question:${qid}`)!;
      expect(item.answer_route).toBe(`/api/tasks/${card}/questions/${qid}/answer`);
      expect(item.answer_version).not.toBeNull();
      // Dropped by a path that never ran the close (the ticker question's card was dropped before step 2 shipped).
      await prisma.task.update({ where: { id: card }, data: { status: 'abandoned' } });
      expect(questionAnswerSchema.safeParse({ option_id: 'in_scope' }).success).toBe(false); // the old tap: refused before it reached the question
      const auth = { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session' } as never;
      const out = await answerQuestion(await checkTaskAccess(card, auth), qid, auth, questionAnswerSchema.parse({ option_id: 'in_scope', version: item.answer_version }));
      expect(out).toBeTruthy();
      const row = await prisma.taskQuestion.findUniqueOrThrow({ where: { id: qid } });
      expect(row).toMatchObject({ state: 'answered', answer_option_id: 'in_scope' });
      // An open question of his on a closed card is off the screen even when nobody closed it.
      await prisma.taskQuestion.update({ where: { id: qid }, data: { state: 'open', answer_option_id: null } });
      const after = await loadContainer(prisma, MIKE_USER_ID, `c:project:${projectId}`, NOW);
      expect(after.sections.flatMap((x) => x.item_refs)).not.toContain(`question:${qid}`);
    } finally {
      await prisma.comment.deleteMany({ where: { task_id: card } });
      await prisma.taskQuestion.deleteMany({ where: { id: qid } });
      await prisma.task.deleteMany({ where: { id: card } });
    }
  });

  // Step 2 (task 066d4fd5, spec 7.5): every card and every row on every screen shows a date only when someone outside gave it.
  it('real dates only: every card and row on every screen shows a date only from an outside source', async () => {
    const day = new Date('2031-03-20T15:00:00Z');
    const ids: { tasks: string[]; projects: string[]; questions: string[] } = { tasks: [], projects: [], questions: [] };
    const mkProject = async (name: string, target: string | null, source: { kind: 'deal' | 'sow' | 'client_email' | 'mike' | 'plan'; label: string } | null) => {
      const p = await prisma.project.create({ data: { name: `Hub ${tag} ${name}`, client_id: clientId, status: 'in_progress', target_date: target ? new Date(`${target}T00:00:00.000Z`) : null } });
      ids.projects.push(p.id);
      const setup = await prisma.task.create({ data: { title: `${name} setup`, project_id: p.id, triage_kind: 'project_setup', status: 'done' } });
      ids.tasks.push(setup.id);
      if (target && source) await recordDateChanges(prisma, p.id, [{ field: 'target_date', from: null, to: target }], { by: 'Dox', userId: DOX_USER_ID, lane: 'dox' }, source);
      return p.id;
    };
    const mkTask = async (title: string, projectId: string | null, data: Record<string, unknown> = {}) => {
      const t = await prisma.task.create({ data: { title, client_id: clientId, project_id: projectId, assignee_id: MIKE_USER_ID, status: 'not_started', ...data } as never });
      ids.tasks.push(t.id);
      return t.id;
    };
    const HARD = new Date('2031-03-27T16:00:00Z');
    const planP = await mkProject('plan dated', '2031-04-01', { kind: 'plan', label: 'The plan' });
    const sowP = await mkProject('sow dated', '2031-04-02', { kind: 'sow', label: 'The signed SOW' });
    const bareP = await mkProject('no source', '2031-04-03', null);
    const dueOnly = await mkTask('Only an internal due date', planP, { due_date: new Date('2031-03-21T00:00:00Z') });
    const hard = await mkTask('Renewal the client named', planP, { hard_due_at: HARD, hard_due_source: 'Client email, Mar 18' });
    const noSource = await mkTask('Hard date with no source', planP, { hard_due_at: new Date('2031-03-22T16:00:00Z') });
    const sowTask = await mkTask('Pages for the SOW launch', sowP, { due_date: new Date('2031-03-24T00:00:00Z') });
    const bareTask = await mkTask('Undated project work', bareP);
    const loose = await mkTask('A loose task with a due date', null, { due_date: new Date('2031-03-23T00:00:00Z') });
    const qHard = (await prisma.taskQuestion.create({ data: { task_id: hard, question: 'Renew for one year or two?', what_it_is: 'x', sources: [], checked: 'x', unknown: 'x', if_nobody: 'x', if_nobody_action: 'wait' } })).id;
    const qPlain = (await prisma.taskQuestion.create({ data: { task_id: dueOnly, question: 'Keep the old date?', what_it_is: 'x', sources: [], checked: 'x', unknown: 'x', if_nobody: 'x', if_nobody_action: 'wait' } })).id;
    ids.questions.push(qHard, qPlain);
    const units = [
      unit(0, `project:${planP}`, [`task:${dueOnly}`, `task:${hard}`, `task:${noSource}`, `question:${qHard}`, `question:${qPlain}`], { client_id: clientId }),
      unit(1, `project:${sowP}`, [`task:${sowTask}`], { client_id: clientId }),
      unit(2, `project:${bareP}`, [`task:${bareTask}`], { client_id: clientId }),
      unit(3, `item:task:${loose}`, [`task:${loose}`], { client_id: clientId }),
    ];
    const run = await prisma.priorityRun.create({
      data: {
        owner_user_id: MIKE_USER_ID, date: new Date('2031-03-20T00:00:00.000Z'), kind: 'morning', ruleset: 'test', built_at: new Date('2031-03-20T09:00:00Z'),
        units: units as never, groups: [{ key: 'now', label: 'Now', unit_keys: [] }, { key: 'today', label: 'Today', unit_keys: units.map((u) => u.line.unit_key) }] as never,
        day: {} as never, counts: { waiting_on_others: 0, moving_without_you: 0, held_for_admin_day: 0 } as never,
      },
    });
    try {
      const hardDate: HubDate = { at: HARD.toISOString(), label: 'Mar 27', source: 'Client email, Mar 18' };
      const sowDate: HubDate = { at: '2031-04-02T00:00:00.000Z', label: 'Apr 2', source: 'The signed SOW' };
      const allowed = [hardDate, sowDate].map((d) => JSON.stringify(d));
      const seen: { where: string; date: HubDate | null }[] = [];
      const note = (where: string, c: { date: HubDate | null }) => seen.push({ where, date: c.date });

      // The main screen, every card's own screen, and every list.
      const main = await loadHub(prisma, MIKE_USER_ID, day);
      expect(main.run?.id).toBe(run.id);
      main.containers.forEach((c: HubContainer) => note(`main ${c.key}`, c));
      for (const c of main.containers) {
        const v = await loadContainer(prisma, MIKE_USER_ID, c.key, day);
        note(`open ${c.key}`, v.container);
        v.items.forEach((i: HubItem) => note(`open ${c.key} ${i.ref}`, i));
      }
      const lists: HubListKey[] = ['deal', 'clientproject', 'client', 'own', 'emails', 'admin', 'money', 'incident', 'projects', 'new'];
      for (const k of lists) (await loadList(prisma, MIKE_USER_ID, k, day)).containers.forEach((c: HubContainer) => note(`list ${k} ${c.key}`, c));

      // Every date shown anywhere is one an outside party gave, with its source.
      for (const s of seen) if (s.date) expect(allowed, s.where).toContain(JSON.stringify(s.date));

      const card = (key: string) => main.containers.find((c) => c.key === key);
      expect(card(`c:project:${planP}`)?.date).toEqual(hardDate); // the plan date never shows; the client's date on a task does
      expect(card(`c:project:${sowP}`)?.date).toEqual(sowDate); // the SOW date shows; the task's internal due date does not
      expect(card(`c:project:${bareP}`)?.date).toBeNull(); // a target with no recorded source
      const looseCard = main.containers.find((c) => c.item_refs.includes(`task:${loose}`));
      expect(looseCard?.date).toBeNull(); // due_date alone never shows
      const rows = (await loadContainer(prisma, MIKE_USER_ID, `c:project:${planP}`, day)).items;
      const row = (ref: string) => rows.find((i) => i.ref === ref);
      expect(row(`task:${hard}`)?.date).toEqual(hardDate);
      expect(row(`question:${qHard}`)?.date).toEqual(hardDate);
      expect(row(`task:${dueOnly}`)?.date ?? null).toBeNull();
      expect(row(`task:${noSource}`)?.date ?? null).toBeNull();
      expect(row(`question:${qPlain}`)?.date ?? null).toBeNull();
      expect(seen.filter((s) => s.date).length).toBeGreaterThan(0);
    } finally {
      await prisma.priorityRun.delete({ where: { id: run.id } });
      await prisma.taskQuestion.deleteMany({ where: { id: { in: ids.questions } } });
      await prisma.triageChange.deleteMany({ where: { task_id: { in: ids.tasks } } });
      await prisma.task.deleteMany({ where: { id: { in: ids.tasks } } });
      await prisma.project.deleteMany({ where: { id: { in: ids.projects } } });
    }
  });
});
