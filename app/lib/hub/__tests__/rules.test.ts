/**
 * The hub's pure rules: Not now's return times (spec 7.1) with business days and a real date, real dates only (7.5), the key
 * grammar (2, 4.2), and the copy (10, "Words").
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { returnFor } from '../not-now';
import { projectRealDate, taskRealDate, earliestDate } from '../dates';
import { isHubKey, keyTarget } from '../keys';
import { notNowToast, restLine, trustLine, handoffComment } from '../copy';
import { addBusinessDaysYmd, atLocalHour, businessDayBeforeYmd } from '../time';

const NY = 'America/New_York';
const at = (s: string) => new Date(s);

describe('Not now returns (7.1)', () => {
  it('bump 1: 05:00 his time the next business day; a Friday goes to Monday', () => {
    expect(returnFor(1, at('2027-01-13T20:00:00Z'), NY).return_at.toISOString()).toBe('2027-01-14T10:00:00.000Z'); // Wed -> Thu 5am EST
    expect(returnFor(1, at('2027-01-15T15:00:00Z'), NY).return_at.toISOString()).toBe('2027-01-18T10:00:00.000Z'); // Fri -> Mon
    expect(returnFor(1, at('2027-01-16T15:00:00Z'), NY).return_at.toISOString()).toBe('2027-01-18T10:00:00.000Z'); // Sat -> Mon
  });

  it('a Not now late in the evening counts from his own day, not the UTC day', () => {
    // Thu 23:30 in New York is Fri 04:30 UTC: the next business day is Friday, 05:00.
    expect(returnFor(1, at('2027-01-15T04:30:00Z'), NY).return_at.toISOString()).toBe('2027-01-15T10:00:00.000Z');
  });

  it('bump 2: three business days later', () => {
    expect(returnFor(2, at('2027-01-14T15:00:00Z'), NY).return_at.toISOString()).toBe('2027-01-19T10:00:00.000Z'); // Thu -> Tue
  });

  it('bump 3 and later: handed to Dox and held at most ten business days', () => {
    const r = returnFor(3, at('2027-01-14T15:00:00Z'), NY);
    expect(r.handoff).toBe(true);
    expect(r.return_at.toISOString()).toBe('2027-01-28T10:00:00.000Z');
    expect(returnFor(4, at('2027-01-14T15:00:00Z'), NY).handoff).toBe(true);
    expect(returnFor(2, at('2027-01-14T15:00:00Z'), NY).handoff).toBe(false);
  });

  it('an incident comes back two hours later', () => {
    expect(returnFor(1, at('2027-01-14T15:00:00Z'), NY, { incident: true }).return_at.toISOString()).toBe('2027-01-14T17:00:00.000Z');
  });

  it('a real date pulls the return to 05:00 the business day before it', () => {
    const r = returnFor(2, at('2027-01-14T15:00:00Z'), NY, { realDate: at('2027-01-18T22:00:00Z') }); // due Mon; normal return Tue
    expect(r.return_at.toISOString()).toBe('2027-01-15T10:00:00.000Z'); // Fri 5am
    expect(r.held_by_date).toBe(true);
    const later = returnFor(1, at('2027-01-14T15:00:00Z'), NY, { realDate: at('2027-02-10T22:00:00Z') });
    expect(later.held_by_date).toBe(false);
  });

  it('daylight saving: 05:00 stays 05:00 across the March change', () => {
    expect(atLocalHour('2027-03-15', 5, NY).toISOString()).toBe('2027-03-15T09:00:00.000Z');
    expect(addBusinessDaysYmd('2027-03-12', 1)).toBe('2027-03-15');
    expect(businessDayBeforeYmd('2027-03-15')).toBe('2027-03-12');
  });
});

describe('real dates only (7.5)', () => {
  it('a task shows only its hard due date, with its source', () => {
    expect(taskRealDate({ hard_due_at: null, hard_due_source: null })).toBeNull();
    expect(taskRealDate({ hard_due_at: at('2027-01-19T17:00:00Z'), hard_due_source: 'Client email, Dec 16' })).toEqual({ at: '2027-01-19T17:00:00.000Z', label: 'Jan 19', source: 'Client email, Dec 16' });
    // a hard date nobody named the source of is not shown (step 2)
    expect(taskRealDate({ hard_due_at: at('2027-01-19T17:00:00Z'), hard_due_source: null })).toBeNull();
    expect(taskRealDate({ hard_due_at: at('2027-01-19T17:00:00Z'), hard_due_source: '   ' })).toBeNull();
  });

  it('a project date shows only from a deal, a SOW, a client email or Mike', () => {
    const target = at('2027-01-19T00:00:00Z');
    for (const kind of ['deal', 'sow', 'client_email', 'mike']) expect(projectRealDate(target, { kind, label: 'x' })?.label).toBe('Jan 19');
    expect(projectRealDate(target, { kind: 'plan', label: 'x' })).toBeNull();
    expect(projectRealDate(target, null)).toBeNull();
    expect(projectRealDate(null, { kind: 'deal', label: 'x' })).toBeNull();
  });

  it('the earliest wins', () => {
    expect(earliestDate([null, { at: '2027-02-01T00:00:00Z', label: 'b', source: 's' }, { at: '2027-01-01T00:00:00Z', label: 'a', source: 's' }])?.label).toBe('a');
  });
});

describe('keys (2, 4.2)', () => {
  const U = '3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
  it('takes item refs and card keys, refuses the rest', () => {
    for (const k of [`task:${U}`, `question:${U}`, `note:${U}`, `site:${U}`, 'thread:mike@example.test:abc123', 'report:for-mike-x--2tKP', `c:project:${U}`, `c:client:${U}`, `c:incident:site:${U}`, `c:deal:unit:project:${U}`, `c:deal:unit:item:task:${U}`, 'c:person:email:sam@example.test', `c:person:contact:${U}`, `c:item:task:${U}`, 'c:admin', 'c:emails', 'c:money']) {
      expect(isHubKey(k), k).toBe(true);
    }
    for (const k of ['', 'task:nope', `c:project:${U} `, 'c:other:x', 'report:', `c:item:c:admin`, 'x'.repeat(301), 42]) expect(isHubKey(k), String(k)).toBe(false);
  });

  it('resolves what a key points at', () => {
    expect(keyTarget(`c:item:task:${U}`)).toEqual({ kind: 'task', id: U });
    expect(keyTarget(`c:deal:unit:project:${U}`)).toEqual({ kind: 'project', id: U });
    expect(keyTarget('thread:m@example.test:t9')).toMatchObject({ kind: 'thread', account: 'm@example.test', thread_id: 't9' });
    expect(keyTarget('c:admin')).toEqual({ kind: 'none' });
  });
});

describe('words (10)', () => {
  it('copy.ts has no dash, no score, no streak, no points, no rung', () => {
    const src = readFileSync(join(__dirname, '..', 'copy.ts'), 'utf8');
    const strings = [...src.matchAll(/'([^'\\]|\\.)*'|`([^`\\]|\\.)*`/g)].map((m) => m[0]);
    for (const s of strings) {
      expect(s, s).not.toMatch(/[–—]|\s-\s/);
      expect(s.toLowerCase(), s).not.toMatch(/\b(score|streak|points?|rung|tier)\b/);
    }
  });

  it('the toasts, the rest line, the trust line and the handoff note', () => {
    expect(notNowToast([{ return_at: '2027-01-15T10:00:00Z', handed_to_dox: false, held_by_date: false, new_cleared: false }, { return_at: '2027-01-15T10:00:00Z', handed_to_dox: false, held_by_date: false, new_cleared: false }], NY, at('2027-01-14T15:00:00Z'))).toBe('Cleared 2. Back in front of you Fri, Jan 15.');
    expect(notNowToast([{ return_at: null, handed_to_dox: true, held_by_date: false, new_cleared: false }], NY)).toMatch(/goes to Dox/);
    expect(restLine({ waiting_on_others: 51, moving_without_you: 2, held_for_admin_day: 0, put_off: 3 })).toBe('51 waiting on others. 2 moving without you. 3 put off.');
    expect(trustLine('2027-01-14T10:00:00Z', '2027-01-14T14:41:00Z', NY, at('2027-01-14T15:00:00Z'))).toBe('This morning’s list. Built 5:00 am today, Thu Jan 14. Read from Citadel 9:41 am.');
    const c = handoffComment('wrong', 'not_mine', ['not_mine'], 'Sabeen has it');
    expect(c).toMatch(/^@Dox Mike marked this as not belonging on his screen: Not mine\./);
    expect(c).not.toMatch(/@Mike/);
  });
});
