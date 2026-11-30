/**
 * The release check as the doors use it: run checkReleaseYes (release-yes.ts, pure) and throw its refusal as an ApiError that carries what a
 * session needs to show Mike the why and ask again without another read (why, release_version, release_line; for card_changed also
 * what_changed, changes and triage_rev, as the Release tap answers). And the record of a release on Mike's yes: an internal comment quoting
 * Bast's question and Mike's answer, and a change line whose detail holds the whole contract (spec section 3.4, task b6ba58b0).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import type { HomeTriageCard } from '@/lib/home/types';
import { checkReleaseYes, RELEASE_YES_MESSAGES, type RefusalCode, type ReleaseAsk, type ReleaseReading } from './release-yes';
import { recentChanges, whatChanged, recordTriageChange, type Actor } from './triage-rev';

type Db = Pick<PrismaClient, '$queryRaw'>;

/** Throws the refusal for `code` as a plain ApiError with the card's why, release_version and release_line (and what changed, for card_changed). */
export async function throwReleaseRefusal(db: Db, code: RefusalCode, card: HomeTriageCard): Promise<never> {
  const message = RELEASE_YES_MESSAGES[code];
  if (code === 'said_at_future' || code === 'asked_after_answer') throw new ApiError(message, 400, code);
  const extra: Record<string, unknown> = { why: card.why, release_version: card.release_version, release_line: card.release_line };
  if (code === 'card_changed') {
    const lines = (await recentChanges(db, [card.task_id])).get(card.task_id) ?? [];
    Object.assign(extra, { what_changed: whatChanged(lines), changes: lines.map((l) => l.line), triage_rev: card.triage_rev });
  }
  throw new ApiError(message, 409, code, undefined, extra);
}

/** Runs the check; returns the reading on a clear yes, throws the plain refusal otherwise. */
export async function assertReleaseYes(db: Db, ask: ReleaseAsk, card: HomeTriageCard, now: Date): Promise<ReleaseReading> {
  const r = checkReleaseYes(ask, card, now);
  if (r.ok) return r.reading;
  return throwReleaseRefusal(db, r.code, card);
}

export type ReleaseDoor = 'front_session' | 'chat';

const doorName = (d: ReleaseDoor) => (d === 'chat' ? 'the chat' : 'the front session');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const iso = (v: string | null) => (v ? new Date(v).toISOString() : 'time not given');

function quoteBlocks(ask: ReleaseAsk): string {
  return `Bast asked (${ask.said_where}, ${iso(ask.asked_at)}):\n"${ask.question}"\n\nMike answered (${ask.said_where}, ${iso(ask.said_at)}):\n"${ask.answer}"`;
}

/** The comment as first written, before the card moves: a request on his yes, never a claim that anything was released. */
export function requestedYesComment(door: ReleaseDoor, ask: ReleaseAsk): string {
  return `${cap(doorName(door))} asked to release this card from Triage on Mike's yes.\n\n${quoteBlocks(ask)}`;
}

/** The comment once the release went through. */
export function yesComment(door: ReleaseDoor, ask: ReleaseAsk): string {
  return `Released from Triage by ${doorName(door)} on Mike's yes.\n\n${quoteBlocks(ask)}`;
}

/** The comment when the release returned an error and the card is out of Triage anyway: who moved it is not known, so it says so. */
export function failedYesComment(door: ReleaseDoor, ask: ReleaseAsk, code: string): string {
  return `${cap(doorName(door))} asked to release this card from Triage on Mike's yes, and that request returned an error (${code}). The card is out of Triage: this request or another release moved it.\n\n${quoteBlocks(ask)}`;
}

export interface ReleaseDetail {
  door: ReleaseDoor;
  conversation_id?: string | null;
  question_seq?: number | null;
  answer_seq?: number | null;
}

/** The change line "Released by <who> on Mike's yes", with the whole contract in detail: SELECT detail FROM triage_changes WHERE area = 'release'. */
export async function recordReleaseLine(db: PrismaClient, taskId: string, actor: Actor, ask: ReleaseAsk, d: ReleaseDetail): Promise<void> {
  const detail = {
    door: d.door,
    question: ask.question,
    answer: ask.answer,
    asked_at: ask.asked_at,
    said_at: ask.said_at,
    said_where: ask.said_where,
    release_version: ask.release_version,
    conversation_id: d.conversation_id ?? null,
    question_seq: d.question_seq ?? null,
    answer_seq: d.answer_seq ?? null,
  } satisfies Prisma.InputJsonValue;
  await recordTriageChange(db, taskId, 'release', `Released by ${actor.by} on Mike's yes`, actor, `"${ask.answer}" (${ask.said_where})`, detail);
}
