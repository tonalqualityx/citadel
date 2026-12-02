import { describe, it, expect } from 'vitest';
import { computeStall, formatDuration } from '../stall';

const now = new Date('2026-12-02T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe('the stall rule', () => {
  it('rule 1: a reported fault stalls the piece at once, kind system, the fault text as reason', () => {
    const s = computeStall(
      { holder_kind: 'system', holder_name: 'KNT daily run', stage_started_at: hoursAgo(0.1), due_at: null, limit_minutes: 85, fault: { reason: 'research returned status=perplexity_quota', at: hoursAgo(0.05) } },
      now
    );
    expect(s).toEqual({ since: hoursAgo(0.05).toISOString(), for_minutes: 3, kind: 'system', reason: 'research returned status=perplexity_quota' });
  });

  it('rule 2: a system stage past its limit is stalled from when the limit ran out', () => {
    const s = computeStall({ holder_kind: 'system', holder_name: 'Troubador worker', stage_started_at: hoursAgo(30), due_at: null, limit_minutes: 24 * 60 }, now);
    expect(s?.kind).toBe('system');
    expect(s?.since).toBe(hoursAgo(6).toISOString());
    expect(s?.for_minutes).toBe(360);
    expect(s?.reason).toBe('No progress from Troubador worker for 30 hours');
  });

  it('rule 2: inside the limit is not stalled', () => {
    expect(computeStall({ holder_kind: 'system', holder_name: 'w', stage_started_at: hoursAgo(23), due_at: null, limit_minutes: 24 * 60 }, now)).toBeNull();
  });

  it('rule 2: a person stage reads "Waiting on <name>"', () => {
    const s = computeStall({ holder_kind: 'person', holder_name: 'Sabeen', stage_started_at: hoursAgo(24 * 9), due_at: null, limit_minutes: 7 * 24 * 60 }, now);
    expect(s?.kind).toBe('person');
    expect(s?.reason).toBe('Waiting on Sabeen for 9 days');
  });

  it('a live lease suspends rule 2', () => {
    expect(computeStall({ holder_kind: 'system', holder_name: 'w', stage_started_at: hoursAgo(30), due_at: null, limit_minutes: 60, lease_active: true }, now)).toBeNull();
  });

  it('rule 3: a clock stage past its due time by more than the limit is a system stall', () => {
    const due = hoursAgo(30);
    const s = computeStall({ holder_kind: 'clock', holder_name: 'Publish driver', stage_started_at: hoursAgo(24 * 5), due_at: due, limit_minutes: 26 * 60 }, now);
    expect(s?.kind).toBe('system');
    expect(s?.since).toBe(hoursAgo(4).toISOString());
    expect(s?.reason).toBe('No progress from Publish driver for 30 hours');
  });

  it('rule 3: a clock stage before its due time plus limit is not stalled, however long it has waited', () => {
    expect(computeStall({ holder_kind: 'clock', holder_name: 'p', stage_started_at: hoursAgo(24 * 20), due_at: hoursAgo(10), limit_minutes: 26 * 60 }, now)).toBeNull();
    expect(computeStall({ holder_kind: 'clock', holder_name: 'p', stage_started_at: hoursAgo(24 * 20), due_at: null, limit_minutes: 26 * 60 }, now)).toBeNull();
  });

  it('terminal stages and stages with no limit never stall', () => {
    expect(computeStall({ holder_kind: 'system', holder_name: 'x', stage_started_at: hoursAgo(1000), due_at: null, limit_minutes: 10, terminal: true }, now)).toBeNull();
    expect(computeStall({ holder_kind: 'system', holder_name: 'x', stage_started_at: hoursAgo(1000), due_at: null, limit_minutes: null }, now)).toBeNull();
  });

  it('reasons in order: content check failed, then an open fix card, then an override', () => {
    const base = { holder_kind: 'system' as const, holder_name: 'w', stage_started_at: hoursAgo(30), due_at: null, limit_minutes: 60 };
    expect(computeStall({ ...base, check_failed: true, open_fault_title: 'Fix', override_reason: 'o' }, now)?.reason).toBe('Failed a content check');
    expect(computeStall({ ...base, open_fault_title: 'Fix it', override_reason: 'o' }, now)?.reason).toBe('Being fixed: Fix it');
    expect(computeStall({ ...base, override_reason: 'Held by the compliance check' }, now)?.reason).toBe('Held by the compliance check');
  });

  it('formats durations in plain words', () => {
    expect(formatDuration(1)).toBe('1 minute');
    expect(formatDuration(45)).toBe('45 minutes');
    expect(formatDuration(60)).toBe('1 hour');
    expect(formatDuration(47 * 60)).toBe('47 hours');
    expect(formatDuration(3 * 24 * 60 + 5)).toBe('3 days');
  });
});
