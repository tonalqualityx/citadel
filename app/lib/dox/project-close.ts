/**
 * A project's last open task closes: ask Dox to review the project the same day (Mike, 2026-12-01: "Dox should be closing them out when
 * everything is finished. If all tasks are finished but there's still more work to do on that project then it should have a task added").
 * The signal is the one a mention sends: the project's next_step_refresh_requested_at is stamped, so Dox's next pass on it is an event
 * sweep, where the all-done check (G21) tells him to mark it done or file what is left. Retainer and recurring projects are left
 * alone: they are never closed this way. A side effect only; it never fails the status change.
 */
import type { PrismaClient } from '@prisma/client';

const LIVE_PROJECT_STATUSES = ['ready', 'in_progress', 'review'] as const;
const CLOSED_TASK_STATUSES = ['done', 'abandoned'] as const;

export async function requestDoxReviewIfProjectFinished(
  db: PrismaClient,
  taskId: string,
  newStatus: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!(CLOSED_TASK_STATUSES as readonly string[]).includes(newStatus)) return false;
  const task = await db.task.findUnique({ where: { id: taskId }, select: { project_id: true } });
  if (!task?.project_id) return false;
  const project = await db.project.findFirst({
    where: { id: task.project_id, is_deleted: false, type: { not: 'retainer' }, is_retainer: false, status: { in: [...LIVE_PROJECT_STATUSES] } },
    select: { id: true },
  });
  if (!project) return false;
  const open = await db.task.count({
    where: { project_id: project.id, is_deleted: false, status: { notIn: [...CLOSED_TASK_STATUSES, 'triage'] } },
  });
  if (open > 0) return false;
  await db.project.update({ where: { id: project.id }, data: { next_step_refresh_requested_at: now } });
  return true;
}
