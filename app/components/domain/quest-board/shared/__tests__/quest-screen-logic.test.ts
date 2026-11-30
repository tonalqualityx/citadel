import { describe, expect, it } from 'vitest';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import { finisherFor } from '@/lib/quest-board/pool/pick';
import {
  battleLeft,
  battleShare,
  boardTally,
  calendarLines,
  cardNames,
  finisherEntryFor,
  formatMoneyShort,
  isExternalHref,
  isQuestVersion,
  splitActions,
  type CalendarEvent,
} from '../quest-screen-logic';

const fin = (id: string, kind: 'finisher' | 'celebration' = 'finisher'): QuestFlourishEntry => ({
  id,
  kind,
  scope: 'card',
  text: id,
  character: null,
  art: kind === 'finisher' ? { mark: 'x', stamp: null } : null,
  weight: 1,
  active: true,
  source: 'seed',
  added_by_user_id: null,
  added_by_lane: null,
  content_hash: id,
  created_at: '2026-11-29T00:00:00Z',
  updated_at: '2026-11-29T00:00:00Z',
});

describe('splitActions', () => {
  it('splits the server buttons into the emergency, work, quiet and undo rows, keeping the server order', () => {
    const s = splitActions([
      { id: 'handled', label: 'Handled' },
      { id: 'not_emergency', label: 'Not an emergency' },
      { id: 'answer', label: 'Yes', option_id: 'y' },
      { id: 'answer', label: 'No', option_id: 'n' },
      { id: 'talk', label: 'Talk it through' },
      { id: 'not_today', label: 'Not today' },
      { id: 'tomorrow', label: 'Tomorrow' },
    ]);
    expect(s.emergency.map((a) => a.id)).toEqual(['handled', 'not_emergency']);
    expect(s.primary.map((a) => a.option_id)).toEqual(['y', 'n']);
    expect(s.quiet.map((a) => a.id)).toEqual(['talk', 'not_today', 'tomorrow']);
    expect(s.undo).toBeNull();
  });

  it('puts Undo on its own', () => {
    expect(splitActions([{ id: 'reopen', label: 'Undo' }])).toEqual({ emergency: [], primary: [], quiet: [], undo: { id: 'reopen', label: 'Undo' } });
  });
});

describe('finisherEntryFor', () => {
  const pool = [fin('b'), fin('a'), fin('c'), fin('z', 'celebration')];

  it('is null for a card that is not finished', () => {
    expect(finisherEntryFor({ id: 'x', finished: null }, pool)).toBeNull();
  });

  it('uses the finisher stored with his tap', () => {
    expect(finisherEntryFor({ id: 'x', finished: { at: '', outcome: 'done', finisher_id: 'c' } }, pool)?.id).toBe('c');
  });

  it('falls back to the stable pick over finishers only when none is stored or the stored one is gone', () => {
    const expected = finisherFor('item-1', [fin('a'), fin('b'), fin('c')])?.id;
    expect(finisherEntryFor({ id: 'item-1', finished: { at: '', outcome: 'done', finisher_id: null } }, pool)?.id).toBe(expected);
    expect(finisherEntryFor({ id: 'item-1', finished: { at: '', outcome: 'done', finisher_id: 'retired' } }, pool)?.id).toBe(expected);
    expect(finisherEntryFor({ id: 'item-1', finished: { at: '', outcome: 'done', finisher_id: null } }, [fin('z', 'celebration')])).toBeNull();
  });
});

describe('calendarLines', () => {
  const ev = (id: string, start: string, end: string, allDay = false): CalendarEvent => ({
    id, title: id, starts_at: start, ends_at: end, all_day: allDay, meet_url: null, location: null,
  });

  it('puts all day first, then time order, marking past, now, the next one and later ones', () => {
    const now = new Date('2026-11-29T16:00:00Z');
    const lines = calendarLines(
      [
        ev('later', '2026-11-29T20:00:00Z', '2026-11-29T21:00:00Z'),
        ev('past', '2026-11-29T14:00:00Z', '2026-11-29T15:00:00Z'),
        ev('next', '2026-11-29T18:00:00Z', '2026-11-29T18:30:00Z'),
        ev('now', '2026-11-29T15:30:00Z', '2026-11-29T16:30:00Z'),
        ev('allday', '2026-11-29T05:00:00Z', '2026-11-30T05:00:00Z', true),
      ],
      now,
    );
    expect(lines.map((l) => `${l.event.id}:${l.when}`)).toEqual(['allday:now', 'past:past', 'now:now', 'next:next', 'later:later']);
  });

  it('is empty when the calendar could not be read', () => {
    expect(calendarLines(null, new Date())).toEqual([]);
  });
});

describe('battle and tally', () => {
  it('reads the shared minutes as a share and the minutes left, clamped', () => {
    expect(battleShare({ done_minutes: 45, goal_minutes: 180 })).toBe(0.25);
    expect(battleShare({ done_minutes: 400, goal_minutes: 180 })).toBe(1);
    expect(battleShare({ done_minutes: 10, goal_minutes: 0 })).toBe(0);
    expect(battleShare(null)).toBe(0);
    expect(battleLeft({ done_minutes: 45, goal_minutes: 180 })).toBe(135);
    expect(battleLeft({ done_minutes: 400, goal_minutes: 180 })).toBe(0);
  });

  it('counts every card on the board, later ones included', () => {
    expect(boardTally({ counts: { open: 5, finished: 2, not_today: 1, emergencies: 1 } })).toEqual({ done: 2, total: 8 });
    expect(boardTally(null)).toEqual({ done: 0, total: 0 });
  });
});

describe('small helpers', () => {
  it('knows the four version slugs and nothing else', () => {
    expect(['a', 'b', 'c', 'd'].every(isQuestVersion)).toBe(true);
    expect(isQuestVersion('e')).toBe(false);
    expect(isQuestVersion('')).toBe(false);
  });

  it('opens outside addresses in a new tab and keeps in-app paths in the app', () => {
    expect(isExternalHref('https://example.com')).toBe(true);
    expect(isExternalHref('/tasks/1')).toBe(false);
  });

  it('shortens money for a tight tile', () => {
    expect(formatMoneyShort(8901.06)).toBe('$8.9k');
    expect(formatMoneyShort(120000)).toBe('$120k');
    expect(formatMoneyShort(640)).toBe('$640');
  });

  it('names the card client, project, site in that order and skips the empty ones', () => {
    expect(cardNames({ client: { id: '1', name: 'Acme' }, project: null, site: { id: '2', name: 'acme.com', url: null } })).toEqual(['Acme', 'acme.com']);
  });
});
