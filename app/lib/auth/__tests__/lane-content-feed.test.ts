import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';

// Content-feed lane (task c68ba92d; spec implementation/plans/content-pipeline-screen.md 6.6): the machine content pipelines
// report where each piece is. Born enforced, acts as Bast, reaches exactly one route, and is refused everywhere else,
// including the board's own read.
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock('@/lib/auth/jwt', () => ({ verifyAccessToken: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    apiKey: { findFirst: vi.fn(), update: vi.fn() },
    apiKeyViolation: { create: vi.fn(), deleteMany: vi.fn() },
  },
}));

import { cookies, headers } from 'next/headers';
import { prisma } from '@/lib/db/prisma';
import { requireAuth } from '../middleware';
import { resetKeyViolationThrottle } from '../key-violations';
import { ALWAYS_ENFORCED_LANES, LANES, LANE_IDENTITY, LANE_ROUTES, laneAllows } from '../lane-scopes';
import { keyScopesSchema } from '../key-scopes';

const findKey = prisma.apiKey.findFirst as Mock;
const createViolation = prisma.apiKeyViolation.create as Mock;
const BAST_USER = { id: 'bast-1', email: 'bast@becomeindelible.com', role: 'pm', is_active: true };

function key(scopes: string[]) {
  return { id: 'key-1', key_prefix: 'citadel_0123abcd', scopes, expires_at: null, is_revoked: false, user: BAST_USER };
}
function request(route: string) {
  const map: Record<string, string> = { authorization: 'Bearer citadel_fake_test_key', 'x-citadel-route': route };
  (headers as Mock).mockResolvedValue({ get: (n: string) => map[n.toLowerCase()] ?? null });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetKeyViolationThrottle();
  (cookies as Mock).mockResolvedValue({ get: () => undefined });
  (prisma.apiKey.update as Mock).mockResolvedValue({});
  createViolation.mockResolvedValue({});
  (prisma.apiKeyViolation.deleteMany as Mock).mockResolvedValue({ count: 0 });
});

const REPORT = '/api/content-pipeline/report';
const DENIED: [string, string][] = [
  ['GET', REPORT],
  ['PUT', REPORT],
  ['PATCH', REPORT],
  ['DELETE', REPORT],
  ['GET', '/api/content-pipeline/pieces'],
  ['GET', '/api/tasks'],
  ['POST', '/api/tasks'],
  ['PATCH', '/api/tasks/7f1c'],
  ['POST', '/api/tasks/7f1c/comments'],
  ['GET', '/api/troubador/articles/a1'],
  ['PATCH', '/api/troubador/articles/a1'],
  ['GET', '/api/auth/me'],
  ['GET', '/api/api-keys'],
];

describe('lane content-feed', () => {
  it('is always enforced, acts as Bast, and a key for it must carry scope-mode:enforce and no other lane', () => {
    expect(LANES).toContain('content-feed');
    expect(ALWAYS_ENFORCED_LANES).toContain('content-feed');
    expect(LANE_IDENTITY['content-feed']).toBe('bast');
    expect(keyScopesSchema.safeParse(['lane:content-feed']).success).toBe(false);
    expect(keyScopesSchema.safeParse(['lane:content-feed', 'scope-mode:enforce']).success).toBe(true);
    expect(keyScopesSchema.safeParse(['lane:content-feed', 'lane:bast', 'scope-mode:enforce']).success).toBe(false);
  });

  it('holds exactly one route: POST the report', () => {
    expect(LANE_ROUTES['content-feed'].map((r) => `${r.method} ${r.pattern}`)).toEqual(['POST /api/content-pipeline/report']);
    expect(laneAllows('content-feed', 'POST', REPORT)).toBe(true);
  });

  it('refuses everything else', () => {
    for (const [m, p] of DENIED) expect(laneAllows('content-feed', m, p), `${m} ${p}`).toBe(false);
  });

  it('no other lane reaches the report route', () => {
    for (const lane of LANES.filter((l) => l !== 'content-feed')) expect(laneAllows(lane, 'POST', REPORT), lane).toBe(false);
  });

  it('an enforced key authenticates with its lane on the report route', async () => {
    findKey.mockResolvedValue(key(['lane:content-feed', 'scope-mode:enforce']));
    request(`POST ${REPORT}`);
    const auth = await requireAuth();
    expect(auth.lane).toBe('content-feed');
    expect(auth.laneEnforced).toBe(true);
    expect(createViolation).not.toHaveBeenCalled();
  });

  it('enforce: the key is refused (403) on every other route', async () => {
    findKey.mockResolvedValue(key(['lane:content-feed', 'scope-mode:enforce']));
    for (const [m, p] of DENIED) {
      resetKeyViolationThrottle();
      request(`${m} ${p}`);
      await expect(requireAuth(), `${m} ${p}`).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it('a key planted without scope-mode:enforce is still refused outside the lane', async () => {
    findKey.mockResolvedValue(key(['lane:content-feed']));
    request('GET /api/tasks');
    await expect(requireAuth()).rejects.toMatchObject({ statusCode: 403 });
  });
});
