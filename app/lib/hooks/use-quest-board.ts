'use client';

/**
 * Client hooks for the Quest Board (project ab249547; spec 3, ~/Documents/projects/quest-board/architecture.md).
 * The pool part (task 792d7a14): useQuestPool reads the active finishers and celebrations (the screen caches the active
 * finishers for finisherFor), usePickFlourish asks for a random pick when Mike's own tap finishes a card or clears the board.
 * The board part is added by task 95cfe4ed.
 */

import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { questBoardKeys, type QuestPoolFilters } from '@/lib/api/query-keys';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import type { PickEvent } from '@/lib/quest-board/pool/pick';

export interface QuestPoolResponse {
  entries: QuestFlourishEntry[];
}

export interface QuestPickResponse {
  finisher: QuestFlourishEntry | null;
  celebration: QuestFlourishEntry | null;
}

function poolPath(filters: QuestPoolFilters): string {
  const sp = new URLSearchParams();
  if (filters.kind) sp.set('kind', filters.kind);
  if (filters.scope) sp.set('scope', filters.scope);
  if (filters.include_inactive) sp.set('include_inactive', 'true');
  const qs = sp.toString();
  return `/quest-board/pool${qs ? `?${qs}` : ''}`;
}

export function useQuestPool(filters: QuestPoolFilters = {}) {
  return useQuery({
    queryKey: questBoardKeys.pool(filters),
    queryFn: () => apiClient.get<QuestPoolResponse>(poolPath(filters)),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function usePickFlourish() {
  return useMutation({
    mutationFn: (body: { event: PickEvent; item_id?: string }) => apiClient.post<QuestPickResponse>('/quest-board/pool/pick', body),
  });
}
