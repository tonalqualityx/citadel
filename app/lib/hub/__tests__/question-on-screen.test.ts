/**
 * Which open questions stay on Mike's screen (task 2fa90cb1): a question of his on a card that is done, dropped or deleted
 * closed with the card even when the close never ran on it; a question to a client still gates work, so it stays while open.
 */
import { describe, expect, it } from 'vitest';
import { questionOnScreen } from '../load';

const card = (status: string, is_deleted = false) => ({ status, is_deleted });

describe('questionOnScreen', () => {
  it('shows an open question on a live card or on the project', () => {
    expect(questionOnScreen({ state: 'open', task: card('in_progress') })).toBe(true);
    expect(questionOnScreen({ state: 'open', task: null })).toBe(true);
  });
  it('hides his question on a done, dropped or deleted card', () => {
    expect(questionOnScreen({ state: 'open', task: card('done') })).toBe(false);
    expect(questionOnScreen({ state: 'open', task: card('abandoned') })).toBe(false);
    expect(questionOnScreen({ state: 'open', task: card('not_started', true) })).toBe(false);
  });
  it('keeps an open question to a client after the card that sent it is done', () => {
    expect(questionOnScreen({ state: 'open', asked_of_contact_id: 'c1', task: card('done') })).toBe(true);
  });
  it('never shows a question that is not open', () => {
    for (const state of ['answered', 'withdrawn', 'defaulted']) expect(questionOnScreen({ state, task: card('in_progress') })).toBe(false);
  });
});
