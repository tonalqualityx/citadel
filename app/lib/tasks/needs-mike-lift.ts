/**
 * Taking `needs-mike` off a card once nothing is waiting on Mike for it any more (task 8572d041).
 *
 * Mike, 2026-12-15, on the card "Citadel: answering a card's question takes the needs-mike tag off the card it was holding":
 * "Yes. Very much. This site should have been launched hours ago". The tag is what parks a card from the worker; when it outlives
 * the answer it stood for, the card sits idle until somebody notices.
 *
 * Three triggers, one rule:
 *   - Mike answers a question (his session, the chat, the front session, or a tap on a report page; never an answer Dox recorded): the
 *     question's own card and every card it blocks (lib/tasks/questions.ts answerQuestion, lib/tasks/answer-links.ts).
 *   - A task assigned to Mike closes (done or abandoned): every card it blocks, and every card it links to (its origin_url, and the
 *     task links in its description, where create-task.py writes --source-url and --resource) (lib/services/task-patch.ts).
 *   - A daily sweep over every active card still tagged (POST /api/tasks/needs-mike-sweep).
 *
 * The rule: the tag comes off only when nothing else still holds the card for Mike (mikeHoldsOn): no open question on the card or
 * blocking it, no open task of Mike's blocking it or linking to it, no key still waiting in a secret drop for it, and no tag the worker's
 * failure counter owns (it takes those off itself when Mike's task closes). Triage, done and abandoned cards are never touched.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID, BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { FAILED_AGENT_TAGS } from '@/lib/priority/rules';
import { logActivity } from '@/lib/services/activity';

export const NEEDS_MIKE = 'needs-mike';
/** The marker release adds beside needs-mike (lib/tasks/questions.ts); stale once needs-mike is gone, so it goes with it. */
const HELD_NEEDS_MIKE_MARK = 'held-for-questions:needs-mike';
const CLOSED_STATUSES = ['done', 'abandoned'] as const;
/** Cards never touched: a Triage card waits on Mike's release, a finished card is not worked. */
const UNTOUCHED_STATUSES = ['triage', 'done', 'abandoned'] as const;
/** The sweep leaves a card alone this long after its last change, so it never races a worker that is filing Mike's task right now. */
export const SWEEP_GRACE_MS = 60 * 60 * 1000;

type Db = PrismaClient | Prisma.TransactionClient;

export type MikeHold = 'open_question' | 'question_blocks' | 'mike_task_blocks' | 'mike_task_for' | 'key_waiting' | 'failure_flag';

const TASK_LINK_RE = /\/tasks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const TASK_LINK_RE_ALL = new RegExp(TASK_LINK_RE.source, 'gi');

/** The Citadel task a link names (an origin_url), or null. */
export function taskIdFromLink(url: string | null | undefined): string | null {
  const m = url ? TASK_LINK_RE.exec(url) : null;
  return m ? m[1].toLowerCase() : null;
}

/**
 * Every Citadel task a text links to. create-task.py writes the card a task of Mike's came from (--source-url) and the cards it
 * concerns (--resource) as links in the description; the API does not keep origin_url for it.
 */
export function taskIdsLinkedIn(text: string | null | undefined): string[] {
  if (!text) return [];
  return Array.from(new Set(Array.from(text.matchAll(TASK_LINK_RE_ALL), (m) => m[1].toLowerCase())));
}

/** What still holds this card for Mike. Empty means needs-mike has nothing left to stand for. */
export async function mikeHoldsOn(db: Db, task: { id: string; tags: string[] }, now: Date = new Date()): Promise<MikeHold[]> {
  const holds: MikeHold[] = [];
  if (task.tags.some((t) => FAILED_AGENT_TAGS.includes(t))) holds.push('failure_flag');
  const [ownOpen, blockingOpen, mikeBlockers, mikeFor, drops] = await Promise.all([
    db.taskQuestion.count({ where: { task_id: task.id, state: 'open' } }),
    db.taskQuestion.count({ where: { state: 'open', blocks: { some: { id: task.id } } } }),
    db.task.count({ where: { assignee_id: MIKE_USER_ID, is_deleted: false, status: { notIn: [...CLOSED_STATUSES] }, blocking: { some: { id: task.id } } } }),
    db.task.count({
      where: {
        assignee_id: MIKE_USER_ID, is_deleted: false, status: { notIn: [...CLOSED_STATUSES] }, id: { not: task.id },
        OR: [{ origin_url: { contains: `/tasks/${task.id}` } }, { description: { contains: `/tasks/${task.id}` } }],
      },
    }),
    db.secretDrop.count({ where: { task_id: task.id, stored_at: null, failed_at: null, expires_at: { gt: now } } }),
  ]);
  if (ownOpen > 0) holds.push('open_question');
  if (blockingOpen > 0) holds.push('question_blocks');
  if (mikeBlockers > 0) holds.push('mike_task_blocks');
  if (mikeFor > 0) holds.push('mike_task_for');
  if (drops > 0) holds.push('key_waiting');
  return holds;
}

export interface LiftOptions {
  /** Who made the change, for the activity log: Mike for an answer or his own close, Bast for the sweep. */
  actorId: string;
  /** One sentence for the card: why the tag came off. Null writes no comment (the answer already left one). */
  comment?: string | null;
  now?: Date;
  /** The sweep only: skip a card changed within SWEEP_GRACE_MS. */
  graceMs?: number;
}

/**
 * Take needs-mike off each of these cards that carries it and has nothing else holding it for Mike. Returns the ids changed.
 * Best effort per card: one card failing never stops the rest. The write is compare-and-set on updated_at, so a card that changed
 * since it was read is left for the next trigger or the sweep.
 */
export async function liftNeedsMike(taskIds: string[], opts: LiftOptions, db: PrismaClient = prisma): Promise<string[]> {
  const now = opts.now ?? new Date();
  const lifted: string[] = [];
  for (const id of Array.from(new Set(taskIds))) {
    try {
      const t = await db.task.findFirst({
        where: { id, is_deleted: false, tags: { has: NEEDS_MIKE }, status: { notIn: [...UNTOUCHED_STATUSES] } },
        select: { id: true, title: true, tags: true, updated_at: true },
      });
      if (!t) continue;
      if (opts.graceMs && now.getTime() - t.updated_at.getTime() < opts.graceMs) continue;
      if ((await mikeHoldsOn(db, t, now)).length > 0) continue;
      const next = t.tags.filter((x) => x !== NEEDS_MIKE && x !== HELD_NEEDS_MIKE_MARK);
      const n = await db.task.updateMany({ where: { id: t.id, updated_at: t.updated_at }, data: { tags: next } });
      if (n.count !== 1) continue;
      lifted.push(t.id);
      if (opts.comment) {
        await db.comment.create({
          data: { task_id: t.id, user_id: BAST_USER_ID, content: `${opts.comment} ~ Bast`, mentioned_user_ids: [], is_internal: true, client_visible: false, client_question: false },
        });
      }
      await logActivity({ userId: opts.actorId, action: 'updated', entityType: 'task', entityId: t.id, entityName: t.title, changes: { tags: { from: t.tags, to: next } } });
    } catch (e) {
      console.error('needs-mike lift failed', id, e);
    }
  }
  return lifted;
}

/**
 * A task of Mike's just closed: the cards it blocks and the card it was filed for lose needs-mike when nothing else holds them.
 * A task that is not Mike's does nothing.
 */
export async function liftForClosedMikeTask(taskId: string, actorId: string, db: PrismaClient = prisma): Promise<string[]> {
  const t = await db.task.findUnique({ where: { id: taskId }, select: { id: true, title: true, assignee_id: true, status: true, origin_url: true, description: true } });
  if (!t || t.assignee_id !== MIKE_USER_ID || !(CLOSED_STATUSES as readonly string[]).includes(t.status)) return [];
  const dependents = await db.task.findMany({ where: { blocked_by: { some: { id: taskId } }, is_deleted: false }, select: { id: true } });
  const linked = [taskIdFromLink(t.origin_url), ...taskIdsLinkedIn(t.description)].filter((x): x is string => !!x && x !== taskId);
  const targets = [...dependents.map((d) => d.id), ...linked];
  if (targets.length === 0) return [];
  const verb = t.status === 'done' ? 'finished' : 'closed';
  return liftNeedsMike(targets, { actorId, comment: `Mike ${verb} his task "${t.title}" (https://citadel.becomeindelible.com/tasks/${t.id}), and nothing else is waiting on him here, so needs-mike is off and the card is back in the queue. Read his task before starting.` }, db);
}

/** The daily sweep: every active card still tagged needs-mike with nothing open for Mike behind it. */
export async function sweepNeedsMike(now: Date = new Date(), db: PrismaClient = prisma): Promise<{ checked: number; lifted: string[] }> {
  const rows = await db.task.findMany({
    where: { is_deleted: false, tags: { has: NEEDS_MIKE }, status: { notIn: [...UNTOUCHED_STATUSES] }, updated_at: { lt: new Date(now.getTime() - SWEEP_GRACE_MS) } },
    select: { id: true },
    orderBy: { updated_at: 'asc' },
  });
  const lifted = await liftNeedsMike(rows.map((r) => r.id), {
    actorId: BAST_USER_ID,
    comment: 'needs-mike is off: no open question, no open task of Mike\'s and no key request is holding this card, so it is back in the queue.',
    now,
    graceMs: SWEEP_GRACE_MS,
  }, db);
  return { checked: rows.length, lifted };
}
