/**
 * The deal routes (dashboard version C step 4, task baedf855; spec 9.2): who may call each one. The feed takes Mike's session,
 * the front session and the bast lane; the machine's writes (price options, follow-up clocks, drafts) take the bast lane;
 * Mike's pick takes his session only (a lane gets 403); the deal fields on PATCH /api/accords/:id take Mike or the bast lane;
 * everyone else 404 not_found. Validation is 400. The services are covered in lib/hub/__tests__/deals*.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn(), requireRole: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { accord: { update: vi.fn().mockResolvedValue({ id: 'a' }) } } }));
vi.mock('@/lib/services/user-timezone', () => ({ resolveUserTimezone: vi.fn().mockResolvedValue('America/New_York') }));
vi.mock('@/lib/api/formatters', () => ({ formatAccordResponse: vi.fn((a) => a) }));
vi.mock('@/lib/hub/load', () => ({ loadDealFeed: vi.fn().mockResolvedValue({ deals: [], read_at: 'x' }) }));
vi.mock('@/lib/hub/deals', () => ({
  setPriceOptions: vi.fn().mockResolvedValue([]),
  pickOption: vi.fn().mockResolvedValue({ options: [], price: 4500 }),
  recordFollowup: vi.fn().mockResolvedValue(null),
  recordFollowupDraft: vi.fn().mockResolvedValue({}),
  dealStepPatch: vi.fn().mockResolvedValue({ deal_step: 4, deal_step_at: new Date('2027-01-14T15:00:00Z') }),
}));

import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { pickOption, recordFollowup, recordFollowupDraft, setPriceOptions } from '@/lib/hub/deals';
import { GET as feedGET } from '../deals/route';
import { POST as followupPOST } from '../deals/[id]/followups/route';
import { PUT as draftPUT } from '../deals/followups/[waitId]/draft/route';
import { PUT as optionsPUT } from '../../accords/[id]/price-options/route';
import { POST as pickPOST } from '../../accords/[id]/price-options/[optionId]/pick/route';
import { PATCH as accordPATCH } from '../../accords/[id]/route';

const auth = vi.mocked(requireAuth);
const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const SABEEN = { userId: 'someone-else', role: 'admin', email: 's@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session' };
const WRIGHT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'wright' };

const A = '3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
const O = '4a1d4d66-7b4a-4d6e-8b88-1e5a7a8c4a22';
const req = (url: string, method = 'GET', body?: unknown) =>
  new NextRequest(new URL(url, 'http://localhost'), { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
const OPTIONS = { options: [{ kind: 'lean', amount: 3000, reason: 'r', basis: 'b' }, { kind: 'recommended', amount: 4500, reason: 'r', basis: 'b' }, { kind: 'full', amount: 6500, reason: 'r', basis: 'b' }] };
const FOLLOWUP = { thread_key: 'thread:desk@becomeindelible.com:t1', last_message_at: '2027-01-14T15:00:00Z', last_message_ref: '<m1@mail.example.test>', last_from: 'us' };
const DRAFT = { draft_id: 'd1', draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1' };

const call = {
  feed: () => feedGET(),
  options: (body: unknown = OPTIONS) => optionsPUT(req(`/api/accords/${A}/price-options`, 'PUT', body), { params: Promise.resolve({ id: A }) }),
  pick: (body: unknown = {}) => pickPOST(req(`/api/accords/${A}/price-options/${O}/pick`, 'POST', body), { params: Promise.resolve({ id: A, optionId: O }) }),
  followup: (body: unknown = FOLLOWUP) => followupPOST(req(`/api/hub/deals/${A}/followups`, 'POST', body), { params: Promise.resolve({ id: A }) }),
  draft: (body: unknown = DRAFT) => draftPUT(req(`/api/hub/deals/followups/${O}/draft`, 'PUT', body), { params: Promise.resolve({ waitId: O }) }),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('who may call the deal routes', () => {
  it('the feed: owner, front and bast read it; anyone else 404', async () => {
    for (const who of [OWNER, FRONT, BAST]) {
      auth.mockResolvedValue(who as never);
      const res = await call.feed();
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('no-store');
    }
    auth.mockResolvedValue(SABEEN as never);
    expect((await call.feed()).status).toBe(404);
  });

  it('the machine writes: bast only; the front session and Mike get 403; anyone else 404', async () => {
    for (const run of [call.options, call.followup, call.draft]) {
      auth.mockResolvedValue(BAST as never);
      expect((await run()).status).toBe(200);
      for (const who of [OWNER, FRONT]) {
        auth.mockResolvedValue(who as never);
        expect((await run()).status).toBe(403);
      }
      auth.mockResolvedValue(SABEEN as never);
      expect((await run()).status).toBe(404);
    }
    expect(setPriceOptions).toHaveBeenCalledTimes(1);
    expect(recordFollowup).toHaveBeenCalledTimes(1);
    expect(recordFollowupDraft).toHaveBeenCalledTimes(1);
  });

  it("Mike's pick: his session only; a lane gets 403 so no agent picks a price", async () => {
    auth.mockResolvedValue(OWNER as never);
    expect((await call.pick()).status).toBe(200);
    expect(pickOption).toHaveBeenCalledWith(expect.anything(), A, O, false, MIKE_USER_ID, expect.any(Date));
    expect((await call.pick({ unpick: true })).status).toBe(200);
    expect(vi.mocked(pickOption).mock.calls[1][3]).toBe(true);
    for (const who of [BAST, FRONT]) {
      auth.mockResolvedValue(who as never);
      expect((await call.pick()).status).toBe(403);
    }
    auth.mockResolvedValue(SABEEN as never);
    expect((await call.pick()).status).toBe(404);
    expect(pickOption).toHaveBeenCalledTimes(2);
  });

  it('validates the bodies: three options of each kind, a thread key, a Gmail draft link', async () => {
    auth.mockResolvedValue(BAST as never);
    expect((await call.options({ options: OPTIONS.options.slice(0, 2) })).status).toBe(400);
    expect((await call.followup({ ...FOLLOWUP, thread_key: 'not-a-thread' })).status).toBe(400);
    expect((await call.followup({ ...FOLLOWUP, last_from: 'nobody' })).status).toBe(400);
    expect((await call.draft({ ...DRAFT, draft_url: 'https://example.test/d1' })).status).toBe(400);
  });
});

describe('PATCH /api/accords/:id, the deal fields', () => {
  const patch = (body: unknown) => accordPATCH(req(`/api/accords/${A}`, 'PATCH', body), { params: Promise.resolve({ id: A }) });

  it('Mike and the bast lane set the stage, words and range; another lane or person gets 403', async () => {
    for (const who of [OWNER, BAST]) {
      auth.mockResolvedValue(who as never);
      expect((await patch({ deal_step: 4, work_type: 'Website rebuild', price_low: 3000, price_high: 6500 })).status).toBe(200);
    }
    expect(vi.mocked(prisma.accord.update).mock.calls[0][0]).toMatchObject({ where: { id: A }, data: { deal_step: 4, work_type: 'Website rebuild', price_low: 3000, price_high: 6500 } });
    for (const who of [WRIGHT, SABEEN, FRONT]) {
      auth.mockResolvedValue(who as never);
      expect((await patch({ ask_summary: 'x' })).status).toBe(403);
    }
  });

  it('a body with only deal fields skips the role check; any other field keeps it', async () => {
    auth.mockResolvedValue(BAST as never);
    await patch({ ask_summary: 'They want a new site.' });
    expect(requireRole).not.toHaveBeenCalled();
    await patch({ ask_summary: 'x', notes: 'y' });
    expect(requireRole).toHaveBeenCalledTimes(1);
  });

  it('refuses a stage outside 1 to 8 and a range that runs backwards', async () => {
    auth.mockResolvedValue(OWNER as never);
    expect((await patch({ deal_step: 9 })).status).toBe(400);
    expect((await patch({ price_low: 7000, price_high: 3000 })).status).toBe(400);
  });
});
