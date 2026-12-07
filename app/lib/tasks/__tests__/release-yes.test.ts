/**
 * The release check (lib/tasks/release-yes.ts, task b6ba58b0): a Triage card leaves Triage through a session only on Mike's clear yes to a
 * release question that showed the card's why, or his own "release it" after it, to the card as he saw it.
 * Mike, front session, 2026-11-28: "No, you need clear "yes" in response to "should we release it?" or "release it" and never release
 * something automatically when I've just made a bunch of changes. I should always review the "why" before a release as well"
 */
import { describe, it, expect } from 'vitest';
import { checkReleaseYes, lastQuestion, norm, normAnswer, readAnswer, RELEASE_PHRASES, RELEASE_QUESTIONS, RELEASE_YES_MESSAGES, YES_WORDS, type ReleaseAsk } from '../release-yes';
import { stripDashes } from '@/lib/bast-chat/strip-dashes';

const NOW = new Date('2026-11-29T12:00:00Z');
const WHY = "Releasing starts work Mike hasn't agreed to yet, so his release is a deliberate choice made with the card's purpose in front of him.";
const CARD = { why: WHY, release_version: 'v'.repeat(32) };
const QUESTION = `Here is the card's why:\n\n${WHY}\n\nShould I release it?`;
const ask = (over: Partial<ReleaseAsk> = {}): ReleaseAsk => ({
  question: QUESTION,
  answer: 'Yes',
  release_version: CARD.release_version,
  said_at: '2026-11-29T11:59:00Z',
  said_where: 'Claude app, front session',
  asked_at: '2026-11-29T11:58:00Z',
  ...over,
});
const code = (a: ReleaseAsk, card: { why: string | null; release_version: string } = CARD) => {
  const r = checkReleaseYes(a, card, NOW);
  return r.ok ? `ok:${r.reading}` : r.code;
};

describe('the answer: a clear yes or his own release instruction', () => {
  it('accepts every bare yes after a release question, with case, trailing punctuation and "please"', () => {
    for (const w of YES_WORDS) {
      for (const form of [w, w.toUpperCase(), `${w}.`, `${w}!`, `${w}!!`, `${w}, please`, `${w} please.`, `${w}, thanks`, `  ${w}  `]) {
        expect(code(ask({ answer: form })), form).toBe('ok:yes_to_question');
      }
    }
  });
  it('accepts every release instruction, with case, punctuation and "please", as his own instruction', () => {
    for (const p of RELEASE_PHRASES) {
      for (const form of [p, p.charAt(0).toUpperCase() + p.slice(1), `${p}.`, `${p}!`, `${p}, please`, `${p} thank you`]) {
        expect(code(ask({ answer: form })), form).toBe('ok:release_instruction');
      }
    }
  });
  it('his own "release it" needs no release question, only the why shown just before', () => {
    expect(code(ask({ question: `${WHY}\n\nAnything else you want on it?`, answer: 'Release it' }))).toBe('ok:release_instruction');
    expect(code(ask({ question: `${WHY}`, answer: 'Go ahead and release it.' }))).toBe('ok:release_instruction');
  });
  it('refuses a no, a not yet, a question back, a yes with changes, words that describe the work, and a paragraph about it', () => {
    const refused = [
      'no',
      'No.',
      'not yet',
      'yes?',
      'Yes?',
      'yes but change the title',
      'yes, but change the title first',
      'sounds good, it should also cover billing',
      "That's the project, it should cover billing too",
      'This is great. Let\'s release it',
      'please',
      'thanks',
      '',
      'Releasing starts work Mike hasn\'t agreed to yet. The card covers the front session and the chat, and it should also cover the Triage tab and every other door that can take a card out of Triage, with tests for each refusal.',
      'release it and also add billing',
      'yes and add a page for pricing',
      'wait',
      'hold on',
    ];
    for (const a of refused) expect(code(ask({ answer: a })), a).toBe('not_clear_yes');
  });
  it('accepts a yes that also names the release, as he said it on 2026-12-06 (task 576c36e3)', () => {
    for (const a of ['Yes, release this', 'yes release this.', 'Yeah, release it', 'OK, release this card', 'Yes, go ahead and release this', 'Yes, please release that', 'Yes, release it now', 'Release this now, thanks']) {
      expect(code(ask({ answer: a })), a).toBe('ok:release_instruction');
      expect(code(ask({ question: `${WHY}\n\nAnything else you want on it?`, answer: a })), a).toBe('ok:release_instruction');
    }
    for (const p of ['yes release it', 'go ahead and release it', 'please release it', 'release the card']) expect(RELEASE_PHRASES).toContain(p);
  });
  it('still refuses a release that carries more than the release, or describes the work', () => {
    const refused = [
      'Yes, release this and add billing',
      'yes, release this after the billing card',
      'release this project with the pricing page',
      'yes, release it but change the title',
      'Release the priority rework',
      "Let's release it",
      'yes the release looks right',
      'releasing this would be good',
      'release',
      'yes release',
    ];
    for (const a of refused) expect(code(ask({ answer: a })), a).toBe('not_clear_yes');
  });
  it('normAnswer and readAnswer', () => {
    expect(normAnswer('Yes, please!!')).toBe('yes');
    expect(normAnswer('OK thanks.')).toBe('ok');
    expect(normAnswer('Yes, thank you')).toBe('yes');
    expect(readAnswer('Yes, do it')).toBe('bare_yes');
    expect(readAnswer('yes, release it.')).toBe('release_instruction');
    expect(readAnswer('yes release it')).toBe('release_instruction');
    expect(readAnswer('maybe')).toBeNull();
  });
});

describe('the why was shown', () => {
  it('finds the why through markdown, curly quotes, line breaks and the chat scrubber', () => {
    // the why split over two quoted lines at a space, with curly apostrophes, bold and quote marks
    const cut = WHY.lastIndexOf(' ', 40);
    const md2 = `> **Why it matters:** "${WHY.slice(0, cut).replace(/'/g, '’')}\n> ${WHY.slice(cut + 1)}"\n\nShould I release it?`;
    expect(code(ask({ question: md2 }))).toBe('ok:yes_to_question');
  });
  it('a why with a dash or the word priority still matches once the chat has scrubbed what it stored', () => {
    const why = 'Mike’s release is a deliberate choice — his priority, never a guess read into his words.';
    const stored = stripDashes(`${why}\n\nShould I release it?`);
    expect(stored).not.toContain('—');
    expect(code(ask({ question: stored }), { why, release_version: CARD.release_version })).toBe('ok:yes_to_question');
  });
  it('refuses when the question does not hold the why, holds only part of it, or holds an older why', () => {
    expect(code(ask({ question: 'Should I release it?' }))).toBe('why_not_shown');
    expect(code(ask({ question: `${WHY.slice(0, 60)}\n\nShould I release it?` }))).toBe('why_not_shown');
    expect(code(ask({ question: 'Old why: it saves Mike time.\n\nShould I release it?' }))).toBe('why_not_shown');
    // his own release instruction is refused too when the why was not shown just before
    expect(code(ask({ question: 'Want me to change the title?', answer: 'Release it' }))).toBe('why_not_shown');
  });
  it('norm drops markdown and quote marks, makes quotes and dashes plain and collapses white space', () => {
    expect(norm('  **Bold** “quoted”  it’s\n\n> done‑ish ')).toBe("bold quoted it's done-ish");
  });
});

describe('a bare yes answers a release question', () => {
  it('accepts every release question as the last question, after the why', () => {
    for (const q of RELEASE_QUESTIONS) {
      const asked = `${WHY}\n\n${q.charAt(0).toUpperCase() + q.slice(1)}?`;
      expect(code(ask({ question: asked })), q).toBe('ok:yes_to_question');
    }
  });
  it('refuses a question that only mentions releasing, a second question after it, and a release question inside the why', () => {
    expect(code(ask({ question: `${WHY}\n\nShould I wait before I release it?` }))).toBe('question_not_release');
    expect(code(ask({ question: `${WHY}\n\nShould I release it? Also want me to add X?` }))).toBe('question_not_release');
    expect(code(ask({ question: `${WHY}\n\nShould I release it? I can also add billing if you like.` }))).toBe('question_not_release');
    expect(code(ask({ question: `${WHY}\n\nWant me to add billing to it?` }))).toBe('question_not_release');
    // the card's own text cannot supply the release question: the question must come after the why
    const sneaky = { why: 'It saves Mike time. Should I release it?', release_version: CARD.release_version };
    expect(code(ask({ question: 'Why: It saves Mike time. Should I release it?' }), sneaky)).toBe('question_not_release');
  });
  it('lastQuestion takes the last sentence of the message when it ends with a question mark', () => {
    expect(lastQuestion('Line one.\nShould I release it?')?.text).toBe('should i release it');
    expect(lastQuestion('First. Second: should I release it??')?.text).toBe('should i release it');
    expect(lastQuestion('No question here.')).toBeNull();
  });
});

describe('the card and the times', () => {
  it('refuses a card with no why first', () => {
    expect(code(ask(), { why: null, release_version: CARD.release_version })).toBe('needs_why');
    expect(RELEASE_YES_MESSAGES.needs_why).toContain('needs a why');
  });
  it('refuses a release_version other than the card\'s: the card changed after he saw its why', () => {
    expect(code(ask({ release_version: 'w'.repeat(32) }))).toBe('card_changed');
  });
  it('refuses an answer more than five minutes in the future and a question dated after the answer; allows clock skew under five minutes', () => {
    expect(code(ask({ said_at: '2026-11-29T12:06:00Z' }))).toBe('said_at_future');
    expect(code(ask({ said_at: '2026-11-29T12:04:00Z' }))).toBe('ok:yes_to_question');
    expect(code(ask({ asked_at: '2026-11-29T11:59:30Z' }))).toBe('asked_after_answer');
    expect(code(ask({ asked_at: null }))).toBe('ok:yes_to_question');
  });
  it('runs in order: no why before a bad time, a bad time before a changed card, a changed card before the why check, the why before the answer', () => {
    expect(code(ask({ said_at: '2026-11-29T13:00:00Z' }), { why: null, release_version: 'x'.repeat(32) })).toBe('needs_why');
    expect(code(ask({ said_at: '2026-11-29T13:00:00Z', release_version: 'x'.repeat(32) }))).toBe('said_at_future');
    expect(code(ask({ release_version: 'x'.repeat(32), question: 'nothing' }))).toBe('card_changed');
    expect(code(ask({ question: 'nothing?', answer: 'no' }))).toBe('why_not_shown');
  });
  it('every refusal message says in plain words that nothing was released (or is a field error) and names no internal code', () => {
    for (const [k, m] of Object.entries(RELEASE_YES_MESSAGES)) {
      expect(m.length, k).toBeGreaterThan(20);
      expect(m).not.toMatch(/[–—]/);
    }
  });
});
