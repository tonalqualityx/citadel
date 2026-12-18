/**
 * The hub's change watch (task 181b9b49): an open screen reads the hub again as soon as the change stamp moves, and not before.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();
vi.mock('@/lib/api/client', () => ({ apiClient: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), patch: vi.fn() } }));

import { useHubChangeWatch } from '../use-hub';

describe('useHubChangeWatch', () => {
  beforeEach(() => get.mockReset());

  it('invalidates the hub when the stamp moves, not on the first read', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    get.mockResolvedValueOnce({ stamp: 'a' });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    renderHook(() => useHubChangeWatch(), { wrapper });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/hub/stamp'));
    await waitFor(() => expect(qc.getQueryData(['hub-stamp'])).toEqual({ stamp: 'a' }));
    expect(spy).not.toHaveBeenCalled();
    get.mockResolvedValueOnce({ stamp: 'b' });
    await qc.refetchQueries({ queryKey: ['hub-stamp'] });
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['hub'] }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['hub-list'] });
  });
});
