import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { Mock } from 'vitest';
import { PATCH } from '../route';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn(), requireRole: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { client: { update: vi.fn() } } }));

import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';

const mockClientUpdate = prisma.client.update as Mock;
const params = Promise.resolve({ id: 'c1' });
const patchReq = (body: object) =>
  new NextRequest('http://localhost:3000/api/clients/c1', { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

describe('PATCH /api/clients/[id]: tier (priority spec 9.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAuth).mockResolvedValue({ userId: 'u1', role: 'pm', email: 'pm@x.com' } as never);
    mockClientUpdate.mockResolvedValue({ id: 'c1', name: 'Client', tier: 3, tier_reviewed_at: new Date() });
  });

  it('sets a tier and marks it reviewed by the caller', async () => {
    const res = await PATCH(patchReq({ tier: 3 }), { params });
    expect(res.status).toBe(200);
    const data = mockClientUpdate.mock.calls[0][0].data;
    expect(data.tier).toBe(3);
    expect(data.tier_reviewed_at).toBeInstanceOf(Date);
    expect(data.tier_reviewed_by_id).toBe('u1');
    expect(await res.json()).toMatchObject({ tier: 3, tier_reviewed: true });
  });

  it('leaves the review alone on an unrelated edit, and the response says unreviewed', async () => {
    mockClientUpdate.mockResolvedValue({ id: 'c1', name: 'Client', tier: 2, tier_reviewed_at: null });
    const res = await PATCH(patchReq({ notes: 'x' }), { params });
    expect(mockClientUpdate.mock.calls[0][0].data).not.toHaveProperty('tier_reviewed_at');
    expect(await res.json()).toMatchObject({ tier: 2, tier_reviewed: false });
  });

  it.each([[0], [4], [2.5]])('rejects tier %s', async (tier) => {
    const res = await PATCH(patchReq({ tier }), { params });
    expect(res.status).toBe(400);
    expect(mockClientUpdate).not.toHaveBeenCalled();
  });

  it('refuses an update window on a client', async () => {
    // Clients carry no window; zod strips the unknown key, so nothing is written.
    await PATCH(patchReq({ update_window: 'any_time' }), { params });
    expect(mockClientUpdate.mock.calls[0][0].data).not.toHaveProperty('update_window');
  });
});
