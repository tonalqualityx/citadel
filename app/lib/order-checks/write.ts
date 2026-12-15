/**
 * Recording order checks (spec 6.1 to 6.3): a missed row added by hand or by the gap check, the result of a check, and the settlement of a
 * project's setup. Edges are written through lib/services/dependency-edges.ts, the same code the dependencies route uses.
 */
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { ApiError } from '@/lib/api/errors';
import { logUpdate } from '@/lib/services/activity';
import { afterEdgeAdded, afterEdgesRemoved, connectBlocker, disconnectBlocker } from '@/lib/services/dependency-edges';
import { SETUP_ROLE_TAGS, edgeKey, hasCycle, orderCheckView, type Edge, type OrderCheckView } from './rows';

const bad = (message: string, code: string, extra?: Record<string, unknown>): never => {
  throw new ApiError(message, 400, code, undefined, extra);
};

export interface Recorder {
  userId: string;
  /** The recorder's actor lane (actorLaneField), or null for a person's session. */
  lane: string | null;
}

// ---------------------------------------------------------------- POST /api/order-checks

export interface CreateInput {
  task_id: string;
  project_id: string;
  change: 'joined' | 'left';
  how: string;
  reason: string;
}

/**
 * An owed row Citadel did not write (the gap check's repair, or a person's). The card may be deleted. A left row gets the same dependents and
 * blockers the trigger would have recorded, read now. 409 order_check_owed when one is already owed for that card, project and change.
 */
export async function createOwedRow(input: CreateInput, db = prisma): Promise<OrderCheckView> {
  const [task, project] = await Promise.all([
    db.task.findUnique({ where: { id: input.task_id }, select: { id: true, status: true, needs_review: true, approved: true, project_id: true } }),
    db.project.findUnique({ where: { id: input.project_id }, select: { id: true } }),
  ]);
  if (!task) throw new ApiError('Task not found', 404, 'order_check_task_not_found');
  if (!project) throw new ApiError('Project not found', 404, 'order_check_project_not_found');
  const owed = await db.orderCheck.findFirst({
    where: { task_id: input.task_id, project_id: input.project_id, change: input.change, state: 'owed' },
    select: { id: true },
  });
  if (owed) throw new ApiError('An order check is already owed for this card, project and change.', 409, 'order_check_owed', undefined, { check_id: owed.id });
  let dependents: string[] = [];
  let blockers: string[] = [];
  if (input.change === 'left') {
    // What the card holds now, by the trigger's own SQL (order_check_holds), judged by the status it has now.
    const rows = await db.$queryRaw<Array<{ dependents: string[]; blockers: string[] }>>`
      SELECT h.dependents::text[] AS dependents, h.blockers::text[] AS blockers
        FROM order_check_holds(${task.id}::uuid, NOT order_check_satisfied(${task.status}::text, ${task.needs_review}, ${task.approved}, ${input.project_id}::uuid)) h`;
    dependents = rows[0]?.dependents ?? [];
    blockers = rows[0]?.blockers ?? [];
  }
  const row = await db.orderCheck.create({
    data: { task_id: input.task_id, project_id: input.project_id, change: input.change, how: input.how, reason: input.reason, dependents, blockers },
  });
  return orderCheckView(row);
}

// ---------------------------------------------------------------- POST /api/order-checks/result

export interface ResultInput {
  check_ids: string[];
  edges_add: Edge[];
  edges_remove: Edge[];
  reason: string;
}

/** The project the named rows are on, read before the transaction for the Dox binding check (the transaction checks again under lock). */
export async function projectsOfChecks(ids: string[], db = prisma): Promise<string[]> {
  const rows = await db.orderCheck.findMany({ where: { id: { in: ids } }, select: { project_id: true } });
  return [...new Set(rows.map((r) => r.project_id))];
}

interface EdgeTask {
  id: string;
  title: string;
  status: string;
  project_id: string | null;
  is_deleted: boolean;
  tags: string[];
}

/**
 * Record one check of one project's owed rows, in one transaction (spec 6.2): lock and check the rows, check every edge, refuse a cycle, apply the
 * edges, and settle every row with the same batch id. After it commits: one activity row per card, the review-step follow-up, and the held notice
 * of every task the removed edges released.
 */
export async function recordResult(input: ResultInput, by: Recorder, db = prisma): Promise<{ batch_id: string; checks: OrderCheckView[] }> {
  const ids = [...new Set(input.check_ids.map((s) => s.toLowerCase()))];
  const batchId = randomUUID();
  const added: Edge[] = input.edges_add.map((e) => ({ blocker_id: e.blocker_id.toLowerCase(), blocked_id: e.blocked_id.toLowerCase(), ...(e.why ? { why: e.why } : {}) }));
  const removed: Edge[] = input.edges_remove.map((e) => ({ blocker_id: e.blocker_id.toLowerCase(), blocked_id: e.blocked_id.toLowerCase(), ...(e.why ? { why: e.why } : {}) }));

  const done = await db.$transaction(async (tx) => {
    // 1. The rows, locked: all owed, all on one project.
    await tx.$queryRaw`SELECT id FROM order_checks WHERE id = ANY(${ids}::uuid[]) FOR UPDATE`;
    const rows = await tx.orderCheck.findMany({ where: { id: { in: ids } } });
    if (rows.length !== ids.length) {
      const found = new Set(rows.map((r) => r.id));
      throw new ApiError('Order check not found', 404, 'order_check_not_found', undefined, { check_ids: ids.filter((i) => !found.has(i)) });
    }
    const settled = rows.filter((r) => r.state !== 'owed');
    if (settled.length) {
      throw new ApiError('These order checks are already settled.', 409, 'order_check_settled', undefined, { check_ids: settled.map((r) => r.id) });
    }
    const projectIds = [...new Set(rows.map((r) => r.project_id))];
    if (projectIds.length !== 1) bad('Every order check in one record must be on the same project.', 'order_check_mixed_projects');
    const projectId = projectIds[0];
    const batchCards = new Set(rows.map((r) => r.task_id));
    const leftCards = new Set(rows.filter((r) => r.change === 'left').map((r) => r.task_id));
    const leftDependents = new Set(rows.filter((r) => r.change === 'left').flatMap((r) => r.dependents));

    // 2. The edges.
    const seen = new Set<string>();
    for (const e of [...added, ...removed]) {
      const k = edgeKey(e);
      if (seen.has(k)) bad(`The edge ${e.blocked_id} waits on ${e.blocker_id} is named twice.`, 'order_check_bad_edge', { edge: e });
      seen.add(k);
      if (e.blocker_id === e.blocked_id) bad('A task cannot wait on itself.', 'order_check_bad_edge', { edge: e });
      if (!batchCards.has(e.blocker_id) && !batchCards.has(e.blocked_id) && !leftDependents.has(e.blocked_id)) {
        bad('Each edge must touch a card in this check, or start from a task that waited on a card that left.', 'order_check_bad_edge', { edge: e });
      }
    }
    const endIds = [...new Set([...added, ...removed].flatMap((e) => [e.blocker_id, e.blocked_id]))];
    const ends = endIds.length
      ? await tx.task.findMany({ where: { id: { in: endIds } }, select: { id: true, title: true, status: true, project_id: true, is_deleted: true, tags: true } })
      : [];
    const byId = new Map<string, EdgeTask>(ends.map((t) => [t.id, t]));
    for (const e of added) {
      for (const end of [e.blocker_id, e.blocked_id]) {
        const t = byId.get(end);
        if (!t || t.is_deleted) bad(`Task ${end} does not exist or is deleted.`, 'order_check_bad_edge', { edge: e });
        if (t!.project_id !== projectId && !leftCards.has(end)) bad(`Task ${end} is not on this project.`, 'order_check_bad_edge', { edge: e });
      }
    }
    const existing = endIds.length
      ? await tx.$queryRaw<Array<{ blocked: string; blocker: string }>>`
          SELECT "A"::text AS blocked, "B"::text AS blocker FROM "_TaskDependencies" WHERE "A" = ANY(${endIds}::uuid[]) OR "B" = ANY(${endIds}::uuid[])`
      : [];
    const existingKeys = new Set(existing.map((x) => edgeKey({ blocker_id: x.blocker, blocked_id: x.blocked })));
    for (const e of added) {
      if (existingKeys.has(edgeKey(e))) bad(`Task ${e.blocked_id} already waits on ${e.blocker_id}.`, 'order_check_bad_edge', { edge: e });
    }
    for (const e of removed) {
      if (!existingKeys.has(edgeKey(e))) bad(`Task ${e.blocked_id} does not wait on ${e.blocker_id}.`, 'order_check_bad_edge', { edge: e });
      for (const end of [e.blocker_id, e.blocked_id]) {
        const t = byId.get(end);
        if (!t) bad(`Task ${end} does not exist.`, 'order_check_bad_edge', { edge: e });
        if (t!.is_deleted && !leftCards.has(end)) bad(`Task ${end} is deleted and did not leave in this check.`, 'order_check_bad_edge', { edge: e });
      }
    }

    // 3. No cycle in the project's graph after the change.
    const projectTasks = await tx.task.findMany({ where: { project_id: projectId, is_deleted: false }, select: { id: true } });
    const nodes = [...new Set([...projectTasks.map((t) => t.id), ...batchCards, ...endIds])];
    const graph = await tx.$queryRaw<Array<{ blocked: string; blocker: string }>>`
      SELECT "A"::text AS blocked, "B"::text AS blocker FROM "_TaskDependencies" WHERE "A" = ANY(${nodes}::uuid[]) AND "B" = ANY(${nodes}::uuid[])`;
    const removedKeys = new Set(removed.map(edgeKey));
    const after = [
      ...graph.map((g) => ({ blocker_id: g.blocker, blocked_id: g.blocked })).filter((g) => !removedKeys.has(edgeKey(g))),
      ...added,
    ];
    if (hasCycle(after)) bad('These edges would make tasks wait on each other in a loop.', 'order_check_cycle');

    // 4. Apply: removals first (a removal can release a task), then additions (with each task's status as it stands now).
    const released = new Set<string>();
    const status = new Map(ends.map((t) => [t.id, t.status]));
    for (const e of removed) {
      if (await disconnectBlocker(tx, e.blocked_id, e.blocker_id)) {
        released.add(e.blocked_id);
        status.set(e.blocked_id, 'not_started');
      }
    }
    for (const e of added) {
      const blockedNow = await connectBlocker(tx, { id: e.blocked_id, status: status.get(e.blocked_id)! }, e.blocker_id);
      if (blockedNow) {
        status.set(e.blocked_id, 'blocked');
        released.delete(e.blocked_id);
      }
    }

    // 5. Settle every row, with the blockers each touched task has now.
    const touched = [...new Set([...batchCards, ...added.map((e) => e.blocked_id), ...removed.map((e) => e.blocked_id)])];
    const now = await tx.$queryRaw<Array<{ blocked: string; blocker: string }>>`
      SELECT "A"::text AS blocked, "B"::text AS blocker FROM "_TaskDependencies" WHERE "A" = ANY(${touched}::uuid[]) ORDER BY "B"`;
    const afterMap: Record<string, string[]> = Object.fromEntries(touched.map((id) => [id, [] as string[]]));
    for (const n of now) afterMap[n.blocked].push(n.blocker);
    const outcome = added.length + removed.length > 0 ? 'changed' : 'no_change';
    await tx.orderCheck.updateMany({
      where: { id: { in: ids } },
      data: {
        state: 'checked',
        outcome,
        reason: input.reason,
        edges_added: added as unknown as Prisma.InputJsonValue,
        edges_removed: removed as unknown as Prisma.InputJsonValue,
        after: afterMap,
        batch_id: batchId,
        checked_at: new Date(),
        checked_by_id: by.userId,
        checked_lane: by.lane ? by.lane.slice(0, 40) : null,
      },
    });
    const settledRows = await tx.orderCheck.findMany({ where: { id: { in: ids } }, orderBy: { owed_at: 'asc' } });
    const cards = await tx.task.findMany({ where: { id: { in: [...batchCards] } }, select: { id: true, title: true } });
    return { rows: settledRows, released: [...released], cards, ends: byId, outcome };
  });

  // 6. After commit: one activity row per card, the review-step follow-up, the held notices.
  for (const card of done.cards) {
    try {
      await logUpdate(by.userId, 'task', card.id, card.title, {
        order_check: { from: 'owed', to: { outcome: done.outcome, edges_added: added, edges_removed: removed } },
      });
    } catch (e) {
      console.error('order check activity log failed', card.id, e);
    }
  }
  for (const blocked of new Set(added.map((e) => e.blocked_id))) await afterEdgeAdded(blocked, done.ends.get(blocked)?.tags);
  await afterEdgesRemoved(done.released);
  return { batch_id: batchId, checks: done.rows.map(orderCheckView) };
}

// ---------------------------------------------------------------- POST /api/projects/:id/order-checks/setup

/**
 * The tasks a project was set up with are settled as `setup` (spec 6.3). Allowed only while no card other than the project's setup card is
 * in progress, in review or done; else 409 order_check_not_setup. Left rows are never settled this way.
 */
export async function settleSetup(projectId: string, reason: string, by: Recorder, db = prisma): Promise<{ settled: number }> {
  const project = await db.project.findFirst({ where: { id: projectId, is_deleted: false }, select: { id: true } });
  if (!project) throw new ApiError('Project not found', 404);
  const started = await db.task.findFirst({
    where: {
      project_id: projectId,
      is_deleted: false,
      status: { in: ['in_progress', 'review', 'done'] },
      NOT: { tags: { hasSome: [...SETUP_ROLE_TAGS] } },
    },
    select: { id: true, title: true },
  });
  if (started) {
    throw new ApiError('Work on this project has started, so its order checks are not setup: check them one by one.', 409, 'order_check_not_setup', undefined, { task_id: started.id });
  }
  const res = await db.orderCheck.updateMany({
    where: { project_id: projectId, change: 'joined', state: 'owed' },
    data: {
      state: 'checked',
      outcome: 'setup',
      reason,
      batch_id: randomUUID(),
      checked_at: new Date(),
      checked_by_id: by.userId,
      checked_lane: by.lane ? by.lane.slice(0, 40) : null,
    },
  });
  return { settled: res.count };
}
