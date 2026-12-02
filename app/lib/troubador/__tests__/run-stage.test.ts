import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    troubadorRun: { findUnique: vi.fn(), update: vi.fn() },
    article: { findMany: vi.fn() },
  },
}));

import { prisma } from '@/lib/db/prisma';
import { recomputeProductionStage } from '../run-stage';

const mockRunFindUnique = prisma.troubadorRun.findUnique as Mock;
const mockRunUpdate = prisma.troubadorRun.update as Mock;
const mockArticleFindMany = prisma.article.findMany as Mock;

const statuses = (...s: string[]) => s.map((status) => ({ status }));

describe('recomputeProductionStage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRunUpdate.mockResolvedValue({});
  });

  it('moves in_production -> publishing when all live articles are approved/scheduled', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'in_production' });
    mockArticleFindMany.mockResolvedValue(statuses('approved', 'approved', 'scheduled'));

    await recomputeProductionStage('run-1');

    expect(mockRunUpdate).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: { stage: 'publishing', stage_changed_at: expect.any(Date) },
    });
  });

  it('keeps/sets in_production while any article is still being written/reviewed', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'publishing' });
    mockArticleFindMany.mockResolvedValue(statuses('approved', 'needs_revision'));

    await recomputeProductionStage('run-1');

    expect(mockRunUpdate).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: { stage: 'in_production', stage_changed_at: expect.any(Date) },
    });
  });

  it('moves to done when every live article is published or postponed', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'publishing' });
    mockArticleFindMany.mockResolvedValue(statuses('published', 'published', 'postponed'));

    await recomputeProductionStage('run-1');

    expect(mockRunUpdate).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: { stage: 'done', stage_changed_at: expect.any(Date) },
    });
  });

  it('leaves a pre-production run alone while any article is still being written/reviewed', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'researching' });
    mockArticleFindMany.mockResolvedValue(statuses('in_review', 'approved'));

    await recomputeProductionStage('run-1');

    expect(mockRunUpdate).not.toHaveBeenCalled();
  });

  it('advances a stranded pre-production run to publishing once all live articles are approved/scheduled', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'researching' });
    mockArticleFindMany.mockResolvedValue(statuses('scheduled'));

    await recomputeProductionStage('run-1');

    expect(mockRunUpdate).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: { stage: 'publishing', stage_changed_at: expect.any(Date) },
    });
  });

  it('advances a stranded pre-production run straight to done when everything is published/postponed', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'ready_for_interview' });
    mockArticleFindMany.mockResolvedValue(statuses('published', 'postponed'));

    await recomputeProductionStage('run-1');

    expect(mockRunUpdate).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: { stage: 'done', stage_changed_at: expect.any(Date) },
    });
  });

  it('never touches a cancelled run', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'cancelled' });

    await recomputeProductionStage('run-1');

    expect(mockArticleFindMany).not.toHaveBeenCalled();
    expect(mockRunUpdate).not.toHaveBeenCalled();
  });

  it('does not update when the computed stage already matches', async () => {
    mockRunFindUnique.mockResolvedValue({ stage: 'publishing' });
    mockArticleFindMany.mockResolvedValue(statuses('approved', 'scheduled'));

    await recomputeProductionStage('run-1');

    expect(mockRunUpdate).not.toHaveBeenCalled();
  });
});
