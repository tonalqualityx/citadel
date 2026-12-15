/**
 * The order check trigger on a real database (project order check, spec 4.3, 4.4 and 10.5; task 52884972). Runs only against a scratch
 * Postgres (DATABASE_URL containing "scratch"). Every `how`, the four settlements Citadel makes on the spot, which `_TaskDependencies` column is
 * the blocker, a raw SQL abandon, a single and a bulk delete with a waiting dependent, a done card awaiting approval that leaves, and the SQL
 * satisfaction rule pinned to isBlockerSatisfied. Then the write paths of the routes (their raw queries) on the same database. A card put back into Triage writes how `triaged`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { isBlockerSatisfied } from '@/lib/services/dependencies';
import { createOwedRow, recordResult, settleSetup } from '@/lib/order-checks/write';

describe.skipIf(!SCRATCH)('order_check_membership trigger (real database)', () => {
  const tag = `oc-${crypto.randomBytes(3).toString('hex')}`;
  let clientId = '';
  let P = '';
  let Q = '';
  let doneProject = '';
  const taskIds: string[] = [];
  const by = { userId: '', lane: null as string | null };

  async function mk(data: Record<string, unknown> = {}) {
    const t = await prisma.task.create({ data: { title: `${tag} ${taskIds.length + 1}`, status: 'not_started', priority: 3, tags: [tag], ...data } });
    taskIds.push(t.id);
    return t;
  }
  const rows = (taskId: string) => prisma.orderCheck.findMany({ where: { task_id: taskId }, orderBy: { owed_at: 'asc' } });
  const project = (status: string, name: string) =>
    prisma.project.create({ data: { name: `${tag} ${name}`, client_id: clientId, status: status as 'in_progress', type: 'project' } });

  beforeAll(async () => {
    const client = await prisma.client.create({ data: { name: `${tag} client` } });
    clientId = client.id;
    P = (await project('in_progress', 'P')).id;
    Q = (await project('ready', 'Q')).id;
    doneProject = (await project('done', 'done')).id;
    const user = await prisma.user.findFirst({ select: { id: true } });
    by.userId = user!.id;
  });

  afterAll(async () => {
    await prisma.orderCheck.deleteMany({ where: { project_id: { in: [P, Q, doneProject] } } });
    await prisma.orderCheck.deleteMany({ where: { task_id: { in: taskIds } } });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
    await prisma.project.deleteMany({ where: { id: { in: [P, Q, doneProject] } } });
    await prisma.client.deleteMany({ where: { id: clientId } });
  });

  it('the first open task on a project is settled at once: nothing to order it against', async () => {
    const a = await mk({ project_id: Q });
    const [r] = await rows(a.id);
    expect(r).toMatchObject({ change: 'joined', how: 'created', state: 'checked', outcome: 'no_change', checked_lane: 'citadel', checked_by_id: null });
    expect(r.reason).toBe('No other open task on the project, so there is nothing to order it against.');
  });

  it('a task created on a project with other open work owes a check', async () => {
    await mk({ project_id: P });
    const b = await mk({ project_id: P });
    const [r] = await rows(b.id);
    expect(r).toMatchObject({ change: 'joined', how: 'created', state: 'owed', project_id: P, outcome: null });
  });

  it('every way of joining: moved on, released from Triage, reopened, restored', async () => {
    const moved = await mk();
    await prisma.task.update({ where: { id: moved.id }, data: { project_id: P } });
    const triage = await mk({ project_id: P, status: 'triage' });
    expect(await rows(triage.id)).toHaveLength(0);
    await prisma.task.update({ where: { id: triage.id }, data: { status: 'not_started' } });
    const gone = await mk({ project_id: P, status: 'abandoned' });
    await prisma.task.update({ where: { id: gone.id }, data: { status: 'not_started' } });
    const deleted = await mk({ project_id: P, is_deleted: true });
    await prisma.task.update({ where: { id: deleted.id }, data: { is_deleted: false } });
    expect((await rows(moved.id)).map((r) => r.how)).toEqual(['moved_on']);
    expect((await rows(triage.id)).map((r) => r.how)).toEqual(['released']);
    expect((await rows(gone.id)).map((r) => r.how)).toEqual(['reopened']);
    expect((await rows(deleted.id)).map((r) => r.how)).toEqual(['undeleted']);
  });

  it('a card put back into Triage leaves the project as triaged', async () => {
    const t = await mk({ project_id: P });
    await prisma.task.update({ where: { id: t.id }, data: { status: 'triage' } });
    expect((await rows(t.id)).find((r) => r.change === 'left')).toMatchObject({ how: 'triaged' });
  });

  it('a task that joins already done owes nothing, and a done or deleted project owes nothing', async () => {
    const done = await mk({ project_id: P, status: 'done' });
    const onDone = await mk({ project_id: doneProject });
    expect(await rows(done.id)).toHaveLength(0);
    expect(await rows(onDone.id)).toHaveLength(0);
  });

  it('a move from P to Q is a leave of P and a join of Q; the owed join of P becomes void', async () => {
    const c = await mk({ project_id: P });
    await prisma.task.update({ where: { id: c.id }, data: { project_id: Q } });
    const r = await rows(c.id);
    const joinedP = r.find((x) => x.project_id === P && x.change === 'joined')!;
    const leftP = r.find((x) => x.project_id === P && x.change === 'left')!;
    const joinedQ = r.find((x) => x.project_id === Q && x.change === 'joined')!;
    expect(joinedP).toMatchObject({ state: 'void', reason: 'Left the project before its order was checked.', checked_lane: 'citadel' });
    expect(leftP).toMatchObject({ how: 'moved_off', state: 'checked', outcome: 'no_change' });
    expect(leftP.reason).toBe('Nothing open was still waiting on it, so no other task\'s order changes.');
    expect(joinedQ.how).toBe('moved_on');
  });

  it('"_TaskDependencies": A is the task that waits, B its blocker; an abandon records the dependents and blockers', async () => {
    const blocker = await mk({ project_id: P });
    const card = await mk({ project_id: P, blocked_by: { connect: { id: blocker.id } } });
    const waiter = await mk({ project_id: P, status: 'blocked', blocked_by: { connect: { id: card.id } } });
    const [edge] = await prisma.$queryRaw<Array<{ A: string; B: string }>>`SELECT "A"::text AS "A", "B"::text AS "B" FROM "_TaskDependencies" WHERE "A" = ${waiter.id}::uuid`;
    expect(edge).toEqual({ A: waiter.id, B: card.id });
    await prisma.task.update({ where: { id: card.id }, data: { status: 'abandoned' } });
    const left = (await rows(card.id)).find((r) => r.change === 'left')!;
    expect(left).toMatchObject({ how: 'abandoned', state: 'owed', dependents: [waiter.id], blockers: [blocker.id] });
  });

  it('a raw SQL abandon is noticed too', async () => {
    const card = await mk({ project_id: P });
    await mk({ project_id: P, blocked_by: { connect: { id: card.id } } });
    await prisma.$executeRaw`UPDATE tasks SET status = 'abandoned' WHERE id = ${card.id}::uuid`;
    expect((await rows(card.id)).find((r) => r.change === 'left')).toMatchObject({ how: 'abandoned', state: 'owed' });
  });

  it('a single delete and a bulk delete with a waiting dependent each owe a check', async () => {
    const one = await mk({ project_id: P });
    const w1 = await mk({ project_id: P, blocked_by: { connect: { id: one.id } } });
    await prisma.task.update({ where: { id: one.id }, data: { is_deleted: true } });
    const two = await mk({ project_id: P });
    const three = await mk({ project_id: P });
    const w2 = await mk({ project_id: P, blocked_by: { connect: [{ id: two.id }, { id: three.id }] } });
    await prisma.task.updateMany({ where: { id: { in: [two.id, three.id] } }, data: { is_deleted: true } });
    expect((await rows(one.id)).find((r) => r.change === 'left')).toMatchObject({ how: 'deleted', state: 'owed', dependents: [w1.id] });
    for (const id of [two.id, three.id]) {
      expect((await rows(id)).find((r) => r.change === 'left')).toMatchObject({ how: 'deleted', state: 'owed', dependents: [w2.id] });
    }
  });

  it('a card finished before its order was checked is settled; one awaiting approval is not', async () => {
    const a = await mk({ project_id: P });
    await prisma.task.update({ where: { id: a.id }, data: { status: 'done' } });
    expect((await rows(a.id))[0]).toMatchObject({ state: 'checked', outcome: 'no_change', reason: 'Finished before its order was checked; anything still open already comes after it.' });
    const b = await mk({ project_id: P, needs_review: true });
    await prisma.task.update({ where: { id: b.id }, data: { status: 'done' } });
    expect((await rows(b.id))[0].state).toBe('owed');
  });

  it('a done card awaiting approval that leaves still owes a check; an approved one is settled', async () => {
    const pending = await mk({ project_id: P, status: 'done', needs_review: true, approved: false });
    const wp = await mk({ project_id: P, blocked_by: { connect: { id: pending.id } } });
    await prisma.task.update({ where: { id: pending.id }, data: { project_id: null } });
    expect((await rows(pending.id)).find((r) => r.change === 'left')).toMatchObject({ how: 'moved_off', state: 'owed', dependents: [wp.id] });
    const approved = await mk({ project_id: P, status: 'done', needs_review: true, approved: true });
    await mk({ project_id: P, blocked_by: { connect: { id: approved.id } } });
    await prisma.task.update({ where: { id: approved.id }, data: { project_id: null } });
    expect((await rows(approved.id)).find((r) => r.change === 'left')).toMatchObject({ state: 'checked', outcome: 'no_change', dependents: [] });
  });

  it('the SQL satisfaction rule gives the same answers as isBlockerSatisfied', async () => {
    const ordering = await prisma.project.create({ data: { name: `${tag} ordering`, client_id: clientId, status: 'in_progress', dependencies_ordering_only: true } });
    try {
      for (const status of ['done', 'in_progress', 'abandoned']) {
        for (const needs_review of [false, true]) {
          for (const approved of [false, true]) {
            for (const proj of [null, P, ordering.id]) {
              const [{ sat }] = await prisma.$queryRaw<Array<{ sat: boolean }>>`SELECT order_check_satisfied(${status}::text, ${needs_review}, ${approved}, ${proj}::uuid) AS sat`;
              const ts = isBlockerSatisfied({ status, needs_review, approved, project: proj ? { dependencies_ordering_only: proj === ordering.id } : null });
              expect(sat, `${status} review=${needs_review} approved=${approved} project=${proj}`).toBe(ts);
            }
          }
        }
      }
    } finally {
      await prisma.project.delete({ where: { id: ordering.id } });
    }
  });

  it('the result write runs on the database: edges applied, the waiting task blocked, rows settled; a deleted card\'s edge can be removed', async () => {
    const report = await mk({ project_id: P, title: `${tag} Draft the write-up` });
    const newCard = await mk({ project_id: P });
    const owed = (await rows(newCard.id))[0];
    const out = await recordResult(
      { check_ids: [owed.id], edges_add: [{ blocker_id: newCard.id, blocked_id: report.id, why: 'J1' }], edges_remove: [], reason: 'The write-up waits on the new card, because it describes that work.' },
      by,
    );
    expect(out.checks[0]).toMatchObject({ state: 'checked', outcome: 'changed', after: { [report.id]: [newCard.id], [newCard.id]: [] } });
    expect((await prisma.task.findUnique({ where: { id: report.id } }))!.status).toBe('blocked');

    // The new card is deleted: its left row lists the report; removing the edge to the deleted card releases the report.
    await prisma.task.update({ where: { id: newCard.id }, data: { is_deleted: true } });
    const left = (await rows(newCard.id)).find((r) => r.change === 'left')!;
    expect(left).toMatchObject({ state: 'owed', dependents: [report.id] });
    await recordResult(
      { check_ids: [left.id], edges_add: [], edges_remove: [{ blocker_id: newCard.id, blocked_id: report.id }], reason: 'The card the write-up waited on was deleted, so it waits on nothing now.' },
      by,
    );
    expect((await prisma.task.findUnique({ where: { id: report.id } }))!.status).toBe('not_started');
  });

  it('removing an edge does not release a task whose other blocker is done but awaits its required approval', async () => {
    const pending = await mk({ project_id: P, status: 'done', needs_review: true, approved: false });
    const gone = await mk({ project_id: P });
    const report = await mk({ project_id: P, status: 'blocked', blocked_by: { connect: [{ id: pending.id }, { id: gone.id }] } });
    await prisma.task.update({ where: { id: gone.id }, data: { is_deleted: true } });
    const left = (await rows(gone.id)).find((r) => r.change === 'left')!;
    await recordResult({ check_ids: [left.id], edges_add: [], edges_remove: [{ blocker_id: gone.id, blocked_id: report.id }], reason: 'The deleted card no longer holds the report; the review still does.' }, by);
    expect((await prisma.task.findUnique({ where: { id: report.id } }))!.status).toBe('blocked');
  });

  it('a cycle is refused and nothing is written', async () => {
    const x = await mk({ project_id: P });
    const y = await mk({ project_id: P, blocked_by: { connect: { id: x.id } } });
    const row = (await rows(x.id))[0];
    await expect(
      recordResult({ check_ids: [row.id], edges_add: [{ blocker_id: y.id, blocked_id: x.id }], edges_remove: [], reason: 'This would make the two cards wait on each other.' }, by),
    ).rejects.toMatchObject({ code: 'order_check_cycle' });
    expect((await prisma.orderCheck.findUnique({ where: { id: row.id } }))!.state).toBe('owed');
  });

  it('a missed row added by hand gets what the card holds now; setup settles joined rows only before work starts', async () => {
    const card = await mk({ project_id: Q });
    const waiter = await mk({ project_id: Q, blocked_by: { connect: { id: card.id } } });
    const added = await createOwedRow({ task_id: card.id, project_id: Q, change: 'left', how: 'deleted', reason: 'Citadel did not record this change; added by the gap check.' });
    expect(added).toMatchObject({ state: 'owed', dependents: [waiter.id] });
    const res = await settleSetup(Q, 'The tasks the project was set up with.', by);
    expect(res.settled).toBeGreaterThanOrEqual(1);
    expect((await rows(waiter.id))[0]).toMatchObject({ state: 'checked', outcome: 'setup' });
    expect((await prisma.orderCheck.findUnique({ where: { id: added.id } }))!.state).toBe('owed');
    await prisma.task.update({ where: { id: waiter.id }, data: { status: 'in_progress' } });
    await expect(settleSetup(Q, 'The tasks the project was set up with.', by)).rejects.toMatchObject({ code: 'order_check_not_setup' });
  });
});
