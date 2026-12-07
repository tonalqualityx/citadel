/**
 * The release check: a Triage card leaves Triage through a session (the front session or the Citadel chat) only on Mike's clear yes,
 * given with the card's why in front of him, to the card as it stood when he saw it.
 *
 * Why: releasing starts work Mike hasn't agreed to yet. His release should be a deliberate choice made with the card's purpose in front
 * of him, never something an agent reads into his words.
 * Mike, front session, 2026-11-28: "No, you need clear "yes" in response to "should we release it?" or "release it" and never release
 * something automatically when I've just made a bunch of changes. I should always review the "why" before a release as well"
 *
 * Spec: ~/Documents/projects/release-deliberate-yes/architecture.md, section 4 (task b6ba58b0). This file is the one copy of the clear-yes
 * word lists and of `norm`; release.py and the chat hold no copy and only print what Citadel answers. Widening what counts as a clear yes is
 * one edit to the lists below and their test table, never a loosening to free text.
 *
 * Pure: no database. The doors (lib/front-session/release.ts, lib/bast-chat/release-yes.ts) load the card and call checkReleaseYes; the
 * thrown errors with their extra fields are built in release-yes-guard.ts.
 */
import { stripDashes } from '@/lib/bast-chat/strip-dashes';
import { RELEASE_REFUSALS } from './triage-kind';
import { CARD_CHANGED_MESSAGE } from './triage-copy';

export interface ReleaseAsk {
  /** Bast's message to Mike immediately before his answer, verbatim. */
  question: string;
  /** Mike's reply, exactly as he typed it. */
  answer: string;
  /** The card's release_version at the moment the question was sent: the version whose why was shown. */
  release_version: string;
  /** When Mike answered, ISO 8601 with a zone. */
  said_at: string;
  /** "Claude app, front session" or "Citadel chat". */
  said_where: string;
  /** When the question was sent, ISO with a zone; null when the door cannot know it. */
  asked_at: string | null;
}

export type ReleaseReading = 'yes_to_question' | 'release_instruction';

export type RefusalCode = 'needs_why' | 'said_at_future' | 'asked_after_answer' | 'card_changed' | 'why_not_shown' | 'not_clear_yes' | 'question_not_release';

export type ReleaseYesResult = { ok: true; reading: ReleaseReading } | { ok: false; code: RefusalCode; status: 400 | 409; message: string };

/**
 * Mike's own instruction to release: accepted as it stands, with the why shown in Bast's message just before. Built from word lists, never
 * free text: an optional yes ("yes", "yeah", "ok", ...), an optional "go ahead and" or "please", "release", what it releases ("it", "this",
 * "the card", ...), an optional "now". The whole answer must be one of these; "yes, release it and add billing" is still refused.
 * Mike, front session, 2026-12-06, answering "Should I release it?": "Yes, release this" (refused before the yes lead was allowed with every
 * object; task 576c36e3).
 */
const RELEASE_YES_LEADS = ['', 'yes ', 'yep ', 'yeah ', 'yup ', 'ok ', 'okay ', 'sure '] as const;
const RELEASE_LEADS = ['', 'go ahead and ', 'please '] as const;
const RELEASE_OBJECTS = ['it', 'this', 'that', 'the card', 'this card', 'that card'] as const;
const RELEASE_TAILS = ['', ' now'] as const;
export const RELEASE_PHRASES: readonly string[] = RELEASE_YES_LEADS.flatMap((y) =>
  RELEASE_LEADS.flatMap((l) => RELEASE_OBJECTS.flatMap((o) => RELEASE_TAILS.map((t) => `${y}${l}release ${o}${t}`))),
);

/** A bare yes: accepted only as the answer to a release question (RELEASE_QUESTIONS). */
export const YES_WORDS = ['yes', 'y', 'yep', 'yeah', 'yup', 'yes please', 'sure', 'ok', 'okay', 'go ahead', 'do it', 'approved', 'yes go ahead', 'yes do it'] as const;

/** The only release questions. A session asks the canonical "Should I release it?". Containing the word "release" is not enough. */
export const RELEASE_QUESTIONS = [
  'should i release it',
  'should i release it now',
  'shall i release it',
  'should i release this card',
  'do you want me to release it',
  'want me to release it',
  'ok to release it',
  'okay to release it',
  'release it',
] as const;

export const CANONICAL_RELEASE_QUESTION = 'Should I release it?';

const FUTURE_SKEW_MS = 5 * 60 * 1000;

export const RELEASE_YES_MESSAGES = {
  needs_why: RELEASE_REFUSALS.no_why.message,
  said_at_future: 'said_at is more than five minutes in the future.',
  asked_after_answer: "The question is dated after Mike's answer. Nothing was released.",
  card_changed: CARD_CHANGED_MESSAGE,
  why_not_shown: `Mike has not seen this card's why. Nothing was released. Show it to him and ask "${CANONICAL_RELEASE_QUESTION}".`,
  not_clear_yes: `Mike's words are not a clear yes to releasing. Nothing was released. Release only on his yes to "${CANONICAL_RELEASE_QUESTION}" or his own "release it".`,
  question_not_release: `His yes answers a question that is not about releasing. Nothing was released. Ask "${CANONICAL_RELEASE_QUESTION}" as your last question.`,
} as const satisfies Record<RefusalCode, string>;

/**
 * Text normalised for comparison, line breaks kept: NFKC, the chat's own scrubber (stored chat text has been through it, so the why is put
 * through it too), lower case, curly quotes and dashes made plain, the characters * _ ` > # " dropped, each run of white space made one space
 * (or one line break when it held one), trimmed.
 */
function normLines(s: string): string {
  return stripDashes(s.normalize('NFKC'))
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[*_`>#"]/g, '')
    .replace(/\s+/g, (m) => (m.includes('\n') ? '\n' : ' '))
    .trim();
}

/** `normLines` on one line: every line break a space. Same length as normLines(s), so positions line up. */
export function norm(s: string): string {
  return normLines(s).replace(/\n/g, ' ');
}

/** Mike's answer normalised: `norm`, then trailing . ! , and a trailing "please", "thanks" or "thank you" taken off. */
export function normAnswer(s: string): string {
  let n = norm(s);
  for (;;) {
    const before = n;
    n = n.replace(/[\s.!,]+$/, '');
    n = n.replace(/(?:^|[\s,])(?:please|thanks|thank you)$/, '').trim();
    if (n === before) return n;
  }
}

/** Commas do not change a phrase: "yes, do it" is "yes do it". */
const key = (s: string) => s.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
const RELEASE_SET = new Set<string>(RELEASE_PHRASES.map(key));
const YES_SET = new Set<string>(YES_WORDS.map(key));
const QUESTION_SET = new Set<string>(RELEASE_QUESTIONS.map(key));

/** How Mike's words read: his own release instruction, a bare yes, or neither. */
export function readAnswer(answer: string): 'release_instruction' | 'bare_yes' | null {
  const k = key(normAnswer(answer));
  if (RELEASE_SET.has(k)) return 'release_instruction';
  if (YES_SET.has(k)) return 'bare_yes';
  return null;
}

/**
 * The last question of Bast's message, normalised and without its question mark, and where it starts; null when the message does not end
 * with a question. A sentence starts after a line break or after . ! ? : ; followed by white space.
 */
export function lastQuestion(question: string): { text: string; start: number } | null {
  const q = normLines(question);
  if (!q.endsWith('?')) return null;
  let end = q.length;
  while (end > 0 && q[end - 1] === '?') end -= 1;
  let start = 0;
  for (let i = end - 1; i >= 0; i--) {
    const c = q[i];
    if (c === '\n' || ('.!?:;'.includes(c) && /\s/.test(q[i + 1] ?? ''))) {
      start = i + 1;
      break;
    }
  }
  while (start < end && /\s/.test(q[start])) start += 1;
  return { text: q.slice(start, end).trim(), start };
}

const refuse = (code: RefusalCode, status: 400 | 409 = 409): ReleaseYesResult => ({ ok: false, code, status, message: RELEASE_YES_MESSAGES[code] });

/**
 * The check, in order; the first failure is the answer.
 *   1. The card has a why.
 *   2. The times are in order: said_at at most five minutes ahead of now; asked_at, when given, not after said_at.
 *   3. The card is the one he saw: release_version matches.
 *   4. The why was shown: Bast's message holds the card's why.
 *   5. The answer is a clear yes: his own release instruction, or a bare yes (then 6).
 *   6. A bare yes answers a release question: the message's last sentence is a release question, it ends the message, and it comes after the why.
 */
export function checkReleaseYes(ask: ReleaseAsk, card: { why: string | null; release_version: string }, now: Date): ReleaseYesResult {
  if (card.why === null) return refuse('needs_why');
  const said = Date.parse(ask.said_at);
  if (!Number.isFinite(said) || said > now.getTime() + FUTURE_SKEW_MS) return refuse('said_at_future', 400);
  if (ask.asked_at !== null && Date.parse(ask.asked_at) > said) return refuse('asked_after_answer', 400);
  if (ask.release_version !== card.release_version) return refuse('card_changed');
  const why = norm(card.why);
  const q = norm(ask.question);
  const at = why === '' ? -1 : q.lastIndexOf(why);
  if (at < 0) return refuse('why_not_shown');
  const reading = readAnswer(ask.answer);
  if (reading === 'release_instruction') return { ok: true, reading: 'release_instruction' };
  if (reading === null) return refuse('not_clear_yes');
  const last = lastQuestion(ask.question);
  if (!last || !QUESTION_SET.has(key(last.text)) || last.start < at + why.length) return refuse('question_not_release');
  return { ok: true, reading: 'yes_to_question' };
}
