import { describe, it, expect } from 'vitest';
import { noteRef, uuidV5 } from '../ids';
import { heldForAdminDay, nextAdminDay } from '../admin-day';
import { parseBoardRef } from '@/lib/quest-board/ref';

describe('uuidV5', () => {
  it('matches the RFC 4122 test vector (DNS namespace, www.example.com)', () => {
    expect(uuidV5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
  });
  it('gives a stable board note ref', () => {
    const ref = noteRef('triage:2026-12-07');
    expect(ref).toBe(noteRef('triage:2026-12-07'));
    expect(ref).not.toBe(noteRef('triage:2026-12-08'));
    expect(parseBoardRef(ref)).toMatchObject({ kind: 'note' });
  });
});

describe('nextAdminDay (spec 7.5)', () => {
  const tz = 'America/New_York';
  const now = new Date('2026-12-07T14:00:00.000Z');
  it('the next "Admin day" event within 45 days', () => {
    expect(nextAdminDay([{ title: 'Admin day', starts_at: '2026-12-18T14:00:00.000Z' }, { title: 'Lunch', starts_at: '2026-12-09T17:00:00.000Z' }], now, tz)).toBe('2026-12-18');
  });
  it('else the first business day of next month', () => {
    expect(nextAdminDay([], now, tz)).toBe('2027-01-01');
    expect(nextAdminDay([], new Date('2026-07-10T14:00:00.000Z'), tz)).toBe('2026-08-03');
  });
  it('an admin day more than 45 days out does not count', () => {
    expect(nextAdminDay([{ title: 'Admin day', starts_at: '2027-03-01T14:00:00.000Z' }], now, tz)).toBe('2027-01-01');
  });
});

describe('heldForAdminDay (question 23)', () => {
  const tz = 'America/New_York';
  it('only a card tagged admin is ever held', () => {
    expect(heldForAdminDay(['client-reply'], null, '2026-12-18', tz)).toBe(false);
    expect(heldForAdminDay(['personal'], null, '2026-12-18', tz)).toBe(true);
  });
  it('an outside deadline on or before the admin day keeps it listed', () => {
    expect(heldForAdminDay(['admin'], new Date('2026-12-15T17:00:00.000Z'), '2026-12-18', tz)).toBe(false);
    expect(heldForAdminDay(['admin'], new Date('2027-01-15T17:00:00.000Z'), '2026-12-18', tz)).toBe(true);
  });
});
