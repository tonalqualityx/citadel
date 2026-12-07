/**
 * GET /api/priority/lines (task 74d489ab; spec 9.0 and 9.1): who may call (Mike's session, the front session and bast lanes;
 * everyone else 404 not_found), the filters, and that it answers from a pool built now. Pool and line logic are covered in
 * lib/priority/__tests__.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { tag: 'prisma' } }));
vi.mock('@/lib/priority/pool', () => ({ loadPool: vi.fn() }));

import { requireAuth } from '@/lib/auth/middleware';
import { loadPool } from '@/lib/priority/pool';
import { GET } from '../lines/route';
import type { Pool } from '@/lib/priority/types';

const auth = vi.mocked(requireAuth);
const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const OTHER_ADMIN = { userId: 'admin-2', role: 'admin', email: 'a@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session', laneEnforced: true };
const CHAT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast-chat', laneEnforced: true };

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '55555555-5555-4555-8555-555555555555';
const req = (q = '') => new NextRequest(new URL(`/api/priority/lines${q}`, 'http://localhost'));

const POOL: Pool = {
  owner_id: MIKE_USER_ID,
  checked_at: '2026-12-07T14:00:00.000Z',
  items: [
    { ref: 'task:a', source: 'task', title: 'Look over the staged site', client_id: null, project_id: P1, site_id: null, person: null, waiting_since: null, created_at: '2026-12-01T00:00:00.000Z', due: null, minutes: 20, minutes_basis: 'estimate', ask_kind: 'review', tags: [], facts: {} },
    { ref: 'task:b', source: 'task', title: 'Rotate the key', client_id: null, project_id: null, site_id: null, person: null, waiting_since: null, created_at: '2026-12-01T00:00:00.000Z', due: null, minutes: 10, minutes_basis: 'default', ask_kind: 'do', tags: [], facts: {} },
  ],
  projects: {
    [P1]: { project_id: P1, name: 'Stronghold', client_id: null, money: { amount: 4500, basis: 'scheduled_invoice', at_finish: true }, last_movement_at: null, waits_on: { who: 'nobody', name: null, since: null }, open_task_count: 1 },
    [P2]: { project_id: P2, name: 'VCDP', client_id: null, money: { amount: null, basis: 'none', at_finish: false }, last_movement_at: null, waits_on: { who: 'client', name: 'Dan', since: null }, open_task_count: 3 },
  },
  item_money: {},
  held_for_admin_day: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadPool).mockResolvedValue(POOL);
});

describe('GET /api/priority/lines', () => {
  it.each([['owner', OWNER], ['bast lane', BAST], ['front session', FRONT]])('answers the %s', async (_n, who) => {
    auth.mockResolvedValue(who as never);
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it.each([['another admin', OTHER_ADMIN], ['the chat lane', CHAT]])('404s %s', async (_n, who) => {
    auth.mockResolvedValue(who as never);
    const res = await GET(req());
    expect(res.status).toBe(404);
    expect(loadPool).not.toHaveBeenCalled();
  });

  it('with no filter: every unit with a move of his, built for Mike now', async () => {
    auth.mockResolvedValue(OWNER as never);
    const body = await (await GET(req())).json();
    expect(vi.mocked(loadPool).mock.calls[0][1]).toBe(MIKE_USER_ID);
    expect(vi.mocked(loadPool).mock.calls[0][3]).toEqual({ projectIds: [] });
    expect(body.built_at).toBe('2026-12-07T14:00:00.000Z');
    expect(body.lines.map((l: { unit_key: string }) => l.unit_key)).toEqual(['item:task:b', `project:${P1}`]);
  });

  it('with project_id: that project only, also when he has no move in it', async () => {
    auth.mockResolvedValue(BAST as never);
    const body = await (await GET(req(`?project_id=${P2}`))).json();
    expect(vi.mocked(loadPool).mock.calls[0][3]).toEqual({ projectIds: [P2] });
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0]).toMatchObject({ unit_key: `project:${P2}`, move: null, waits_on: { who: 'client', name: 'Dan' } });
  });

  it('with a project unit_key: the same', async () => {
    auth.mockResolvedValue(BAST as never);
    const body = await (await GET(req(`?unit_key=project:${P1}`))).json();
    expect(vi.mocked(loadPool).mock.calls[0][3]).toEqual({ projectIds: [P1] });
    expect(body.lines.map((l: { unit_key: string }) => l.unit_key)).toEqual([`project:${P1}`]);
  });

  it('with an item unit_key: that unit only', async () => {
    auth.mockResolvedValue(FRONT as never);
    const body = await (await GET(req('?unit_key=item:task:b'))).json();
    expect(body.lines.map((l: { unit_key: string }) => l.unit_key)).toEqual(['item:task:b']);
  });

  it('400s a bad project id', async () => {
    auth.mockResolvedValue(OWNER as never);
    expect((await GET(req('?project_id=nope'))).status).toBe(400);
    expect((await GET(req('?unit_key=project:nope'))).status).toBe(400);
  });
});
