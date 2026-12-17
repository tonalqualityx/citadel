/**
 * A card's questions close with it (dashboard version C, step 2, task 066d4fd5; spec 7.6 of
 * ~/Documents/projects/dashboard-version-c/work/architecture.md).
 *
 * Mike, 2026-12-17: "When a card is marked done the question should close". A question has one home: a card (task_id) or its
 * project (project_id). When a card becomes done or abandoned, every open question homed on that card is withdrawn with a reason,
 * including one that also blocks other cards: the rule names the home, not the reach. A question whose answer still decides other
 * work belongs on the project, and questions homed on the project are never touched here.
 *
 * What a closed question held is released through the helpers the withdraw path uses (releaseHoldIfLast on its card,
 * releaseQuestionDependents for the cards it blocked). Each other open card it was blocking gets one internal Bast comment saying
 * so; when Dox asked the question, that comment mentions him (and marks the card asked-dox) so he can ask it again on the project
 * if the answer still matters.
 */
import type { PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { DOX_USER_ID, isDoxLaneValue } from '@/lib/dox/identity';
import { markAskedDox } from '@/lib/dox/ask';
import { releaseQuestionDependents } from '@/lib/services/dependencies';
import { QUESTION_TZ } from './question-context';
import { releaseHoldIfLast } from './questions';

const CARD_URL = 'https://citadel.becomeindelible.com/tasks/';
const CLOSED: readonly string[] = ['done', 'abandoned'];

function day(d: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: QUESTION_TZ, month: 'long', day: 'numeric', year: 'numeric' }).format(d);
}

/** The reason a question closed with its card carries. */
export function closedWithCardReason(status: 'done' | 'abandoned', now: Date): string {
  return status === 'done' ? `Closed with its card on ${day(now)}.` : `Its card was dropped on ${day(now)}.`;
}

/** The note each other open card the question was blocking gets. Dox is named when he asked it. */
export function closedWithCardComment(question: string, card: { id: string; title: string }, doxAsked: boolean): string {
  const base = `The question "${question}" closed with its card ${card.title} (${CARD_URL}${card.id}), so this card no longer waits on it.`;
  return doxAsked ? `@Dox ${base} If the answer still matters, ask it again on the project. ~ Bast` : `${base} ~ Bast`;
}

export interface QuestionCloseResult {
  /** The questions withdrawn. */
  closed: string[];
  /** Cards moved out of blocked because nothing else held them. */
  released: string[];
  /** Cards that got the note. */
  told: string[];
}

/**
 * Close every open question homed on this card, now that the card is done or abandoned. A card in any other state is left
 * alone. Safe to call twice: only open questions are touched.
 */
export async function closeQuestionsWithCard(
  taskId: string,
  status: 'done' | 'abandoned',
  now: Date = new Date(),
  db: PrismaClient = prisma,
): Promise<QuestionCloseResult> {
  const result: QuestionCloseResult = { closed: [], released: [], told: [] };
  const reason = closedWithCardReason(status, now);
  // Most cards close with no question on them: no lock, no transaction.
  if (!(await db.taskQuestion.findFirst({ where: { task_id: taskId, state: 'open' }, select: { id: true } }))) return result;
  const flipped = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE`;
    const card = await tx.task.findUnique({ where: { id: taskId }, select: { id: true, title: true, status: true } });
    if (!card || !CLOSED.includes(card.status)) return null;
    const open = await tx.taskQuestion.findMany({
      where: { task_id: taskId, state: 'open' },
      select: { id: true, question: true, asked_by_user_id: true, asked_by_lane: true, blocks: { where: { is_deleted: false }, select: { id: true } } },
      orderBy: [{ position: 'asc' }, { created_at: 'asc' }],
    });
    const rows: typeof open = [];
    for (const q of open) {
      const n = await tx.taskQuestion.updateMany({ where: { id: q.id, state: 'open' }, data: { state: 'withdrawn', withdrawn_at: now, withdrawn_reason: reason } });
      if (n.count === 1) rows.push(q);
    }
    if (rows.length > 0) await releaseHoldIfLast(tx, taskId);
    return { card, rows };
  });
  if (!flipped) return result;

  for (const q of flipped.rows) {
    result.closed.push(q.id);
    result.released.push(...(await releaseQuestionDependents(q.id)));
    const doxAsked = q.asked_by_user_id === DOX_USER_ID || isDoxLaneValue(q.asked_by_lane);
    const content = closedWithCardComment(q.question, flipped.card, doxAsked);
    for (const b of q.blocks) {
      if (b.id === taskId) continue;
      try {
        const other = await db.task.findUnique({ where: { id: b.id }, select: { id: true, status: true, project_id: true, tags: true, is_deleted: true } });
        if (!other || other.is_deleted || CLOSED.includes(other.status)) continue;
        await db.comment.create({
          data: {
            task_id: other.id, user_id: BAST_USER_ID, content, mentioned_user_ids: doxAsked ? [DOX_USER_ID] : [],
            is_internal: true, client_visible: false, client_question: false, actor_lane: 'bast', chat_meta: { question: { id: q.id } },
          },
        });
        if (doxAsked) await markAskedDox(db, other, { userId: BAST_USER_ID, lane: 'bast' }, { mentionedUserIds: [DOX_USER_ID], content }, now);
        result.told.push(other.id);
      } catch (e) {
        // The question is closed and the card released; a missed note is logged, never a failed close.
        console.error('question close note failed', q.id, b.id, e);
      }
    }
  }
  result.released = Array.from(new Set(result.released));
  return result;
}
