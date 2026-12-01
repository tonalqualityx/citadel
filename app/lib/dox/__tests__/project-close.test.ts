// @vitest-environment node
/** The last open task of a live project closing stamps Dox's refresh; retainer, internal and still-open projects do not. */
import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { requestDoxReviewIfProjectFinished } from '../project-close';

const NOW = new Date('2026-12-01T15:00:00Z');

function fakeDb(opts: { projectId?: string | null; projectLive?: boolean; open?: number }) {
  const update = vi.fn().mockResolvedValue({});
  const findFirst = vi.fn().mockResolvedValue(opts.projectLive === false ? null : { id: 'p1' });
  const count = vi.fn().mockResolvedValue(opts.open ?? 0);
  const db = {
    task: { findUnique: vi.fn().mockResolvedValue({ project_id: opts.projectId === undefined ? 'p1' : opts.projectId }), count },
    project: { findFirst, update },
  } as unknown as PrismaClient;
  return { db, update, findFirst, count };
}

describe('requestDoxReviewIfProjectFinished', () => {
  it('stamps the refresh when the last open task closes', async () => {
    const f = fakeDb({ open: 0 });
    expect(await requestDoxReviewIfProjectFinished(f.db, 't1', 'done', NOW)).toBe(true);
    expect(f.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { next_step_refresh_requested_at: NOW } });
  });
  it('counts an abandoned last task the same way', async () => {
    const f = fakeDb({ open: 0 });
    expect(await requestDoxReviewIfProjectFinished(f.db, 't1', 'abandoned', NOW)).toBe(true);
  });
  it('does nothing while other tasks are open', async () => {
    const f = fakeDb({ open: 2 });
    expect(await requestDoxReviewIfProjectFinished(f.db, 't1', 'done', NOW)).toBe(false);
    expect(f.update).not.toHaveBeenCalled();
  });
  it('ignores a status that is not a close', async () => {
    const f = fakeDb({ open: 0 });
    expect(await requestDoxReviewIfProjectFinished(f.db, 't1', 'in_progress', NOW)).toBe(false);
    expect(f.update).not.toHaveBeenCalled();
  });
  it('ignores a task with no project', async () => {
    const f = fakeDb({ projectId: null });
    expect(await requestDoxReviewIfProjectFinished(f.db, 't1', 'done', NOW)).toBe(false);
  });
  it('leaves retainer and not-live projects alone: the lookup only matches a live standard project', async () => {
    const f = fakeDb({ projectLive: false });
    expect(await requestDoxReviewIfProjectFinished(f.db, 't1', 'done', NOW)).toBe(false);
    expect(f.findFirst.mock.calls[0][0].where).toMatchObject({ type: { not: 'retainer' }, is_retainer: false, is_deleted: false });
    expect(f.update).not.toHaveBeenCalled();
  });
});
