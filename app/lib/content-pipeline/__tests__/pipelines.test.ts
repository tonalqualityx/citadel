import { describe, it, expect } from 'vitest';
import { PIPELINES, getPipeline, hasReviewStage } from '../pipelines';

// The registry invariants (spec implementation/plans/content-pipeline-screen.md, section 4).
describe('content pipeline registry', () => {
  it('every pipeline key is unique, and every stage key within a pipeline', () => {
    const keys = PIPELINES.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const p of PIPELINES) {
      const stages = p.stages.map((s) => s.key);
      expect(new Set(stages).size, p.key).toBe(stages.length);
    }
  });

  it('an auto-publishing pipeline has no review stage and no review phase', () => {
    for (const p of PIPELINES.filter((x) => x.auto_publishes)) {
      for (const s of p.stages) {
        expect(s.review, `${p.key}:${s.key}`).toBeUndefined();
        expect(s.phase, `${p.key}:${s.key}`).not.toBe('review');
      }
      expect(hasReviewStage(p)).toBe(false);
    }
  });

  it('every reported pipeline has exactly one terminal stage, and it is last', () => {
    for (const p of PIPELINES.filter((x) => x.source === 'reported')) {
      const terminal = p.stages.filter((s) => s.terminal);
      expect(terminal, p.key).toHaveLength(1);
      expect(p.stages[p.stages.length - 1].terminal).toBe(true);
    }
  });

  it("Troubador's stage keys match the spec's 3.1 table, in order", () => {
    expect(getPipeline('troubador')!.stages.map((s) => s.key)).toEqual([
      'planning',
      'topic_selection',
      'pending_research',
      'researched',
      'ready_for_interview',
      'drafting',
      'in_review',
      'needs_revision',
      'approved',
      'scheduled',
      'published',
    ]);
  });

  it('in_review is the only review stage, and only Troubador has one', () => {
    const reviews = PIPELINES.flatMap((p) => p.stages.filter((s) => s.review).map((s) => `${p.key}:${s.key}`));
    expect(reviews).toEqual(['troubador:in_review']);
  });

  it('KNT carries its own stages and the job-watch id', () => {
    const knt = getPipeline('knt')!;
    expect(knt.stages.map((s) => [s.key, s.limit_minutes])).toEqual([
      ['research', 85],
      ['writing', 65],
      ['deploy', 50],
      ['live_check', 15],
      ['published', null],
    ]);
    expect(knt.job_watch_id).toBe('knt-daily-publish');
  });
});
