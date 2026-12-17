/**
 * The money routes (dashboard version C step 5, task 2c5e8ea8; spec 9.3.2): the feed takes Mike's session, the front session
 * and the bast lane; recording a drafted reminder takes the bast lane only (Mike and the front session get 403); everyone
 * else 404 not_found. A key that is not a money key is 404; a bad body is 400. The services are covered in
 * lib/hub/__tests__/money*.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/services/user-timezone', () => ({ resolveUserTimezone: vi.fn().mockResolvedValue('America/New_York') }));
vi.mock('@/lib/hub/money', () => ({
  moneyFeed: vi.fn().mockResolvedValue({ items: [], failed: [], read_at: 'x' }),
  recordMoneyDraft: vi.fn().mockResolvedValue({ item_key: 'qbo:7' }),
}));

import { requireAuth } from '@/lib/auth/middleware';
import { recordMoneyDraft } from '@/lib/hub/money';
import { GET as feedGET } from '../money/route';
import { PUT as draftPUT } from '../money/drafts/[itemKey]/route';

const auth = vi.mocked(requireAuth);
const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const OTHER = { userId: 'someone-else', role: 'admin', email: 's@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session' };
const DRAFT = { draft_id: 'd1', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1', for_amount: 1200 };

const put = (key: string, body: unknown = DRAFT) =>
  draftPUT(new NextRequest(new URL(`/api/hub/money/drafts/${encodeURIComponent(key)}`, 'http://localhost'), { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), {
    params: Promise.resolve({ itemKey: encodeURIComponent(key) }),
  });

beforeEach(() => vi.clearAllMocks());

describe('who may call the money routes', () => {
  it('the feed: owner, front and bast read it, never cached; anyone else 404', async () => {
    for (const who of [OWNER, FRONT, BAST]) {
      auth.mockResolvedValue(who as never);
      const res = await feedGET();
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('no-store');
    }
    auth.mockResolvedValue(OTHER as never);
    expect((await feedGET()).status).toBe(404);
  });

  it('a drafted reminder: bast only; Mike and the front session 403; anyone else 404', async () => {
    auth.mockResolvedValue(BAST as never);
    expect((await put('qbo:7')).status).toBe(200);
    expect(vi.mocked(recordMoneyDraft).mock.calls[0][1]).toBe('qbo:7');
    for (const who of [OWNER, FRONT]) {
      auth.mockResolvedValue(who as never);
      expect((await put('qbo:7')).status).toBe(403);
    }
    auth.mockResolvedValue(OTHER as never);
    expect((await put('qbo:7')).status).toBe(404);
  });

  it('refuses a key that is not a money key, and a body that is not a Gmail draft for an amount', async () => {
    auth.mockResolvedValue(BAST as never);
    expect((await put('c:money')).status).toBe(404);
    expect((await put('qbo:7', { ...DRAFT, draft_url: 'https://example.test/x' })).status).toBe(400);
    expect((await put('qbo:7', { ...DRAFT, for_amount: -1 })).status).toBe(400);
    expect((await put('qbo:7', { ...DRAFT, to: 'someone' })).status).toBe(400);
    expect(recordMoneyDraft).not.toHaveBeenCalled();
  });
});
