import { describe, it, expect } from 'vitest';
import { lineWords, minutesWords, moneyWords, stillWords, waitsWords } from '../copy';
import type { PriorityLine } from '../types';

function line(over: Partial<PriorityLine> = {}): PriorityLine {
  return {
    unit_key: 'project:p',
    kind: 'project',
    title: 'Stronghold',
    client_id: null,
    project_id: 'p',
    site_id: null,
    money: { amount: 4500, basis: 'scheduled_invoice', at_finish: true },
    still: { since: '2026-11-25T00:00:00.000Z', days: 12, basis: 'movement' },
    waits_on: { who: 'mike', name: null, since: null },
    move: { ref: 'task:a', text: 'Look over the staged site before Brian sees it', ask_kind: 'review', minutes: 20, minutes_basis: 'estimate', real_action: true },
    members: ['task:a'],
    checked_at: '2026-12-07T00:00:00.000Z',
    ...over,
  };
}

describe('lineWords (spec 6.4)', () => {
  it('reads like the spec example', () => {
    expect(lineWords(line())).toEqual({
      title: 'Stronghold',
      move: 'Look over the staged site before Brian sees it',
      minutes: '20 min',
      money: '$4,500 at the finish',
      still: 'Still 12 days',
      waits: 'Waits on you',
    });
  });

  it('no move: no move words and no minutes', () => {
    const w = lineWords(line({ move: null, waits_on: { who: 'client', name: 'Brian', since: null } }));
    expect(w.move).toBe('');
    expect(w.minutes).toBe('');
    expect(w.waits).toBe('Waits on Brian');
  });

  it('carries no dash and no internal word', () => {
    const all = Object.values(lineWords(line())).join(' ');
    expect(all).not.toMatch(/[–—]| - |\b(rung|unit|tier|score)\b/i);
  });
});

describe('the parts', () => {
  it('minutes', () => {
    expect(minutesWords(5)).toBe('5 min');
    expect(minutesWords(60)).toBe('1 hr');
    expect(minutesWords(95)).toBe('1 hr 35 min');
  });
  it('money: a fact that cannot be read shows as missing, not a number', () => {
    expect(moneyWords({ kind: 'project', money: { amount: null, basis: 'unknown', at_finish: false } })).toBe('Money not known');
    expect(moneyWords({ kind: 'project', money: { amount: null, basis: 'none', at_finish: false } })).toBe('No fee');
    expect(moneyWords({ kind: 'person', money: { amount: null, basis: 'none', at_finish: false } })).toBe('');
    expect(moneyWords({ kind: 'person', money: { amount: 1200, basis: 'unpaid_invoice', at_finish: false } })).toBe('$1,200 owed');
    expect(moneyWords({ kind: 'project', money: { amount: 900, basis: 'milestone', at_finish: false } })).toBe('$900');
  });
  it('still', () => {
    expect(stillWords({ still: { since: null, days: null, basis: 'movement' } })).toBe('No movement recorded');
    expect(stillWords({ still: { since: 'x', days: 0, basis: 'movement' } })).toBe('Moved today');
    expect(stillWords({ still: { since: 'x', days: 1, basis: 'movement' } })).toBe('Still 1 day');
    expect(stillWords({ still: { since: 'x', days: 3, basis: 'waiting_since' } })).toBe('Waiting 3 days');
    expect(stillWords({ still: { since: 'x', days: 2, basis: 'created' } })).toBe('Open 2 days');
  });
  it('waits', () => {
    expect(waitsWords({ waits_on: { who: 'staff', name: 'Sabeen', since: null } })).toBe('Waits on Sabeen');
    expect(waitsWords({ waits_on: { who: 'agent', name: 'Dox', since: null } })).toBe('Waits on Dox');
    expect(waitsWords({ waits_on: { who: 'client', name: null, since: null } })).toBe('Waits on the client');
    expect(waitsWords({ waits_on: { who: 'nobody', name: null, since: null } })).toBe('Waits on nobody');
  });
});
