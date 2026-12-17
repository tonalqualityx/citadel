/**
 * Deals, the pure rules (dashboard version C step 4, task baedf855; spec 9.2.1, 9.2.2): the eight stages and the status
 * defaults, days in stage, publication mail, and which open deal a unit resolves to. Synthetic fixtures only.
 */
import { describe, it, expect } from 'vitest';
import type { RankedUnit } from '@/lib/priority/types';
import { DEAL_STEPS, money, moneyRange } from '../copy';
import { isDealMailbox, isDealUnit, isPublicationUnit, resolveDealForUnit, threadAccount } from '../deal-match';
import { daysInStage, dealStep, stageLabel } from '../deals';

const OURS = 'thread:desk@becomeindelible.com:t1';
const OURS2 = 'thread:desk@whoismikedion.com:t2';
const PUB = 'thread:editor@publication.example.test:p1';

const unit = (key: string, members: string[], rung: RankedUnit['rung'] = 'fresh_lead') => ({ rung, line: { unit_key: key, members } }) as unknown as RankedUnit;

describe('stages (9.2.1)', () => {
  it('has the eight labels in order', () => {
    expect(DEAL_STEPS).toEqual(['Reach out', 'Conversation', 'Scoping', 'The number', 'Proposal', 'Waiting', 'Yes or no', 'Signed']);
    expect(stageLabel(4)).toBe('The number');
  });

  it('reads the step from status when deal_step is null; lost is not shown', () => {
    expect(dealStep({ deal_step: null, status: 'lead' })).toBe(2);
    expect(dealStep({ deal_step: null, status: 'meeting' })).toBe(3);
    expect(dealStep({ deal_step: null, status: 'proposal' })).toBe(5);
    expect(dealStep({ deal_step: null, status: 'contract' })).toBe(7);
    expect(dealStep({ deal_step: null, status: 'signed' })).toBe(8);
    expect(dealStep({ deal_step: null, status: 'active' })).toBe(8);
    expect(dealStep({ deal_step: null, status: 'lost' })).toBeNull();
    expect(dealStep({ deal_step: 6, status: 'proposal' })).toBe(6);
  });

  it('days in stage count from deal_step_at when the step was set, else from the status change', () => {
    const now = new Date('2027-01-14T15:00:00Z');
    const status = new Date('2027-01-01T15:00:00Z');
    expect(daysInStage({ deal_step: null, deal_step_at: null, entered_current_status_at: status }, now)).toBe(13);
    expect(daysInStage({ deal_step: 4, deal_step_at: new Date('2027-01-11T16:00:00Z'), entered_current_status_at: status }, now)).toBe(2);
  });

  it('writes money plainly', () => {
    expect(money(4500)).toBe('$4,500');
    expect(money(99.5)).toBe('$99.50');
    expect(moneyRange(3000, 6500)).toBe('$3,000 to $6,500');
    expect(moneyRange(null, null)).toBeNull();
  });
});

describe('which units are deals (9.2.2)', () => {
  it('reads the mailbox of a thread and knows our own', () => {
    expect(threadAccount(OURS)).toBe('desk@becomeindelible.com');
    expect(isDealMailbox('desk@becomeindelible.com')).toBe(true);
    expect(isDealMailbox('desk@WhoIsMikeDion.com')).toBe(true);
    expect(isDealMailbox('editor@publication.example.test')).toBe(false);
  });

  it('publication mail: threads, none in our mailboxes; a task alone is not publication mail', () => {
    expect(isPublicationUnit([PUB])).toBe(true);
    expect(isPublicationUnit([PUB, OURS2])).toBe(false);
    expect(isPublicationUnit(['task:x'])).toBe(false);
    expect(isDealUnit(unit('person:email:p@example.test', [PUB]))).toBe(false);
    expect(isDealUnit(unit('person:email:l@example.test', [OURS]))).toBe(true);
    expect(isDealUnit(unit('person:email:l@example.test', [OURS], 'client_waiting'))).toBe(false);
  });

  it('resolves by a member task\'s deal first, then a source thread, then the source unit', () => {
    const deals = [
      { id: 'd-task', name: 'a', client_id: null, source_unit_key: null, source_thread_key: null },
      { id: 'd-thread', name: 'b', client_id: null, source_unit_key: null, source_thread_key: OURS },
      { id: 'd-unit', name: 'c', client_id: null, source_unit_key: 'person:email:l@example.test', source_thread_key: null },
    ];
    const acc = (m: Record<string, string>) => (r: string) => m[r] ?? null;
    expect(resolveDealForUnit(unit('person:email:l@example.test', ['task:1', OURS]), acc({ 'task:1': 'd-task' }), deals)?.id).toBe('d-task');
    expect(resolveDealForUnit(unit('person:email:l@example.test', ['task:1', OURS]), acc({}), deals)?.id).toBe('d-thread');
    expect(resolveDealForUnit(unit('person:email:l@example.test', ['task:1']), acc({}), deals)?.id).toBe('d-unit');
    expect(resolveDealForUnit(unit('person:email:x@example.test', ['task:1']), acc({ 'task:1': 'closed-deal' }), deals)).toBeNull();
  });

  it('a pitch or publication letter from an open deal\'s sender never resolves to that deal; a task\'s own accord link still does', () => {
    const deals = [
      { id: 'd-thread', name: 'b', client_id: null, source_unit_key: null, source_thread_key: OURS },
      { id: 'd-unit', name: 'c', client_id: null, source_unit_key: 'person:email:l@example.test', source_thread_key: null },
    ];
    const acc = (m: Record<string, string>) => (r: string) => m[r] ?? null;
    expect(resolveDealForUnit(unit('person:email:l@example.test', [PUB]), acc({}), deals)).toBeNull();
    expect(resolveDealForUnit(unit('person:email:l@example.test', [OURS], 'pitch' as RankedUnit['rung']), acc({}), deals)).toBeNull();
    expect(resolveDealForUnit(unit('person:email:l@example.test', ['task:1'], 'client_waiting'), acc({}), deals)).toBeNull();
    expect(resolveDealForUnit(unit('person:email:l@example.test', ['task:1', PUB], 'client_waiting'), acc({ 'task:1': 'd-unit' }), deals)?.id).toBe('d-unit');
  });
});
