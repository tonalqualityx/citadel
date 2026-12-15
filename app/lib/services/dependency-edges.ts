import type { Prisma, PrismaClient } from '@prisma/client';
import { BLOCKER_SATISFACTION_SELECT, DEPENDENT_INCLUDE, isBlockerSatisfied, isDependentReleasable } from '@/lib/services/dependencies';
import { notifyReleasedAssignees } from '@/lib/services/notifications';
import { isReviewStep } from '@/lib/tasks/review-coverage';
import { dropStampsCoveredBy } from '@/lib/tasks/review-coverage-db';

/**
 * Adding and removing one blocker edge ("task waits on blocker"), and what each does to the waiting task's status. The one copy of that
 * logic: the dependencies route (app/api/tasks/[id]/dependencies/route.ts) and the order check result route
 * (POST /api/order-checks/result, lib/order-checks/result.ts) both write edges through here.
 *
 * Each write takes a client so it can run inside a transaction; the follow-ups that send notices or touch other cards
 * (`afterEdgeAdded`, `afterEdgesRemoved`) run after the write has committed.
 */
type Db = PrismaClient | Prisma.TransactionClient;

export interface EdgeEnd {
  id: string;
  status: string;
}

/**
 * The task waits on the blocker from now on. A task that is not already blocked and not parked in Triage becomes blocked when the
 * blocker does not satisfy it (Citadel's one rule, isBlockerSatisfied: done, and approved when it was marked for review on a project
 * that is not ordering-only). Returns whether this call set the task to blocked.
 */
export async function connectBlocker(db: Db, task: EdgeEnd, blockerId: string): Promise<boolean> {
  await db.task.update({ where: { id: task.id }, data: { blocked_by: { connect: { id: blockerId } } } });
  const blocker = await db.task.findUnique({ where: { id: blockerId }, select: BLOCKER_SATISFACTION_SELECT.select });
  // A triage task is parked for Mike: a new blocker never changes its status (the blockers keep the order once it is released).
  if (task.status !== 'blocked' && task.status !== 'triage' && !(blocker && isBlockerSatisfied(blocker))) {
    await db.task.update({ where: { id: task.id }, data: { status: 'blocked' } });
    return true;
  }
  return false;
}

/**
 * The task stops waiting on the blocker (a deleted blocker too: the row still exists, so the edge is removed the same way). A blocked task
 * whose every remaining blocker satisfies it and that waits on no open question goes back to not_started: the same predicate as the
 * unblock sweep (isDependentReleasable, lib/services/dependencies.ts). Returns whether this call released the task.
 */
export async function disconnectBlocker(db: Db, taskId: string, blockerId: string): Promise<boolean> {
  await db.task.update({ where: { id: taskId }, data: { blocked_by: { disconnect: { id: blockerId } } } });
  const task = await db.task.findUnique({ where: { id: taskId }, include: DEPENDENT_INCLUDE });
  if (task && task.status === 'blocked' && !task.is_deleted && isDependentReleasable(task)) {
    await db.task.update({ where: { id: taskId }, data: { status: 'not_started' } });
    return true;
  }
  return false;
}

/** After an edge is added: a review step that just gained a blocker drops the per-piece review stamp of the done, unapproved pieces it now covers. */
export async function afterEdgeAdded(taskId: string, tags: string[] | null | undefined): Promise<void> {
  if (!isReviewStep(tags ?? [])) return;
  try {
    await dropStampsCoveredBy(taskId);
  } catch (e) {
    console.error('drop covered review stamps failed', taskId, e);
  }
}

/** After tasks were released: the assignment notice each held while blocked goes out, once (task 5ad27fc9). It never fails the call. */
export async function afterEdgesRemoved(releasedIds: string[]): Promise<void> {
  if (releasedIds.length === 0) return;
  try {
    await notifyReleasedAssignees(releasedIds);
  } catch (e) {
    console.error('held assignment notice failed', releasedIds, e);
  }
}
