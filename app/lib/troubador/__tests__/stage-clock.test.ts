import { describe, it, expect, vi, afterEach } from 'vitest';
import { articleStatusData, runStageData } from '../stage-clock';

afterEach(() => vi.useRealTimers());

describe('Troubador stage clocks', () => {
  it('stamps status_changed_at only when the status changes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
    expect(articleStatusData('drafting', 'in_review')).toEqual({ status: 'in_review', status_changed_at: new Date('2026-12-02T10:00:00Z') });
    expect(articleStatusData('in_review', 'in_review')).toEqual({ status: 'in_review' });
    expect(articleStatusData(undefined, 'approved')).toHaveProperty('status_changed_at');
  });

  it('stamps stage_changed_at only when the stage changes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
    expect(runStageData('researching', 'ready_for_interview')).toEqual({ stage: 'ready_for_interview', stage_changed_at: new Date('2026-12-02T10:00:00Z') });
    expect(runStageData('publishing', 'publishing')).toEqual({ stage: 'publishing' });
  });
});
