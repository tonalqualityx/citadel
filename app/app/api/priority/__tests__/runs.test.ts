/**
 * The run routes (task 6f6fe575; spec 9.2 to 9.4): who may call, a second morning call answers the existing run, the
 * once-only delivery write, today's run or 404 not_built, and the fresh rank with the at-once compare. The ranking itself
 * is covered in lib/priority/__tests__.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

const db = vi.hoisted(() => ({
  priorityRun: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
  questBoardDay: { findUnique: vi.fn() },
}));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: db }));
vi.mock('@/lib/services/user-timezone', () => ({ resolveUserTimezone: vi.fn(async () => 'America/New_York') }));
vi.mock('@/lib/priority/run', async (orig) => {
  const real = await orig<typeof import('@/lib/priority/run')>();
  return { ...real, buildRun: vi.fn(), findMorningRun: vi.fn(), buildRanking: vi.fn() };
});
vi.mock('@/lib/priority/publish', () => ({ publishMorningRun: vi.fn(async () => ({ board: 'not_built' })) }));

import { requireAuth } from '@/lib/auth/middleware';
import { buildRun, findMorningRun, buildRanking } from '@/lib/priority/run';
import { publishMorningRun } from '@/lib/priority/publish';
import { POST, GET as LIST } from '../runs/route';
import { PATCH } from '../runs/[id]/route';
import { GET as TODAY } from '../today/route';
import { GET as RANK } from '../rank/route';

const auth = vi.mocked(requireAuth);
const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const OTHER_ADMIN = { userId: 'admin-2', role: 'admin', email: 'a@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session', laneEnforced: true };

const RUN_ID = '22222222-2222-4222-8222-222222222222';
const row = (over: Record<string, unknown> = {}) => ({
  id: RUN_ID,
  owner_user_id: MIKE_USER_ID,
  date: new Date('2026-12-07T00:00:00.000Z'),
  kind: 'morning',
  ruleset: 'v2',
  built_at: new Date('2026-12-07T10:00:00.000Z'),
  units: [],
  groups: [],
  day: {},
  counts: { moving_without_you: 0, waiting_on_others: 0, held_for_admin_day: 0 },
  message_text: null,
  delivered_at: null,
  delivery: null,
  created_at: new Date('2026-12-07T10:00:00.000Z'),
  updated_at: new Date('2026-12-07T10:00:00.000Z'),
  ...over,
});
const req = (path: string, init?: { method: string; body: unknown }) =>
  new NextRequest(new URL(path, 'http://localhost'), init ? { method: init.method, body: JSON.stringify(init.body), headers: { 'content-type': 'application/json' } } : undefined);
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(buildRun).mockResolvedValue(row() as never);
  vi.mocked(findMorningRun).mockResolvedValue(null);
});

describe('POST /api/priority/runs', () => {
  it.each([['bast lane', BAST], ['front session', FRONT]])('builds, stores and publishes a morning run for the %s', async (_n, who) => {
    auth.mockResolvedValue(who as never);
    const res = await POST(req('/api/priority/runs', { method: 'POST', body: { kind: 'morning' } }));
    expect(res.status).toBe(201);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(vi.mocked(buildRun).mock.calls[0][1]).toBe(MIKE_USER_ID);
    expect(publishMorningRun).toHaveBeenCalledTimes(1);
    expect((await res.json()).board).toEqual({ board: 'not_built' });
  });

  it.each([['the owner session', OWNER], ['another admin', OTHER_ADMIN]])('404s %s', async (_n, who) => {
    auth.mockResolvedValue(who as never);
    const res = await POST(req('/api/priority/runs', { method: 'POST', body: { kind: 'morning' } }));
    expect(res.status).toBe(404);
    expect(buildRun).not.toHaveBeenCalled();
  });

  it('a second morning call on the same date answers the existing run with 200, unless force', async () => {
    auth.mockResolvedValue(BAST as never);
    vi.mocked(findMorningRun).mockResolvedValue(row() as never);
    const again = await POST(req('/api/priority/runs', { method: 'POST', body: { kind: 'morning' } }));
    expect(again.status).toBe(200);
    expect((await again.json()).existing).toBe(true);
    expect(buildRun).not.toHaveBeenCalled();
    const forced = await POST(req('/api/priority/runs', { method: 'POST', body: { kind: 'morning', force: true } }));
    expect(forced.status).toBe(201);
    expect(buildRun).toHaveBeenCalledTimes(1);
  });

  it('a preview is stored but never published', async () => {
    auth.mockResolvedValue(FRONT as never);
    vi.mocked(buildRun).mockResolvedValue(row({ kind: 'preview' }) as never);
    const res = await POST(req('/api/priority/runs', { method: 'POST', body: { kind: 'preview' } }));
    expect(res.status).toBe(201);
    expect(publishMorningRun).not.toHaveBeenCalled();
    expect((await res.json()).board).toBeNull();
  });

  it('400s a bad kind', async () => {
    auth.mockResolvedValue(BAST as never);
    const res = await POST(req('/api/priority/runs', { method: 'POST', body: { kind: 'evening' } }));
    expect(res.status).toBe(400);
  });
});

describe('GET /api/priority/runs', () => {
  it('lists runs between two dates, newest first, for the owner', async () => {
    auth.mockResolvedValue(OWNER as never);
    db.priorityRun.findMany.mockResolvedValue([row()]);
    const res = await LIST(req('/api/priority/runs?from=2026-12-01&to=2026-12-07&kind=morning'));
    expect(res.status).toBe(200);
    const args = db.priorityRun.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ owner_user_id: MIKE_USER_ID, kind: 'morning', date: { gte: new Date('2026-12-01T00:00:00.000Z'), lte: new Date('2026-12-07T00:00:00.000Z') } });
    expect(args.orderBy[0]).toEqual({ date: 'desc' });
    expect((await res.json()).runs[0].date).toBe('2026-12-07');
  });
});

describe('PATCH /api/priority/runs/:id', () => {
  const body = { message_text: 'Good morning', delivered_at: '2026-12-07T10:00:05.000Z', delivery: { path: 'tmux', detail: 'front' } };

  it('writes the delivered text once', async () => {
    auth.mockResolvedValue(BAST as never);
    db.priorityRun.findFirst.mockResolvedValue(row());
    db.priorityRun.updateMany.mockResolvedValue({ count: 1 });
    db.priorityRun.findUniqueOrThrow.mockResolvedValue(row({ message_text: 'Good morning', delivered_at: new Date(body.delivered_at), delivery: body.delivery }));
    const res = await PATCH(req(`/api/priority/runs/${RUN_ID}`, { method: 'PATCH', body }), params(RUN_ID));
    expect(res.status).toBe(200);
    expect(db.priorityRun.updateMany.mock.calls[0][0].where).toEqual({ id: RUN_ID, delivered_at: null });
    expect((await res.json()).run.message_text).toBe('Good morning');
  });

  it('409s a second write', async () => {
    auth.mockResolvedValue(FRONT as never);
    db.priorityRun.findFirst.mockResolvedValue(row({ delivered_at: new Date() }));
    db.priorityRun.updateMany.mockResolvedValue({ count: 0 });
    const res = await PATCH(req(`/api/priority/runs/${RUN_ID}`, { method: 'PATCH', body }), params(RUN_ID));
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain('already_delivered');
  });

  it('404s an unknown run and the owner session', async () => {
    auth.mockResolvedValue(BAST as never);
    db.priorityRun.findFirst.mockResolvedValue(null);
    expect((await PATCH(req(`/api/priority/runs/${RUN_ID}`, { method: 'PATCH', body }), params(RUN_ID))).status).toBe(404);
    auth.mockResolvedValue(OWNER as never);
    expect((await PATCH(req(`/api/priority/runs/${RUN_ID}`, { method: 'PATCH', body }), params(RUN_ID))).status).toBe(404);
  });
});

describe('GET /api/priority/today', () => {
  it('answers today\'s morning run, or 404 not_built', async () => {
    auth.mockResolvedValue(OWNER as never);
    vi.mocked(findMorningRun).mockResolvedValue(row() as never);
    expect((await TODAY()).status).toBe(200);
    vi.mocked(findMorningRun).mockResolvedValue(null);
    const res = await TODAY();
    expect(res.status).toBe(404);
    expect(JSON.stringify(await res.json())).toContain('not_built');
  });
});

describe('GET /api/priority/rank', () => {
  it('answers a fresh rank, and with against_run the compare', async () => {
    auth.mockResolvedValue(FRONT as never);
    vi.mocked(buildRanking).mockResolvedValue({ date: '2026-12-07', ranked: [] } as never);
    const plain = await RANK(req('/api/priority/rank'));
    expect(plain.status).toBe(200);
    expect((await plain.json()).outranks).toBeUndefined();

    db.priorityRun.findFirst.mockResolvedValue(row());
    db.questBoardDay.findUnique.mockResolvedValue({ items: [] });
    const compared = await RANK(req(`/api/priority/rank?against_run=${RUN_ID}`));
    expect(compared.status).toBe(200);
    expect((await compared.json()).outranks).toEqual([]);
  });

  it('404s an unknown run', async () => {
    auth.mockResolvedValue(BAST as never);
    vi.mocked(buildRanking).mockResolvedValue({ date: '2026-12-07', ranked: [] } as never);
    db.priorityRun.findFirst.mockResolvedValue(null);
    expect((await RANK(req(`/api/priority/rank?against_run=${RUN_ID}`))).status).toBe(404);
  });
});
