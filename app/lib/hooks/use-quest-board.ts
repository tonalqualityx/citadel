'use client';

/**
 * Client hooks for the Quest Board (project ab249547; spec 3, ~/Documents/projects/quest-board/architecture.md).
 * The pool part (task 792d7a14): useQuestPool reads the active finishers and celebrations (the screen caches the active
 * finishers for finisherFor), usePickFlourish asks for a random pick when Mike's own tap finishes a card or clears the board.
 * The board part (task 95cfe4ed): useQuestBoard polls the board every 20 seconds and on window focus, asking only for what
 * changed (since_version); useQuestSummary reads the tiles, calendar and free time; useQuestAct, useQuestAdd and useQuestReorder
 * write, and each puts the whole board the server answered into the cache, so no screen patches its own copy.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { questBoardKeys, type QuestPoolFilters } from '@/lib/api/query-keys';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import type { PickEvent } from '@/lib/quest-board/pool/pick';
import type { QuestActBody, QuestAddBody, QuestReorderBody } from '@/lib/quest-board/schemas';
import { POLL_MS, type QuestActResponse, type QuestBoardResponse, type QuestBoardUnchanged, type QuestSummary } from '@/lib/quest-board/types';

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

/** The spec's name for the pick hook (spec 3.18). */
export const useQuestPick = usePickFlourish;

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The board (task 95cfe4ed)

export function useQuestBoard() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: questBoardKeys.board(),
    queryFn: async () => {
      const have = qc.getQueryData<QuestBoardResponse>(questBoardKeys.board());
      // Versions restart each day, so the date the screen holds goes with its version: a new day is never "unchanged".
      const qs = have ? `?since_version=${have.version}&since_date=${have.date}` : '';
      const res = await apiClient.get<QuestBoardResponse | QuestBoardUnchanged>(`/quest-board${qs}`);
      if (res.unchanged && have && res.date === have.date) return have;
      if (res.unchanged) return apiClient.get<QuestBoardResponse>('/quest-board');
      return res;
    },
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
  });
}

/** Reads the whole board again and puts it in the cache (task 747b5073): after a question changed, the card shows its new wording and version. */
export function useQuestBoardRefresh() {
  const qc = useQueryClient();
  return async () => {
    const board = await apiClient.get<QuestBoardResponse>('/quest-board');
    qc.setQueryData(questBoardKeys.board(), board);
  };
}

export function useQuestSummary() {
  return useQuery({
    queryKey: questBoardKeys.summary(),
    queryFn: () => apiClient.get<QuestSummary>('/quest-board/summary'),
    staleTime: 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
  });
}

export function useQuestAct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, ...body }: QuestActBody & { itemId: string }) =>
      apiClient.post<QuestActResponse>(`/quest-board/items/${itemId}/act`, body),
    onSuccess: (res) => qc.setQueryData(questBoardKeys.board(), res.board),
  });
}

export function useQuestAdd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QuestAddBody) => apiClient.post<QuestBoardResponse>('/quest-board/items', body),
    onSuccess: (board) => qc.setQueryData(questBoardKeys.board(), board),
  });
}

export function useQuestReorder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QuestReorderBody) => apiClient.post<QuestBoardResponse>('/quest-board/reorder', body),
    onSuccess: (board) => qc.setQueryData(questBoardKeys.board(), board),
  });
}
