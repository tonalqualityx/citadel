/**
 * Handoffs to Dox (spec 7.3): a third Not now or a Wrong makes one row. With a card, one internal comment on it as Bast
 * mentions Dox (so the card is marked asked-dox and its project's pass is asked for); a project with no card gets its refresh
 * stamped; anything else is the row alone, read in Dox's sweep. Dox closes it with GET and PATCH /api/hub/handoffs.
 */
import type { PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { markAskedDox } from '@/lib/dox/ask';
import { DOX_USER_ID } from '@/lib/dox/identity';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { HANDOFF_UNDONE_COMMENT, handoffComment } from './copy';
import { keyTarget } from './keys';
import type { HubHandoffRow } from './types';
import type { Tx } from './not-now';

export interface HandoffCreated {
  id: string;
  key: string;
  kind: 'third_not_now' | 'wrong';
  reason: string | null;
  reasons: string[];
  note: string | null;
  task_id: string | null;
  project_id: string | null;
}

/** What a key resolves to (7.3): its card, its question, its project, its thread. */
export async function resolveKey(db: Tx | PrismaClient, key: string): Promise<{ task_id: string | null; question_id: string | null; project_id: string | null; thread_key: string | null }> {
  const t = keyTarget(key);
  if (t.kind === 'task') {
    const task = await db.task.findUnique({ where: { id: t.id }, select: { id: true, project_id: true } });
    return { task_id: task?.id ?? null, question_id: null, project_id: task?.project_id ?? null, thread_key: null };
  }
  if (t.kind === 'question') {
    const q = await db.taskQuestion.findUnique({ where: { id: t.id }, select: { id: true, task_id: true, project_id: true, task: { select: { project_id: true } } } });
    return { task_id: q?.task_id ?? null, question_id: q?.id ?? null, project_id: q?.project_id ?? q?.task?.project_id ?? null, thread_key: null };
  }
  if (t.kind === 'project') {
    const p = await db.project.findUnique({ where: { id: t.id }, select: { id: true } });
    return { task_id: null, question_id: null, project_id: p?.id ?? null, thread_key: null };
  }
  if (t.kind === 'thread') {
    const ask = await db.emailAsk.findFirst({ where: { account: t.account, thread_id: t.thread_id, task_id: { not: null } }, orderBy: { received_at: 'desc' }, select: { task_id: true, task: { select: { project_id: true } } } });
    return { task_id: ask?.task_id ?? null, question_id: null, project_id: ask?.task?.project_id ?? null, thread_key: t.key };
  }
  if (t.kind === 'accord') {
    // A deal's card (7.3): the accord's project, or none.
    const p = await db.project.findFirst({ where: { accord_id: t.id, is_deleted: false }, orderBy: { created_at: 'asc' }, select: { id: true } });
    return { task_id: null, question_id: null, project_id: p?.id ?? null, thread_key: null };
  }
  if (t.kind === 'report') {
    const r = await db.hubNewItem.findFirst({ where: { user_id: MIKE_USER_ID, ref_key: t.ref }, select: { task_id: true } });
    const task = r?.task_id ? await db.task.findUnique({ where: { id: r.task_id }, select: { id: true, project_id: true } }) : null;
    return { task_id: task?.id ?? null, question_id: null, project_id: task?.project_id ?? null, thread_key: null };
  }
  return { task_id: null, question_id: null, project_id: null, thread_key: null };
}

export async function createHandoff(
  tx: Tx,
  ownerId: string,
  key: string,
  h: { kind: 'third_not_now' | 'wrong'; reason: string | null; reasons: string[]; note: string | null },
): Promise<HandoffCreated> {
  const target = await resolveKey(tx, key);
  const row = await tx.hubHandoff.create({
    data: { user_id: ownerId, key, kind: h.kind, reason: h.reason, reasons: h.reasons, note: h.note, ...target },
  });
  await tx.hubEvent.create({ data: { user_id: ownerId, key, action: 'handoff', after: { handoff_id: row.id, kind: h.kind } as never, reasons: h.reasons, note: h.note, actor: 'bast', lane: null } });
  return { id: row.id, key, kind: h.kind, reason: h.reason, reasons: h.reasons, note: h.note, task_id: target.task_id, project_id: target.project_id };
}

async function postBastComment(db: PrismaClient, taskId: string, content: string, mention: boolean, now: Date): Promise<string | null> {
  const task = await db.task.findUnique({ where: { id: taskId }, select: { id: true, status: true, project_id: true, tags: true, is_deleted: true } });
  if (!task || task.is_deleted) return null;
  const comment = await db.comment.create({
    data: { task_id: taskId, user_id: BAST_USER_ID, content, mentioned_user_ids: mention ? [DOX_USER_ID] : [], is_internal: true, client_visible: false, client_question: false, actor_lane: 'bast' },
    select: { id: true },
  });
  if (mention) await markAskedDox(db, task, { userId: BAST_USER_ID, lane: 'bast' }, { mentionedUserIds: [DOX_USER_ID], content }, now);
  return comment.id;
}

/** After the handoff's transaction: tell Dox (7.3). A failure here is logged and never undoes Mike's tap. */
export async function postHandoffNotice(db: PrismaClient, h: HandoffCreated, now: Date): Promise<void> {
  try {
    if (h.task_id) {
      const id = await postBastComment(db, h.task_id, handoffComment(h.kind, h.reason, h.reasons, h.note), true, now);
      if (id) await db.hubHandoff.update({ where: { id: h.id }, data: { comment_id: id } });
      return;
    }
    if (h.project_id) await db.project.updateMany({ where: { id: h.project_id, is_deleted: false }, data: { next_step_refresh_requested_at: now } });
  } catch (error) {
    console.error('[hub] handoff notice failed', h.id, error);
  }
}

/** Undo voids a handoff (5.4): state void, and a second comment on the same card says there is nothing to do. No comment is deleted. */
export async function voidHandoff(db: PrismaClient, id: string, now: Date): Promise<void> {
  const h = await db.hubHandoff.findUnique({ where: { id } });
  if (!h || h.state !== 'open') return;
  await db.hubHandoff.update({ where: { id }, data: { state: 'void', handled_at: now } });
  if (h.comment_id && h.task_id) {
    try {
      await postBastComment(db, h.task_id, HANDOFF_UNDONE_COMMENT, false, now);
    } catch (error) {
      console.error('[hub] handoff undo comment failed', id, error);
    }
  }
}

export async function listHandoffs(db: PrismaClient, q: { state?: string; project_id?: string }): Promise<HubHandoffRow[]> {
  const rows = await db.hubHandoff.findMany({
    where: { user_id: MIKE_USER_ID, ...(q.state ? { state: q.state } : {}), ...(q.project_id ? { project_id: q.project_id } : {}) },
    orderBy: { created_at: 'asc' },
    take: 200,
  });
  const taskIds = [...new Set(rows.map((r) => r.task_id).filter((v): v is string => !!v))];
  const questionIds = [...new Set(rows.map((r) => r.question_id).filter((v): v is string => !!v))];
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter((v): v is string => !!v))];
  const [tasks, questions, projects] = await Promise.all([
    taskIds.length ? db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true } }) : Promise.resolve([]),
    questionIds.length ? db.taskQuestion.findMany({ where: { id: { in: questionIds } }, select: { id: true, question: true } }) : Promise.resolve([]),
    projectIds.length ? db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const tName = new Map(tasks.map((t) => [t.id, t.title]));
  const qName = new Map(questions.map((q) => [q.id, q.question]));
  const pName = new Map(projects.map((p) => [p.id, p.name]));
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    kind: r.kind as HubHandoffRow['kind'],
    reason: r.reason,
    reasons: r.reasons,
    note: r.note,
    title: (r.question_id && qName.get(r.question_id)) || (r.task_id && tName.get(r.task_id)) || (r.project_id && pName.get(r.project_id)) || r.key,
    card_url: r.task_id ? `/tasks/${r.task_id}` : r.project_id ? `/projects/${r.project_id}` : null,
    task_id: r.task_id,
    question_id: r.question_id,
    project_id: r.project_id,
    thread_key: r.thread_key,
    state: r.state,
    outcome: r.outcome,
    outcome_note: r.outcome_note,
    created_at: r.created_at.toISOString(),
    handled_at: r.handled_at ? r.handled_at.toISOString() : null,
  }));
}

/** Dox closes a handoff (5.6). The key comes back to the screen when it still has anything to show (7.3). */
export async function closeHandoff(db: PrismaClient, id: string, body: { outcome: string; outcome_note?: string | null }, who: { actor: 'bast' | 'dox'; lane: string | null }, now: Date): Promise<HubHandoffRow> {
  const h = await db.hubHandoff.findUnique({ where: { id } });
  if (!h || h.user_id !== MIKE_USER_ID) throw new ApiError('Handoff not found', 404, 'not_found');
  if (h.state !== 'open') throw new ApiError('This handoff is already closed', 409, 'handoff_closed');
  await db.$transaction(async (tx) => {
    await tx.hubHandoff.update({ where: { id }, data: { state: 'done', outcome: body.outcome, outcome_note: body.outcome_note ?? null, handled_at: now } });
    if (h.kind === 'third_not_now') await tx.hubItemState.updateMany({ where: { user_id: h.user_id, key: h.key, return_at: { gt: now } }, data: { return_at: null } });
    await tx.hubEvent.create({ data: { user_id: h.user_id, key: h.key, action: 'handoff_done', after: { handoff_id: id, outcome: body.outcome } as never, note: body.outcome_note ?? null, actor: who.actor, lane: who.lane } });
  });
  return (await listHandoffs(db, {})).find((r) => r.id === id)!;
}
