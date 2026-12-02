'use client';

/**
 * The content pipeline screen's read (task 9e87ba96; spec implementation/plans/content-pipeline-screen.md, section 10):
 * GET /api/content-pipeline/pieces with the screen's filters, refetched every 60 seconds. Read only: nothing here approves
 * or moves a piece.
 */
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { filterQuery, type BoardResponse, type ScreenFilters } from '@/lib/content-pipeline/screen';

export const CONTENT_PIPELINE_REFETCH_MS = 60_000;

export const contentPipelineKeys = {
  all: ['content-pipeline'] as const,
  board: (qs: string) => [...contentPipelineKeys.all, 'board', qs] as const,
};

export function useContentPipeline(filters: ScreenFilters) {
  const qs = filterQuery(filters);
  return useQuery({
    queryKey: contentPipelineKeys.board(qs),
    queryFn: () => apiClient.get<BoardResponse>(`/content-pipeline/pieces${qs ? `?${qs}` : ''}`),
    refetchInterval: CONTENT_PIPELINE_REFETCH_MS,
  });
}

/** The stalled count for the classic Overlook's stat card: the same board, its unfiltered counts. */
export function useContentStalledCount(enabled = true) {
  return useQuery({
    queryKey: contentPipelineKeys.board('stalled=1'),
    queryFn: () => apiClient.get<BoardResponse>('/content-pipeline/pieces?stalled=1'),
    select: (d) => d.counts.stalled,
    refetchInterval: CONTENT_PIPELINE_REFETCH_MS,
    retry: false,
    enabled,
  });
}
