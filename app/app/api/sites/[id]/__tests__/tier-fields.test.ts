import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { Mock } from 'vitest';
import { PATCH } from '../route';

vi.mock('@/lib/recurring-work/engine-sync', () => ({ syncEngineRowsSafe: vi.fn() }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn(), requireRole: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    site: { update: vi.fn(), findUnique: vi.fn() },
    client: { findUnique: vi.fn() },
    hostingPlan: { findUnique: vi.fn() },
    maintenancePlan: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}));

import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';

const mockSiteUpdate = prisma.site.update as Mock;
const params = Promise.resolve({ id: 's1' });
const patchReq = (body: object) =>
  new NextRequest('http://localhost:3000/api/sites/s1', { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

describe('PATCH /api/sites/[id]: tier and update window (priority spec 9.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAuth).mockResolvedValue({ userId: 'u1', role: 'pm', email: 'pm@x.com' } as never);
    mockSiteUpdate.mockResolvedValue({ id: 's1', name: 'Site', tier: 1, tier_reviewed_at: new Date(), update_window: 'any_time' });
  });

  it('sets a tier and marks it reviewed by the caller', async () => {
    const res = await PATCH(patchReq({ tier: 1 }), { params });
    expect(res.status).toBe(200);
    const data = mockSiteUpdate.mock.calls[0][0].data;
    expect(data.tier).toBe(1);
    expect(data.tier_reviewed_at).toBeInstanceOf(Date);
    expect(data.tier_reviewed_by_id).toBe('u1');
    const body = await res.json();
    expect(body).toMatchObject({ tier: 1, tier_reviewed: true, update_window: 'any_time' });
  });

  it('sets an update window and marks it reviewed, leaving the tier alone', async () => {
    const res = await PATCH(patchReq({ update_window: 'any_time' }), { params });
    expect(res.status).toBe(200);
    const data = mockSiteUpdate.mock.calls[0][0].data;
    expect(data.update_window).toBe('any_time');
    expect(data.update_window_reviewed_at).toBeInstanceOf(Date);
    expect(data).not.toHaveProperty('tier_reviewed_at');
  });

  it('leaves both reviews alone on an unrelated edit', async () => {
    await PATCH(patchReq({ notes: 'x' }), { params });
    const data = mockSiteUpdate.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('tier_reviewed_at');
    expect(data).not.toHaveProperty('update_window_reviewed_at');
  });

  it.each([[0], [4], [1.5], ['1']])('rejects tier %s', async (tier) => {
    const res = await PATCH(patchReq({ tier }), { params });
    expect(res.status).toBe(400);
    expect(mockSiteUpdate).not.toHaveBeenCalled();
  });

  it('rejects an unknown update window', async () => {
    const res = await PATCH(patchReq({ update_window: 'daytime' }), { params });
    expect(res.status).toBe(400);
  });
});
