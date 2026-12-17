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
});
