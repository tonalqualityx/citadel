/**
 * The Quest Board board routes (task 95cfe4ed; spec 3.1 to 3.9, 4.1, 4.2): who may call each route (Mike's session, the front
 * session and bast lanes; every other caller 404 not_found), validation answers 400 invalid, the service's codes pass through,
 * every answer is no-store, and the summary degrades part by part. The service logic itself is covered by the pure tests and
 * the real-database test in lib/quest-board/__tests__.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { ApiError, AuthError } from '@/lib/api/errors';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { tag: 'prisma' } }));
vi.mock('@/lib/quest-board/board', () => ({ readBoard: vi.fn() }));
vi.mock('@/lib/quest-board/service', () => ({
  setBoard: vi.fn(), addItem: vi.fn(), reorderBoard: vi.fn(), actOnItem: vi.fn(), editItem: vi.fn(), listSkips: vi.fn(),
}));
vi.mock('@/lib/quest-board/summary', () => ({ loadSummary: vi.fn() }));

import { requireAuth } from '@/lib/auth/middleware';
import { readBoard } from '@/lib/quest-board/board';
import { actOnItem, addItem, editItem, listSkips, reorderBoard, setBoard } from '@/lib/quest-board/service';
import { loadSummary } from '@/lib/quest-board/summary';
import { GET as boardGET } from '../route';
import { PUT as todayPUT } from '../today/route';
import { POST as itemsPOST } from '../items/route';
import { PATCH as itemPATCH } from '../items/[id]/route';
import { POST as actPOST } from '../items/[id]/act/route';
import { POST as reorderPOST } from '../reorder/route';
import { GET as skipsGET } from '../skips/route';
import { GET as summaryGET } from '../summary/route';

const auth = vi.mocked(requireAuth);
const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const OTHER_ADMIN = { userId: 'admin-2', role: 'admin', email: 'a@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const BAST_UNLANED = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session', laneEnforced: true };
const CHAT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast-chat', laneEnforced: true };
const OTHER_KEY = { userId: 'someone', role: 'pm', email: 's@x', via: 'api_key' as const };

const ID = '3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
const BOARD = { date: '2026-11-29', timezone: 'America/New_York', version: 3, set_at: null, carried_from: null, cleared_at: null, items: [], counts: { open: 0, finished: 0, not_today: 0, emergencies: 0 }, battle: { free_minutes: 300, goal_minutes: 180, done_minutes: 0, open_minutes: 0, won: false } };

const req = (url: string, init?: { method?: string; body?: unknown; raw?: string }) =>
  new NextRequest(new URL(url, 'http://localhost'), {
    method: init?.method ?? 'GET',
    ...(init?.raw !== undefined ? { body: init.raw, headers: { 'content-type': 'application/json' } } : init?.body !== undefined ? { body: JSON.stringify(init.body), headers: { 'content-type': 'application/json' } } : {}),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

type Call = { name: string; run: () => Promise<Response> };
const CALLS: Call[] = [
  { name: 'GET board', run: () => boardGET(req('/api/quest-board')) },
  { name: 'PUT today', run: () => todayPUT(req('/api/quest-board/today', { method: 'PUT', body: { items: [] } })) },
  { name: 'POST items', run: () => itemsPOST(req('/api/quest-board/items', { method: 'POST', body: { ref: `note:${ID}` } })) },
  { name: 'PATCH item', run: () => itemPATCH(req(`/api/quest-board/items/${ID}`, { method: 'PATCH', body: { reason: 'x' } }), params(ID)) },
  { name: 'POST act', run: () => actPOST(req(`/api/quest-board/items/${ID}/act`, { method: 'POST', body: { action: 'drop' } }), params(ID)) },
  { name: 'POST reorder', run: () => reorderPOST(req('/api/quest-board/reorder', { method: 'POST', body: { ids: [ID] } })) },
  { name: 'GET skips', run: () => skipsGET(req('/api/quest-board/skips')) },
  { name: 'GET summary', run: () => summaryGET() },
];

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue(OWNER);
  vi.mocked(readBoard).mockResolvedValue(BOARD as never);
  for (const fn of [setBoard, addItem, reorderBoard, editItem]) vi.mocked(fn).mockResolvedValue(BOARD as never);
  vi.mocked(actOnItem).mockResolvedValue({ board: BOARD, item_id: ID, item_state: 'dropped', board_cleared: false } as never);
  vi.mocked(listSkips).mockResolvedValue({ items: [] });
  vi.mocked(loadSummary).mockResolvedValue({ date: '2026-11-29', money: null, pipeline: null, projects: null, triage: null, content: null, calendar: null, free_minutes: null });
});

describe('who may call', () => {
  it('Mike\'s session, the front session and the bast lane (with or without the lane scope) reach every board route, no-store', async () => {
    for (const who of [OWNER, FRONT, BAST, BAST_UNLANED]) {
      auth.mockResolvedValue(who);
      for (const c of CALLS) {
        const res = await c.run();
        expect(res.status, `${c.name} as ${JSON.stringify(who)}`).toBeLessThan(300);
        expect(res.headers.get('cache-control'), c.name).toBe('no-store');
      }
    }
  });

  it('another admin, another lane and another user\'s key get 404 not_found, and nothing is read', async () => {
    for (const who of [OTHER_ADMIN, CHAT, OTHER_KEY]) {
      auth.mockResolvedValue(who);
      for (const c of CALLS) {
        const res = await c.run();
        expect(res.status, `${c.name} as ${who.userId}/${'lane' in who ? who.lane : ''}`).toBe(404);
        expect((await res.json()).code).toBe('not_found');
      }
    }
    expect(readBoard).not.toHaveBeenCalled();
    expect(setBoard).not.toHaveBeenCalled();
    expect(loadSummary).not.toHaveBeenCalled();
  });

  it('no credentials is 401', async () => {
    auth.mockRejectedValue(new AuthError('Authentication required', 401));
    for (const c of CALLS) expect((await c.run()).status, c.name).toBe(401);
  });

  it('the writer names the owner\'s board, the actor and the lane; the API never takes a user id from the request', async () => {
    auth.mockResolvedValue(FRONT);
    await todayPUT(req('/api/quest-board/today', { method: 'PUT', body: { items: [] } }));
    expect(vi.mocked(setBoard).mock.calls[0][1]).toEqual({ ownerId: MIKE_USER_ID, actor: 'bast', lane: 'front-session', setBy: 'front-session' });
    auth.mockResolvedValue(OWNER);
    await todayPUT(req('/api/quest-board/today', { method: 'PUT', body: { items: [] } }));
    expect(vi.mocked(setBoard).mock.calls[1][1]).toEqual({ ownerId: MIKE_USER_ID, actor: 'mike', lane: null, setBy: 'mike' });
    auth.mockResolvedValue(BAST);
    await boardGET(req('/api/quest-board'));
    expect(vi.mocked(readBoard).mock.calls[0][1]).toBe(MIKE_USER_ID);
  });
});

describe('GET /api/quest-board', () => {
  it('passes since_version and since_date through and answers unchanged as is', async () => {
    vi.mocked(readBoard).mockResolvedValue({ unchanged: true, version: 3, date: '2026-11-29' });
    const res = await boardGET(req('/api/quest-board?since_version=3&since_date=2026-11-29'));
    expect(await res.json()).toEqual({ unchanged: true, version: 3, date: '2026-11-29' });
    expect(vi.mocked(readBoard).mock.calls[0].slice(3)).toEqual([3, '2026-11-29']);
  });

  it('a since_version that is not a number, or a since_date that is not a day, is 400 invalid', async () => {
    for (const qs of ['since_version=abc', 'since_version=3&since_date=yesterday']) {
      const res = await boardGET(req(`/api/quest-board?${qs}`));
      expect(res.status, qs).toBe(400);
      expect((await res.json()).code).toBe('invalid');
    }
  });
});

describe('validation and codes', () => {
  it('bad bodies are 400 invalid and never reach the service', async () => {
    const bad: [string, () => Promise<Response>][] = [
      ['not JSON', () => todayPUT(req('/api/quest-board/today', { method: 'PUT', raw: '{nope' }))],
      ['unknown field', () => todayPUT(req('/api/quest-board/today', { method: 'PUT', body: { items: [], extra: 1 } }))],
      ['duplicate ref', () => todayPUT(req('/api/quest-board/today', { method: 'PUT', body: { items: [{ ref: 'note:1' }, { ref: 'note:1' }] } }))],
      ['bad ask kind', () => itemsPOST(req('/api/quest-board/items', { method: 'POST', body: { ref: 'note:1', ask_kind: 'shout' } }))],
      ['size too big', () => itemsPOST(req('/api/quest-board/items', { method: 'POST', body: { ref: 'note:1', size_minutes: 481 } }))],
      ['javascript link', () => itemsPOST(req('/api/quest-board/items', { method: 'POST', body: { ref: 'note:1', links: [{ label: 'x', href: 'javascript:alert(1)' }] } }))],
      ['empty edit', () => itemPATCH(req(`/api/quest-board/items/${ID}`, { method: 'PATCH', body: {} }), params(ID))],
      ['unknown action', () => actPOST(req(`/api/quest-board/items/${ID}/act`, { method: 'POST', body: { action: 'explode' } }), params(ID))],
      ['bad outcome', () => actPOST(req(`/api/quest-board/items/${ID}/act`, { method: 'POST', body: { action: 'finish', outcome: 'won' } }), params(ID))],
      ['reorder both', () => reorderPOST(req('/api/quest-board/reorder', { method: 'POST', body: { ids: [ID], refs: ['note:1'] } }))],
      ['skips days 15', () => skipsGET(req('/api/quest-board/skips?days=15'))],
    ];
    for (const [name, run] of bad) {
      const res = await run();
      expect(res.status, name).toBe(400);
      expect((await res.json()).code, name).toBe('invalid');
    }
    expect(setBoard).not.toHaveBeenCalled();
    expect(addItem).not.toHaveBeenCalled();
    expect(actOnItem).not.toHaveBeenCalled();
  });

  it('an item id that is not a uuid is 404 not_found', async () => {
    expect((await actPOST(req('/api/quest-board/items/nope/act', { method: 'POST', body: { action: 'drop' } }), params('nope'))).status).toBe(404);
    expect((await itemPATCH(req('/api/quest-board/items/nope', { method: 'PATCH', body: { reason: 'x' } }), params('nope'))).status).toBe(404);
  });

  it('the service\'s refusals keep their status and code', async () => {
    const cases: [ApiError, () => Promise<Response>][] = [
      [new ApiError('x', 422, 'too_many'), () => todayPUT(req('/api/quest-board/today', { method: 'PUT', body: { items: [] } }))],
      [new ApiError('x', 422, 'bad_ref'), () => itemsPOST(req('/api/quest-board/items', { method: 'POST', body: { ref: 'nope' } }))],
      [new ApiError('x', 422, 'restates_card'), () => itemPATCH(req(`/api/quest-board/items/${ID}`, { method: 'PATCH', body: { reason: 'x' } }), params(ID))],
      [new ApiError('x', 409, 'not_open'), () => actPOST(req(`/api/quest-board/items/${ID}/act`, { method: 'POST', body: { action: 'drop' } }), params(ID))],
      [new ApiError('x', 409, 'cannot_reopen'), () => actPOST(req(`/api/quest-board/items/${ID}/act`, { method: 'POST', body: { action: 'reopen' } }), params(ID))],
      [new ApiError('x', 403, 'not_allowed'), () => actPOST(req(`/api/quest-board/items/${ID}/act`, { method: 'POST', body: { action: 'finish' } }), params(ID))],
    ];
    for (const fn of [setBoard, addItem, editItem]) vi.mocked(fn).mockReset();
    vi.mocked(setBoard).mockRejectedValueOnce(cases[0][0]);
    vi.mocked(addItem).mockRejectedValueOnce(cases[1][0]);
    vi.mocked(editItem).mockRejectedValueOnce(cases[2][0]);
    vi.mocked(actOnItem).mockRejectedValueOnce(cases[3][0]).mockRejectedValueOnce(cases[4][0]).mockRejectedValueOnce(cases[5][0]);
    for (const [err, run] of cases) {
      const res = await run();
      expect(res.status, err.code).toBe(err.statusCode);
      expect((await res.json()).code).toBe(err.code);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('add answers 201; act answers the board with the item state and the cleared flag', async () => {
    expect((await itemsPOST(req('/api/quest-board/items', { method: 'POST', body: { ref: `note:${ID}`, position: 0 } }))).status).toBe(201);
    const res = await actPOST(req(`/api/quest-board/items/${ID}/act`, { method: 'POST', body: { action: 'finish', outcome: 'sent', finisher_id: ID } }), params(ID));
    expect(await res.json()).toMatchObject({ item_id: ID, item_state: 'dropped', board_cleared: false, board: { version: 3 } });
    expect(vi.mocked(actOnItem).mock.calls[0][3]).toEqual({ action: 'finish', outcome: 'sent', finisher_id: ID });
  });

  it('skips default to seven days', async () => {
    await skipsGET(req('/api/quest-board/skips'));
    expect(vi.mocked(listSkips).mock.calls[0][2]).toBe(7);
    await skipsGET(req('/api/quest-board/skips?days=3'));
    expect(vi.mocked(listSkips).mock.calls[1][2]).toBe(3);
  });
});
