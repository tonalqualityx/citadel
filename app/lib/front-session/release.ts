/**
 * The front session's one write: release a Triage card on Mike's clear yes (project "Front session for Bast", 1e374bad; Mike, 2026-11-24:
 * "The bast session will need to be able to release triage cards").
 *
 * The front session is the Bast session Mike talks to from his phone. It takes his direction and files cards; it does no work itself. Its
 * key carries the enforced `front-session` lane. A release goes through only on Mike's deliberate yes with the card's why in front of him
 * (Mike, front session, 2026-11-28: "No, you need clear "yes" in response to "should we release it?" or "release it" and never release
 * something automatically when I've just made a bunch of changes. I should always review the "why" before a release as well"; task b6ba58b0).
 * The request carries the question Bast asked (with the why in it), Mike's answer as he typed it, the release_version of the card as shown,
 * and where and when (handbook section 5). Citadel:
 *   1. checks it (lib/tasks/release-yes.ts): a why, the times in order, the card unchanged since the version shown, the why in the question,
 *      and an answer that is his own "release it" or a bare yes to a release question. Any refusal changes nothing;
 *   2. releases the card exactly as his Release tap does (releaseCard in lib/tasks/triage.ts, run as Mike, so the 72 hour Undo on his home
 *      screen covers it and the release_version check runs again at the move);
 *   3. records the question and his answer on the card: an internal comment written first as a request (so a card never leaves Triage
 *      without it), reworded as the release once the move is confirmed, taken back out if the card never moved, and reworded as a failed
 *      request if the call failed with the card out of Triage; after the release a change line names the front session, its detail the
 *      whole contract.
 * mayLeaveTriage (lib/services/task-patch.ts) is unchanged: this lane can never move a status through PATCH /api/tasks/:id.
 */
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import type { AuthPayload } from '@/lib/auth/middleware';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { releaseCard } from '@/lib/tasks/triage';
import { loadCards } from '@/lib/tasks/triage-card';
import { actorOf } from '@/lib/tasks/triage-rev';
import type { ReleaseAsk, ReleaseReading } from '@/lib/tasks/release-yes';
import { assertReleaseYes, failedYesComment, recordReleaseLine, requestedYesComment, yesComment } from '@/lib/tasks/release-yes-guard';
import type { HomeActResponse } from '@/lib/home/types';
import { FRONT_SESSION_LANE, isFrontSessionCaller } from './identity';

export { FRONT_SESSION_LANE, isFrontSessionCaller };
export const FRONT_SESSION_ONLY = "Only the front session's key releases a card this way.";
export const RELEASE_NEEDS_QUESTION = 'Send the question you asked Mike and his answer (question, answer, release_version). Nothing was released.';

const text = (max: number, what: string) =>
  z
    .string({ message: `Send ${what}.` })
    .transform((v) => v.trim())
    .pipe(z.string().min(1, `Send ${what}.`).max(max, `${what} is at most ${max} characters.`));

const isoWithZone = (what: string) => z.string({ message: `Send ${what}.` }).datetime({ offset: true, message: `${what} is an ISO 8601 date and time with a zone.` });

export const releaseOnYesSchema = z
  .object({
    /** Bast's message to Mike just before his answer, verbatim: the card's why, then "Should I release it?". */
    question: text(8000, 'the question you asked Mike'),
    /** Mike's reply, exactly as he typed it. */
    answer: text(2000, "Mike's answer"),
    /** The card's release_version when the question was sent: the version whose why he saw. */
    release_version: z.string({ message: 'Send the release_version of the card you showed Mike.' }).min(8).max(64),
    /** When he answered, ISO 8601 with a zone; at most five minutes ahead of the server clock (clock skew). */
    said_at: isoWithZone('when Mike answered (said_at)'),
    /** Where he answered: "Claude app, front session". */
    said_where: text(200, 'where Mike said it'),
    /** When the question was sent, ISO 8601 with a zone. Optional: recorded for the audit and checked for order. */
    asked_at: isoWithZone('when you asked (asked_at)').optional(),
  })
  .strict();

export type ReleaseOnYes = z.infer<typeof releaseOnYesSchema>;

/** The body as the release check reads it. */
export function askOf(input: ReleaseOnYes): ReleaseAsk {
  return { question: input.question, answer: input.answer, release_version: input.release_version, said_at: input.said_at, said_where: input.said_where, asked_at: input.asked_at ?? null };
}

/** The old body ({mike_words, ...}) and any body without both the question and the answer: 400 release_needs_question. */
function assertHasQuestion(body: unknown): void {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return; // the schema answers its own 400
  const b = body as Record<string, unknown>;
  if ('mike_words' in b || !('question' in b) || !('answer' in b)) throw new ApiError(RELEASE_NEEDS_QUESTION, 400, 'release_needs_question');
}

export interface ReleaseOnYesResult {
  release: HomeActResponse;
  comment_id: string;
  reading: ReleaseReading;
}

/** The record of the question and his answer on the card, worded as a request. Written BEFORE the card moves. */
export async function recordRequest(db: PrismaClient, taskId: string, auth: AuthPayload, ask: ReleaseAsk): Promise<{ id: string }> {
  return db.comment.create({
    data: { task_id: taskId, user_id: auth.userId, content: requestedYesComment('front_session', ask), is_internal: true, client_visible: false, actor_lane: FRONT_SESSION_LANE },
    select: { id: true },
  });
}

export async function releaseOnMikesYes(
  db: PrismaClient,
  auth: AuthPayload,
  taskId: string,
  body: unknown,
  now: Date = new Date(),
  opts: { record?: typeof recordRequest; release?: typeof releaseCard; finish?: (commentId: string, content: string | null) => Promise<unknown> } = {},
): Promise<ReleaseOnYesResult> {
  if (!isFrontSessionCaller(auth)) throw new ApiError(FRONT_SESSION_ONLY, 403, 'front_session_only');
  assertHasQuestion(body);
  const input = releaseOnYesSchema.parse(body);
  const ask = askOf(input);
  const [card] = await loadCards(db, [taskId]);
  if (!card) throw new ApiError('That card is not in Triage.', 404, 'not_in_triage');
  // The check runs before anything is written: a refusal leaves the card exactly as it was.
  const reading = await assertReleaseYes(db, ask, card, now);
  // Order matters: the record goes on the card first, worded as a request, so no card is ever out of Triage without it (releaseCard writes
  // through the one task patch path, outside any transaction, so the two cannot share one). Only after the move is confirmed does the
  // comment say "Released"; if that rewording fails, the card still carries an accurate request. A comment does not change release_version.
  const finish =
    opts.finish ??
    ((id: string, content: string | null) => (content === null ? db.comment.delete({ where: { id } }) : db.comment.update({ where: { id }, data: { content } })));
  const comment = await (opts.record ?? recordRequest)(db, taskId, auth, ask);
  let release: HomeActResponse;
  try {
    // Run as Mike, the same call his Release tap makes; it refuses an unsorted card, a quote project and a card changed since the version shown.
    release = await (opts.release ?? releaseCard)(db, MIKE_USER_ID, taskId, ask.release_version, now);
  } catch (error) {
    // Still in Triage: nothing moved, so the request is taken back out. Out of Triage (this release failed after its move, or a concurrent
    // release won): the record stays, reworded to say the request returned an error and the card moved, by whom unknown.
    const still = await db.task.findUnique({ where: { id: taskId }, select: { status: true } }).catch(() => null);
    const code = error instanceof ApiError && error.code ? error.code : 'error';
    if (still) {
      await finish(comment.id, still.status === 'triage' ? null : failedYesComment('front_session', ask, code)).catch((e) =>
        console.error('[front-session] could not correct the record of a release that failed', { taskId, comment_id: comment.id, e }),
      );
    }
    throw error;
  }
  await finish(comment.id, yesComment('front_session', ask)).catch((e) => console.error('[front-session] release went through but its comment still reads as a request', { taskId, comment_id: comment.id, e }));
  try {
    await recordReleaseLine(db, taskId, await actorOf(auth, db), ask, { door: 'front_session' });
  } catch (e) {
    console.error('[front-session] release change line not written', { taskId, e });
  }
  return { release, comment_id: comment.id, reading };
}
