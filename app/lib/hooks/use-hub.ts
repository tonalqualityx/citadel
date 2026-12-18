'use client';

/**
 * Client hooks for the hub (dashboard version C). Keys: ['hub'], ['hub', key], ['hub-list', kind].
 * Every mutation invalidates ['hub'] (a prefix, so containers refresh too) and ['hub-list'].
 * A 404 from GET /api/hub means the caller is not Mike: `isHubNotFound(error)` tells the page.
 */

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type {
  HubContainerScreen,
  HubList,
  HubListKey,
  HubNotNowResult,
  HubScreen,
  HubWrongResult,
  NotNowReason,
  WrongReason,
} from '@/lib/hub/types';

export const hubKeys = {
  all: ['hub'] as const,
  container: (key: string) => ['hub', key] as const,
  list: (kind: string) => ['hub-list', kind] as const,
  lists: ['hub-list'] as const,
};

/** apiClient throws a plain Error with the server's message; the hub's 404 reads "Not found". */
export function isHubNotFound(error: unknown): boolean {
  return error instanceof Error && /not found/i.test(error.message);
}

export const HUB_POLL_MS = 20_000;
/** How often an open hub screen asks whether anything changed (task 181b9b49). */
export const HUB_STAMP_MS = 3_000;

const noRetryOnNotFound = (count: number, error: unknown) => !isHubNotFound(error) && count < 2;

export function useHub() {
  return useQuery({
    queryKey: hubKeys.all,
    queryFn: () => apiClient.get<HubScreen>('/hub'),
    retry: noRetryOnNotFound,
    refetchOnWindowFocus: false,
    // A change made from the front session chat shows without a reload (task 181b9b49), like the Quest Board's 20 seconds.
    refetchInterval: HUB_POLL_MS,
  });
}

/**
 * Watches the hub's change stamp (task 181b9b49): every few seconds a tiny read of the newest hub event. When it moves (a change
 * made from the front session chat, or a tap on another device) the hub and its lists are read again at once.
 */
export function useHubChangeWatch() {
  const qc = useQueryClient();
  const seen = React.useRef<string | null | undefined>(undefined);
  const { data } = useQuery({
    queryKey: ['hub-stamp'],
    queryFn: () => apiClient.get<{ stamp: string | null }>('/hub/stamp'),
    refetchInterval: HUB_STAMP_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const stamp = data?.stamp;
  React.useEffect(() => {
    if (stamp === undefined) return;
    if (seen.current !== undefined && seen.current !== stamp) {
      void qc.invalidateQueries({ queryKey: hubKeys.all });
      void qc.invalidateQueries({ queryKey: hubKeys.lists });
    }
    seen.current = stamp;
  }, [stamp, qc]);
}

export function useHubContainer(key: string) {
  return useQuery({
    queryKey: hubKeys.container(key),
    queryFn: () => apiClient.get<HubContainerScreen>(`/hub/containers/${encodeURIComponent(key)}`),
    retry: noRetryOnNotFound,
    refetchOnWindowFocus: false,
  });
}

export function useHubList(kind: string) {
  return useQuery({
    queryKey: hubKeys.list(kind),
    queryFn: () => apiClient.get<HubList>(`/hub/list/${kind as HubListKey}`),
    retry: noRetryOnNotFound,
    refetchOnWindowFocus: false,
  });
}

function useInvalidateHub() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: hubKeys.all }), qc.invalidateQueries({ queryKey: hubKeys.lists })]);
}

export interface NotNowBody {
  keys: string[];
  scope?: 'item' | 'new';
  reasons?: NotNowReason[];
  note?: string;
}

export function useHubNotNow() {
  const invalidate = useInvalidateHub();
  return useMutation({
    mutationFn: (body: NotNowBody) => apiClient.post<HubNotNowResult>('/hub/not-now', body),
    onSuccess: invalidate,
  });
}

export interface WrongBody {
  keys: string[];
  reason: WrongReason;
  note?: string;
}

export function useHubWrong() {
  const invalidate = useInvalidateHub();
  return useMutation({
    mutationFn: (body: WrongBody) => apiClient.post<HubWrongResult>('/hub/wrong', body),
    onSuccess: invalidate,
  });
}

export function useHubUndo() {
  const invalidate = useInvalidateHub();
  return useMutation({
    mutationFn: (body: { event_ids: string[] }) => apiClient.post<{ restored: string[] }>('/hub/undo', body),
    onSuccess: invalidate,
  });
}

export interface HubAnswerInput {
  answer_route: string;
  answer_version: string | null;
  option_id?: string;
  text?: string;
}

/** The answer route is the existing question route, an absolute "/api/..." path; the client prefixes /api itself. */
export function answerPath(route: string): string {
  return route.replace(/^\/api(?=\/)/, '');
}

export function useHubAnswer() {
  const invalidate = useInvalidateHub();
  return useMutation({
    mutationFn: (input: HubAnswerInput) => {
      const body: Record<string, unknown> = input.option_id !== undefined ? { option_id: input.option_id } : { text: input.text };
      if (input.answer_version !== null) body.version = input.answer_version;
      return apiClient.post<unknown>(answerPath(input.answer_route), body);
    },
    // Not awaited (task 2fa90cb1): the row's own callbacks run at once, so an answered question leaves the screen without waiting
    // for the read, and a refused tap says why before the read can take the row away.
    onSuccess: () => {
      void invalidate();
    },
    // A refused tap reads the screen again too: a changed or closed question comes back with its new version, or not at all.
    onError: () => {
      void invalidate();
    },
  });
}

/** Close an incident and the tasks inside it (step 3, spec 9.1.2). Mike's session. */
export function useCloseIncident() {
  const invalidate = useInvalidateHub();
  return useMutation({
    mutationFn: (input: { id: string; close_reason: 'fixed' | 'false_alarm' | 'mike' }) =>
      apiClient.patch<{ closed: boolean; tasks_closed: string[]; tasks_left: string[] }>(`/incidents/${input.id}`, { state: 'closed', close_reason: input.close_reason }),
    onSuccess: invalidate,
  });
}

/** Mike's pick of a deal's price, "Use this price", or clear it (step 4, spec 9.2.4). His session only; nothing is sent. */
export function usePickDealPrice() {
  const invalidate = useInvalidateHub();
  return useMutation({
    mutationFn: (input: { accord_id: string; option_id: string; unpick?: boolean }) =>
      apiClient.post<{ options: unknown[]; price: number | null }>(`/accords/${input.accord_id}/price-options/${input.option_id}/pick`, input.unpick ? { unpick: true } : {}),
    onSuccess: invalidate,
  });
}
