import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { AuthError } from '@/lib/api/errors';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    questFlourish: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { GET as listGET, POST as addPOST } from '../pool/route';
import { POST as pickPOST } from '../pool/pick/route';
import { PATCH as entryPATCH } from '../pool/[id]/route';
import { contentHash } from '@/lib/quest-board/pool/hash';

const auth = vi.mocked(requireAuth);
const db = prisma.questFlourish as unknown as Record<'findMany' | 'findUnique' | 'create' | 'update' | 'updateMany', Mock>;

const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const OTHER_ADMIN = { userId: 'admin-2', role: 'admin', email: 'a@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const BAST_UNLANED = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session', laneEnforced: true };
const CHAT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast-chat', laneEnforced: true };

const ID = '3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
let n = 0;
function row(over: Record<string, unknown> = {}) {
  n += 1;
  return {
    id: over.id ?? `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    kind: 'celebration', scope: 'card', text: `line ${n}`, character: null, art: null, weight: 1, active: true,
    source: 'seed', added_by_user_id: null, added_by_lane: null, content_hash: `h${n}`, times_picked: 0, last_picked_at: null,
    created_at: new Date('2026-11-29T10:00:00Z'), updated_at: new Date('2026-11-29T10:00:00Z'),
    ...over,
  };
}
const req = (url: string, init?: { method?: string; body?: unknown }) =>
  new NextRequest(new URL(url, 'http://localhost'), { method: init?.method ?? 'GET', ...(init?.body !== undefined ? { body: JSON.stringify(init.body), headers: { 'content-type': 'application/json' } } : {}) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  n = 0;
  auth.mockResolvedValue(OWNER);
  db.findMany.mockResolvedValue([]);
  db.updateMany.mockResolvedValue({ count: 0 });
  db.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row({ ...data, art: data.art === Prisma.DbNull ? null : data.art }));
});

describe('GET /api/quest-board/pool', () => {
  it('401 without auth', async () => {
    auth.mockRejectedValue(new AuthError('Authentication required', 401));
    expect((await listGET(req('/api/quest-board/pool'))).status).toBe(401);
  });

  it('owner, front session and bast lane read it, with no-store; counters are left out', async () => {
    db.findMany.mockResolvedValue([row({ times_picked: 4, last_picked_at: new Date() })]);
    for (const who of [OWNER, FRONT, BAST, BAST_UNLANED]) {
      auth.mockResolvedValue(who);
      const res = await listGET(req('/api/quest-board/pool'));
      expect(res.status, JSON.stringify(who)).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = await res.json();
      expect(body.entries).toHaveLength(1);
      expect(body.entries[0]).not.toHaveProperty('times_picked');
      expect(body.entries[0]).not.toHaveProperty('last_picked_at');
    }
  });

  it('another admin and another lane get 404 not_found', async () => {
    for (const who of [OTHER_ADMIN, CHAT]) {
      auth.mockResolvedValue(who);
      const res = await listGET(req('/api/quest-board/pool'));
      expect(res.status).toBe(404);
      expect((await res.json()).code).toBe('not_found');
    }
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it('filters by kind and scope, active only unless include_inactive', async () => {
    await listGET(req('/api/quest-board/pool?kind=finisher&scope=card'));
    expect(db.findMany.mock.calls[0][0].where).toEqual({ kind: 'finisher', scope: 'card', active: true });
    await listGET(req('/api/quest-board/pool?include_inactive=true'));
    expect(db.findMany.mock.calls[1][0].where).toEqual({});
  });

  it('400 invalid on a bad filter, and every error answer is no-store', async () => {
    const res = await listGET(req('/api/quest-board/pool?kind=joke'));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('invalid');
    expect(res.headers.get('cache-control')).toBe('no-store');
    auth.mockResolvedValue(OTHER_ADMIN);
    const nf = await listGET(req('/api/quest-board/pool'));
    expect(nf.status).toBe(404);
    expect(nf.headers.get('cache-control')).toBe('no-store');
  });

  it('a body that is not JSON is 400 invalid, not a server error', async () => {
    const res = await addPOST(new NextRequest(new URL('/api/quest-board/pool', 'http://localhost'), { method: 'POST', body: '{nope', headers: { 'content-type': 'application/json' } }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('invalid');
  });
});

describe('POST /api/quest-board/pool', () => {
  const cel = { kind: 'celebration', scope: 'card', text: 'Hell yes. Next.', source: 'bast' };
  const fin = { kind: 'finisher', scope: 'card', text: 'SNIKT!', character: 'Wolverine', art: { mark: 'claws' as const, stamp: null }, source: 'weekly', weight: 2 };

  it('the bast lane adds entries with no deploy; the hash and the lane are stamped server side', async () => {
    auth.mockResolvedValue(BAST);
    const res = await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: [cel, fin] } }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.added).toHaveLength(2);
    expect(body.skipped).toEqual([]);
    const first = db.create.mock.calls[0][0].data;
    expect(first.content_hash).toBe(contentHash(cel));
    expect(first.added_by_user_id).toBe(BAST_USER_ID);
    expect(first.added_by_lane).toBe('bast');
    expect(first.art).toBe(Prisma.DbNull);
    expect(db.create.mock.calls[1][0].data.art).toEqual({ mark: 'claws', stamp: null });
    expect(db.create.mock.calls[1][0].data.weight).toBe(2);
  });

  it('a repeat already in the pool, or twice in one batch, is skipped as a repeat, not an error', async () => {
    db.findMany.mockResolvedValue([{ content_hash: contentHash(fin) }]);
    const res = await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: [cel, { ...cel, text: '  hell YES.   next. ' }, fin] } }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.added).toHaveLength(1);
    expect(body.skipped.map((s: { reason: string }) => s.reason)).toEqual(['repeat', 'repeat']);
  });

  it('a race on the unique hash is a repeat too', async () => {
    db.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    const body = await (await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: [cel] } }))).json();
    expect(body.added).toEqual([]);
    expect(body.skipped).toEqual([{ text: cel.text, reason: 'repeat' }]);
  });

  it('markup, a web address, a bad mark or source mike from a lane is skipped as invalid with a detail', async () => {
    auth.mockResolvedValue(BAST);
    const bad = [
      { ...cel, text: '<img src=x onerror=alert(1)>' },
      { ...cel, text: 'more at https://example.test' },
      { ...fin, art: { mark: 'laser', stamp: null } },
      { ...cel, text: 'from Mike', source: 'mike' },
      'not an object',
    ];
    const body = await (await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: bad } }))).json();
    expect(body.added).toEqual([]);
    expect(body.skipped).toHaveLength(5);
    for (const s of body.skipped) {
      expect(s.reason).toBe('invalid');
      expect(typeof s.detail).toBe('string');
    }
    expect(db.create).not.toHaveBeenCalled();
  });

  it('the owner may write source mike', async () => {
    const body = await (await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: [{ ...cel, source: 'mike' }] } }))).json();
    expect(body.added).toHaveLength(1);
    expect(db.create.mock.calls[0][0].data.added_by_lane).toBeNull();
  });

  it('the front session, another admin and another lane cannot add (404)', async () => {
    for (const who of [FRONT, OTHER_ADMIN, CHAT]) {
      auth.mockResolvedValue(who);
      expect((await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: [cel] } }))).status).toBe(404);
    }
    expect(db.create).not.toHaveBeenCalled();
  });

  it('400 on an empty list or more than 100', async () => {
    expect((await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: [] } }))).status).toBe(400);
    expect((await addPOST(req('/api/quest-board/pool', { method: 'POST', body: { entries: Array(101).fill(cel) } }))).status).toBe(400);
  });
});

describe('POST /api/quest-board/pool/pick', () => {
  const finishers = Array.from({ length: 3 }, (_, i) => row({ kind: 'finisher', text: `F${i}`, art: { mark: 'x', stamp: null } }));
  const cards = Array.from({ length: 3 }, () => row({ kind: 'celebration', scope: 'card' }));
  const cleared = Array.from({ length: 2 }, () => row({ kind: 'celebration', scope: 'board_cleared' }));

  it('finish returns a finisher and bumps the pick counters of what it returned', async () => {
    db.findMany.mockResolvedValue([...finishers, ...cards]);
    const res = await pickPOST(req('/api/quest-board/pool/pick', { method: 'POST', body: { event: 'finish', item_id: 'item-1' } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.finisher.kind).toBe('finisher');
    expect(body.celebration === null || body.celebration.kind === 'celebration').toBe(true);
    const ids = db.updateMany.mock.calls[0][0].where.id.in;
    expect(ids).toContain(body.finisher.id);
    expect(db.updateMany.mock.calls[0][0].data.times_picked).toEqual({ increment: 1 });
  });

  it('board_cleared returns no finisher and a board cleared celebration, read from that scope only', async () => {
    db.findMany.mockResolvedValue(cleared);
    const body = await (await pickPOST(req('/api/quest-board/pool/pick', { method: 'POST', body: { event: 'board_cleared' } }))).json();
    expect(body.finisher).toBeNull();
    expect(body.celebration.scope).toBe('board_cleared');
    expect(db.findMany.mock.calls[0][0].where).toEqual({ active: true, kind: 'celebration', scope: 'board_cleared' });
  });

  it('an empty pool answers nulls and writes nothing', async () => {
    const body = await (await pickPOST(req('/api/quest-board/pool/pick', { method: 'POST', body: { event: 'finish' } }))).json();
    expect(body).toEqual({ finisher: null, celebration: null });
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('only the owner picks: lane keys and other admins get 404', async () => {
    for (const who of [BAST, FRONT, OTHER_ADMIN]) {
      auth.mockResolvedValue(who);
      expect((await pickPOST(req('/api/quest-board/pool/pick', { method: 'POST', body: { event: 'finish' } }))).status).toBe(404);
    }
  });

  it('400 invalid on an unknown event', async () => {
    const res = await pickPOST(req('/api/quest-board/pool/pick', { method: 'POST', body: { event: 'party' } }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('invalid');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('PATCH /api/quest-board/pool/:id', () => {
  it('switches an entry off or changes its weight (owner and bast lane)', async () => {
    db.findUnique.mockResolvedValue(row({ id: ID }));
    db.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row({ id: ID, ...data }));
    for (const who of [OWNER, BAST]) {
      auth.mockResolvedValue(who);
      const res = await entryPATCH(req(`/api/quest-board/pool/${ID}`, { method: 'PATCH', body: { active: false, weight: 3 } }), params(ID));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.entry.active).toBe(false);
      expect(body.entry.weight).toBe(3);
    }
  });

  it('404 for an unknown or malformed id, 400 for an empty body or a bad weight', async () => {
    db.findUnique.mockResolvedValue(null);
    expect((await entryPATCH(req(`/api/quest-board/pool/${ID}`, { method: 'PATCH', body: { active: false } }), params(ID))).status).toBe(404);
    expect((await entryPATCH(req('/api/quest-board/pool/nope', { method: 'PATCH', body: { active: false } }), params('nope'))).status).toBe(404);
    db.findUnique.mockResolvedValue(row({ id: ID }));
    expect((await entryPATCH(req(`/api/quest-board/pool/${ID}`, { method: 'PATCH', body: {} }), params(ID))).status).toBe(400);
    expect((await entryPATCH(req(`/api/quest-board/pool/${ID}`, { method: 'PATCH', body: { weight: 9 } }), params(ID))).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('the front session and other callers get 404', async () => {
    for (const who of [FRONT, OTHER_ADMIN, CHAT]) {
      auth.mockResolvedValue(who);
      expect((await entryPATCH(req(`/api/quest-board/pool/${ID}`, { method: 'PATCH', body: { active: false } }), params(ID))).status).toBe(404);
    }
  });
});
