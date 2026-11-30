/**
 * The Citadel chat's release goes through the same check as the front session's (lib/tasks/release-yes.ts; task b6ba58b0).
 *
 * Mike, front session, 2026-11-28: "No, you need clear "yes" in response to "should we release it?" or "release it" and never release
 * something automatically when I've just made a bunch of changes. I should always review the "why" before a release as well"
 *
 * The chat sends no question and no answer: Citadel reads both from its own record of the conversation, so the chat can paraphrase neither.
 *   - the answer is Mike's newest message the daemon has picked up (role mike, kind text, delivered_at set);
 *   - the question is Bast's last message before it (role assistant, kind text, seq below the answer's). The why and the question must be in
 *     that one message; a why sent earlier does not count.
 * A newer "wait, no" from Mike becomes the answer and is refused as not a clear yes, which is the safe outcome.
 * The chat releases one card at a time: triage_release and triage_release_plan are refused from the chat (Mike's own taps keep both).
 */
import type { PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { loadCards } from '@/lib/tasks/triage-card';
import type { ReleaseAsk, ReleaseReading } from '@/lib/tasks/release-yes';
import { assertReleaseYes, failedYesComment, recordReleaseLine, requestedYesComment, throwReleaseRefusal, yesComment } from '@/lib/tasks/release-yes-guard';
import type { Actor } from '@/lib/tasks/triage-rev';
import { isChatUuid } from './worker-kit';

export const CHAT_SAID_WHERE = 'Citadel chat';
export const CHAT_RELEASE_LANE = 'bast-chat';
export const RELEASE_CARD_ONLY_TEXT = "The chat releases one card at a time, on Mike's yes to that card. Use triage_release_card. Nothing was released.";
const CHAT_ACTOR: Actor = { by: 'the chat', userId: BAST_USER_ID, lane: CHAT_RELEASE_LANE };

type Db = PrismaClient;

export interface ChatRelease {
  conversationId: string;
  taskId: string;
  ask: ReleaseAsk;
  reading: ReleaseReading;
  questionSeq: number;
  answerSeq: number;
}

const textOf = (payload: unknown) => {
  const t = payload && typeof payload === 'object' ? (payload as { text?: unknown }).text : undefined;
  return typeof t === 'string' ? t : '';
};

/**
 * Run before a chat op is applied. Returns null for every op that is not a release; throws a plain refusal for a release the check refuses;
 * returns what the release record needs for a release it accepts.
 */
export async function assertChatReleaseYes(db: Db, conversationId: string, opName: string, rawInput: unknown, now: Date): Promise<ChatRelease | null> {
  if (opName !== 'home') return null;
  const input = rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  const action = input.action;
  if (action === 'triage_release' || action === 'triage_release_plan') throw new ApiError(RELEASE_CARD_ONLY_TEXT, 409, 'release_card_only');
  if (action !== 'triage_release_card') return null;
  const ids = input.task_ids;
  const taskId = Array.isArray(ids) && ids.length === 1 && isChatUuid(ids[0]) ? ids[0] : null;
  const version = typeof input.release_version === 'string' && input.release_version.length >= 8 && input.release_version.length <= 64 ? input.release_version : null;
  // Never let a release past this check on a shape it could not read.
  if (!taskId || !version) throw new ApiError('triage_release_card takes the one task id of the card and the release_version you showed Mike. Nothing was released.', 400, 'bad_release');
  const [card] = await loadCards(db, [taskId]);
  if (!card) throw new ApiError('That card is not in Triage.', 404, 'not_in_triage');
  const answer = await db.bastChatEvent.findFirst({
    where: { conversation_id: conversationId, role: 'mike', kind: 'text', delivered_at: { not: null } },
    orderBy: { seq: 'desc' },
    select: { seq: true, payload: true, created_at: true },
  });
  if (!answer || textOf(answer.payload).trim() === '') return throwReleaseRefusal(db, 'not_clear_yes', card);
  const question = await db.bastChatEvent.findFirst({
    where: { conversation_id: conversationId, role: 'assistant', kind: 'text', seq: { lt: answer.seq } },
    orderBy: { seq: 'desc' },
    select: { seq: true, payload: true, created_at: true },
  });
  if (!question || textOf(question.payload).trim() === '') return throwReleaseRefusal(db, 'why_not_shown', card);
  const ask: ReleaseAsk = {
    question: textOf(question.payload),
    answer: textOf(answer.payload),
    release_version: version,
    said_at: answer.created_at.toISOString(),
    said_where: CHAT_SAID_WHERE,
    asked_at: question.created_at.toISOString(),
  };
  const reading = await assertReleaseYes(db, ask, card, now);
  return { conversationId, taskId, ask, reading, questionSeq: question.seq, answerSeq: answer.seq };
}

/** The record of the question and his answer, worded as a request, written BEFORE the release runs so a card never leaves Triage without it. */
export async function recordChatRequest(db: Db, r: ChatRelease): Promise<{ id: string }> {
  return db.comment.create({
    data: { task_id: r.taskId, user_id: BAST_USER_ID, content: requestedYesComment('chat', r.ask), is_internal: true, client_visible: false, actor_lane: CHAT_RELEASE_LANE },
    select: { id: true },
  });
}

/**
 * After the op: when the card left Triage, the request becomes the release record and the change line is written with the contract in its
 * detail; when it is still in Triage (a proposal waiting for Mike's tap, or nothing moved), the request comes back out: his tap is his own act.
 * When the op threw, `failedCode` is its code: a card out of Triage keeps the record worded as a failed request. Logged, never fatal.
 */
export async function settleChatRelease(db: Db, r: ChatRelease, commentId: string, failedCode: string | null = null): Promise<void> {
  try {
    const now = await db.task.findUnique({ where: { id: r.taskId }, select: { status: true } });
    if (!now) return;
    if (now.status === 'triage') {
      await db.comment.delete({ where: { id: commentId } });
      return;
    }
    if (failedCode !== null) {
      await db.comment.update({ where: { id: commentId }, data: { content: failedYesComment('chat', r.ask, failedCode) } });
      return;
    }
    await db.comment.update({ where: { id: commentId }, data: { content: yesComment('chat', r.ask) } });
    await recordReleaseLine(db, r.taskId, CHAT_ACTOR, r.ask, { door: 'chat', conversation_id: r.conversationId, question_seq: r.questionSeq, answer_seq: r.answerSeq });
  } catch (e) {
    console.error('[bast-chat] the record of a release on Mike\'s yes was not settled', { task_id: r.taskId, comment_id: commentId, e });
  }
}
