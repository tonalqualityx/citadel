import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { orderCheckView, type OrderCheckView } from './rows';

type Db = PrismaClient | Prisma.TransactionClient;

/** The card a row is about, read even when the card is deleted (GET /api/tasks/:id hides a deleted card; spec 5.1). */
export interface OrderCheckTask {
  id: string;
  title: string;
  status: string;
  project_id: string | null;
  tags: string[];
  site_id: string | null;
  assignee_id: string | null;
  plan_item_ids: string[];
  is_deleted: boolean;
}

export interface ListFilters {
  state?: 'owed' | 'checked' | 'void';
  project_id?: string;
  task_id?: string;
  owed_before?: Date;
  page: number;
  limit: number;
}

const TASK_SELECT = {
  id: true,
  title: true,
  status: true,
  project_id: true,
  tags: true,
  site_id: true,
  assignee_id: true,
  plan_item_ids: true,
  is_deleted: true,
} as const;

/** GET /api/order-checks: rows, newest owed first, each with its card. */
export async function listOrderChecks(f: ListFilters, db: Db = prisma): Promise<{ checks: Array<OrderCheckView & { task: OrderCheckTask | null }>; total: number }> {
  const where: Prisma.OrderCheckWhereInput = {
    ...(f.state ? { state: f.state } : {}),
    ...(f.project_id ? { project_id: f.project_id } : {}),
    ...(f.task_id ? { task_id: f.task_id } : {}),
    ...(f.owed_before ? { owed_at: { lt: f.owed_before } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.orderCheck.findMany({ where, orderBy: [{ owed_at: 'desc' }, { id: 'asc' }], skip: (f.page - 1) * f.limit, take: f.limit }),
    db.orderCheck.count({ where }),
  ]);
  const ids = [...new Set(rows.map((r) => r.task_id))];
  const tasks = ids.length ? await db.task.findMany({ where: { id: { in: ids } }, select: TASK_SELECT }) : [];
  const byId = new Map(tasks.map((t) => [t.id, t as OrderCheckTask]));
  return { checks: rows.map((r) => ({ ...orderCheckView(r), task: byId.get(r.task_id) ?? null })), total };
}

export interface CardOrderCheck extends OrderCheckView {
  /** Who recorded it: a person or agent's name, or null when Citadel settled it. */
  checked_by: { id: string; name: string } | null;
  /** Titles of every task the row's edges name, for the card's links. */
  titles: Record<string, string>;
}

/** The card's newest five rows, for GET /api/tasks/:id (spec 6.1) and the "Order check" lines on the card (spec 6.5). */
export async function cardOrderChecks(taskId: string, db: Db = prisma): Promise<CardOrderCheck[]> {
  const rows = await db.orderCheck.findMany({ where: { task_id: taskId }, orderBy: [{ owed_at: 'desc' }, { id: 'asc' }], take: 5 });
  if (rows.length === 0) return [];
  const views = rows.map(orderCheckView);
  const userIds = [...new Set(views.map((v) => v.checked_by_id).filter((x): x is string => !!x))];
  const taskIds = [...new Set(views.flatMap((v) => [...v.edges_added, ...v.edges_removed].flatMap((e) => [e.blocker_id, e.blocked_id])))];
  const [users, tasks] = await Promise.all([
    userIds.length ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    taskIds.length ? db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true } }) : Promise.resolve([]),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const titles = Object.fromEntries(tasks.map((t) => [t.id, t.title]));
  return views.map((v) => {
    const u = v.checked_by_id ? userById.get(v.checked_by_id) : undefined;
    const own: Record<string, string> = {};
    for (const e of [...v.edges_added, ...v.edges_removed]) {
      for (const id of [e.blocker_id, e.blocked_id]) if (titles[id]) own[id] = titles[id];
    }
    return { ...v, checked_by: u ? { id: u.id, name: u.name } : null, titles: own };
  });
}
