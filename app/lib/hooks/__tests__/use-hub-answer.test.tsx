/**
 * The answer tap's own callbacks run at once, not after the hub's re-read (task 2fa90cb1): an answered question leaves the
 * screen while the read is still running, and a refused tap says why before the read can take its row away. Real React Query,
 * with the API mocked and the hub read held open.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import * as React from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: { post, get: vi.fn(), patch: vi.fn() } }));

import { hubKeys, useHubAnswer } from '../use-hub';

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let reads = 0;
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  // The screen's read: the first answers at once, every re-read after it never finishes during the test.
  const hook = renderHook(
    () => {
      useQuery({ queryKey: hubKeys.all, queryFn: () => (reads++ === 0 ? Promise.resolve({}) : new Promise(() => {})) });
      return useHubAnswer();
    },
    { wrapper },
  );
  return { hook, reads: () => reads };
}

const INPUT = { answer_route: '/api/tasks/t1/questions/q1/answer', answer_version: '2026-12-17T15:04:05.000Z', option_id: 'in_scope' };

describe('useHubAnswer', () => {
  it('sends the version and runs the row callback while the hub is still re-reading', async () => {
    post.mockResolvedValueOnce({ id: 'q1', state: 'answered' });
    const { hook, reads } = setup();
    await waitFor(() => expect(reads()).toBe(1));
    const onSuccess = vi.fn();
    act(() => hook.result.current.mutate(INPUT, { onSuccess }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/tasks/t1/questions/q1/answer', { option_id: 'in_scope', version: INPUT.answer_version });
    expect(reads()).toBe(2); // the re-read started and has not finished
  });

  it('runs the row error callback at once, and still re-reads the screen', async () => {
    post.mockRejectedValueOnce(new Error('That question is withdrawn.'));
    const { hook, reads } = setup();
    await waitFor(() => expect(reads()).toBe(1));
    const onError = vi.fn();
    act(() => hook.result.current.mutate(INPUT, { onError }));
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect((onError.mock.calls[0][0] as Error).message).toBe('That question is withdrawn.');
    expect(reads()).toBe(2);
  });
});
