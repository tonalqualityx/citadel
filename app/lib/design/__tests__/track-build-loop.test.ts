/**
 * A page build that fails a red gate goes back in the queue while each attempt fixes something its gate report named, and
 * is parked for Mike when an attempt fixes nothing or repeats an earlier failure (task 15487c66; Verification item 3 in
 * ~/.claude/CLAUDE.md, Mike 2026-12-01). Every other failure, and every other kind, keeps the two attempts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignJob } from '@prisma/client';

const addTaskTag = vi.fn(async () => undefined);
const addInternalComment = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined);
const clearBusy = vi.fn(async () => undefined);
vi.mock('@/lib/db/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/services/dependencies', () => ({ unblockEligibleDependents: vi.fn() }));
vi.mock('@/lib/work/ask-closure', () => ({ closeAsksForTask: vi.fn() }));
vi.mock('../track-stage', () => ({ queueNextBuild: vi.fn(), refreshBuildPayloadAtClaim: vi.fn() }));
vi.mock('../track-core', async (orig) => ({
  ...(await orig<typeof import('../track-core')>()),
  addTaskTag: () => addTaskTag(),
  addInternalComment: (...args: unknown[]) => addInternalComment(...args),
  clearBusy: () => clearBusy(),
}));

import { buildRoundFixedSomething, failOrRequeue, isBuildGateFailure, reportLines } from '../track-jobs';

const A11Y = 'gate_a11y: a11y exited 1; nothing was adopted.\nhome: 3 contrast failures in /tmp/run-1/_site/index.html\nhome: image without alt';
const A11Y_FEWER = 'gate_a11y: a11y exited 1; nothing was adopted.\nhome: 2 contrast failures in /tmp/run-2/_site/index.html';
const RESPONSIVE = 'gate_responsive: responsive exited 1; nothing was adopted.\nhome overflows at 375px';
const BALANCE = 'gate_balance_check: balance_check exited 1; nothing was adopted.\nhome: hero is 80% of the fold';

function job(over: Partial<DesignJob> = {}): DesignJob {
  return {
    id: 'job-1', track_id: 'trk-1', kind: 'home_build', status: 'running', task_id: 'task-1', payload: {}, result: null,
    error: null, failed_errors: [], attempts: 1, not_before: null, claimed_by: 'r1', lease_until: null, command_id: null,
    cost_usd: null, log_asset_id: null, started_at: null, finished_at: null, created_at: new Date(), updated_at: new Date(),
    ...over,
  } as DesignJob;
}

function scope() {
  const updateMany = vi.fn<(args: { data: Record<string, unknown> }) => Promise<{ count: number }>>(async () => ({ count: 1 }));
  const tx = { designJob: { updateMany }, designTrack: { updateMany: vi.fn(async () => ({ count: 0 })) }, designReference: { updateMany: vi.fn() } };
  return { s: { tx: tx as never, done: new Set<string>(), freed: new Set<string>() }, updateMany };
}

describe('the gate report comparison', () => {
  it('treats only a page build failing a gate as a red gate', () => {
    expect(isBuildGateFailure('home_build', A11Y)).toBe(true);
    expect(isBuildGateFailure('rest_build', RESPONSIVE)).toBe(true);
    expect(isBuildGateFailure('home_build', 'session_failed: the session exited 1')).toBe(false);
    expect(isBuildGateFailure('home_build', 'lease_expired: the runner stopped renewing this job')).toBe(false);
    expect(isBuildGateFailure('module', A11Y)).toBe(false);
    expect(isBuildGateFailure('wireframe', A11Y)).toBe(false);
  });

  it('normalises numbers, paths and commit ids so the same failure compares equal', () => {
    expect(reportLines('x 3 in /tmp/a/b sha abcdef1234\nx 3 in /tmp/a/b sha abcdef1234')).toEqual(['x # in <path> sha <sha>']);
    expect(reportLines(A11Y.replace('3 contrast', '7 contrast').replace('run-1', 'run-9'))).toEqual(reportLines(A11Y));
  });

  it('a line gone, or a later gate reached, fixed something; the same failure, or an earlier one again, did not', () => {
    expect(buildRoundFixedSomething(A11Y, A11Y_FEWER)).toBe(true); // the missing-alt line is gone
    expect(buildRoundFixedSomething(A11Y, RESPONSIVE)).toBe(true); // a later gate reached
    expect(buildRoundFixedSomething(A11Y, A11Y.replace('3 contrast', '5 contrast'))).toBe(false);
    expect(buildRoundFixedSomething(RESPONSIVE, A11Y, [A11Y])).toBe(false); // swapped back to an earlier failure
  });
});

describe('failOrRequeue for page builds', () => {
  beforeEach(() => { addTaskTag.mockClear(); addInternalComment.mockClear(); clearBusy.mockClear(); });

  it('requeues a build past the second attempt while each attempt fixes something its report named', async () => {
    const { s, updateMany } = scope();
    const out = await failOrRequeue(s, job({ attempts: 3, failed_errors: [A11Y, RESPONSIVE] }), BALANCE, 'bast');
    expect(out).toBe('requeued');
    const data = updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'queued', error: BALANCE, failed_errors: { push: BALANCE } });
    expect(addTaskTag).not.toHaveBeenCalled();
  });

  it('parks a build for Mike when an attempt fixes nothing', async () => {
    const { s, updateMany } = scope();
    const out = await failOrRequeue(s, job({ attempts: 2, failed_errors: [A11Y] }), A11Y.replace('run-1', 'run-2'), 'bast');
    expect(out).toBe('failed');
    expect(updateMany.mock.calls[0][0].data).toMatchObject({ status: 'failed' });
    expect(addTaskTag).toHaveBeenCalledTimes(1);
    expect(String(addInternalComment.mock.calls[0][3])).toContain('fixed nothing');
  });

  it('parks a build for Mike when an attempt repeats an earlier failure', async () => {
    const { s } = scope();
    const out = await failOrRequeue(s, job({ attempts: 3, failed_errors: [A11Y, RESPONSIVE] }), A11Y, 'bast');
    expect(out).toBe('failed');
    expect(String(addInternalComment.mock.calls[0][3])).toContain('repeated an earlier failure');
  });

  it('keeps two attempts for a build failure that is not a red gate', async () => {
    const { s } = scope();
    expect(await failOrRequeue(s, job({ attempts: 2, failed_errors: [A11Y] }), 'session_failed: the session exited 1', 'bast')).toBe('failed');
    const second = scope();
    expect(await failOrRequeue(second.s, job({ attempts: 2, failed_errors: ['session_failed: x'] }), A11Y, 'bast')).toBe('failed');
  });

  it('keeps two attempts for every kind that is not a page build', async () => {
    for (const kind of ['capture', 'brief', 'research', 'wireframe', 'module'] as const) {
      const first = scope();
      expect(await failOrRequeue(first.s, job({ kind, attempts: 1 }), A11Y, 'bast')).toBe('requeued');
      const second = scope();
      expect(await failOrRequeue(second.s, job({ kind, attempts: 2, failed_errors: [A11Y] }), A11Y_FEWER, 'bast')).toBe('failed');
    }
  });

  it('requeues the first failure of a build as before', async () => {
    const { s } = scope();
    expect(await failOrRequeue(s, job({ attempts: 1 }), A11Y, 'bast')).toBe('requeued');
  });
});
