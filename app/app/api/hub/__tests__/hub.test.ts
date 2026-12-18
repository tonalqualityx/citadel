/**
 * The hub's routes (dashboard version C, spec 5.0): who may call each one. Reads take Mike's session, the front session and
 * the bast lane; Mike's taps take his session only (a lane gets 403); the report feed takes the bast lane; the handoffs take
 * the bast and dox lanes; everyone else 404 not_found. Validation is 400 invalid and every answer is no-store. The services
 * are covered by the pure tests and the real-database test in lib/hub/__tests__.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthError } from '@/lib/api/errors';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/services/user-timezone', () => ({ resolveUserTimezone: vi.fn().mockResolvedValue('America/New_York') }));
vi.mock('@/lib/hub/load', () => ({ loadHub: vi.fn(), loadContainer: vi.fn(), loadList: vi.fn(), loadPins: vi.fn(), pinKeysShowingAs: vi.fn(), containerRealDates: vi.fn().mockResolvedValue({}), LIST_KEYS: ['deal', 'clientproject', 'client', 'own', 'emails', 'admin', 'money', 'incident', 'projects', 'new'] }));
vi.mock('@/lib/hub/not-now', () => ({ notNow: vi.fn() }));
vi.mock('@/lib/hub/wrong', () => ({ wrong: vi.fn(), undo: vi.fn() }));
vi.mock('@/lib/hub/new-items', () => ({ upsertReport: vi.fn() }));
vi.mock('@/lib/hub/handoffs', () => ({ listHandoffs: vi.fn(), closeHandoff: vi.fn() }));
vi.mock('@/lib/hub/home', () => ({ setHubHome: vi.fn() }));
vi.mock('@/lib/hub/chat', () => ({ pin: vi.fn(), unpin: vi.fn(), makeGroup: vi.fn(), changeGroup: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { tag: 'prisma', hubGroup: { findMany: vi.fn().mockResolvedValue([]) }, hubEvent: { findFirst: vi.fn().mockResolvedValue({ id: 'e1', created_at: new Date('2026-12-18T17:00:00Z') }) } } }));

import { requireAuth } from '@/lib/auth/middleware';
import { loadContainer, loadHub, loadList, loadPins, pinKeysShowingAs } from '@/lib/hub/load';
import { changeGroup, makeGroup, pin, unpin } from '@/lib/hub/chat';
import { notNow } from '@/lib/hub/not-now';
import { undo, wrong } from '@/lib/hub/wrong';
import { upsertReport } from '@/lib/hub/new-items';
import { closeHandoff, listHandoffs } from '@/lib/hub/handoffs';
import { setHubHome } from '@/lib/hub/home';
import { PUT as homePUT } from '../home/route';
import { GET as hubGET } from '../route';
import { GET as containerGET } from '../containers/[key]/route';
import { GET as listGET } from '../list/[kind]/route';
import { POST as notNowPOST } from '../not-now/route';
import { POST as wrongPOST } from '../wrong/route';
import { POST as undoPOST } from '../undo/route';
import { POST as newPOST } from '../new/route';
import { GET as handoffsGET } from '../handoffs/route';
import { PATCH as handoffPATCH } from '../handoffs/[id]/route';
import { GET as todayGET, POST as todayPOST } from '../today/route';
import { POST as offPOST } from '../today/off/route';
import { GET as groupsGET, POST as groupsPOST } from '../groups/route';
import { GET as stampGET } from '../stamp/route';
import { PATCH as groupPATCH } from '../groups/[id]/route';

const auth = vi.mocked(requireAuth);
const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const SABEEN = { userId: 'someone-else', role: 'admin', email: 's@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const BAST_UNLANED = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session' };
const DOX = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'dox' };
const CHAT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast-chat' };
const OTHER_KEY = { userId: 'someone', role: 'pm', email: 'o@x', via: 'api_key' as const };

const U = '3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
const req = (url: string, method = 'GET', body?: unknown) =>
  new NextRequest(new URL(url, 'http://localhost'), { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });

const READS = [
  { name: 'GET hub', run: () => hubGET() },
  { name: 'GET container', run: () => containerGET(req('/api/hub/containers/x'), { params: Promise.resolve({ key: encodeURIComponent(`c:project:${U}`) }) }) },
  { name: 'GET list', run: () => listGET(req('/api/hub/list/deal'), { params: Promise.resolve({ kind: 'deal' }) }) },
  { name: 'GET today', run: () => todayGET() },
  { name: 'GET groups', run: () => groupsGET() },
  { name: 'GET stamp', run: () => stampGET() },
];
const WORDS = "Ok, let's make sure this is on my board for today.";
const tapsWith = (extra: Record<string, unknown>) => [
  { name: 'not-now', run: () => notNowPOST(req('/api/hub/not-now', 'POST', { keys: [`task:${U}`], ...extra })) },
  { name: 'wrong', run: () => wrongPOST(req('/api/hub/wrong', 'POST', { keys: [`task:${U}`], reason: 'not_mine', ...extra })) },
  { name: 'undo', run: () => undoPOST(req('/api/hub/undo', 'POST', { event_ids: [U], ...extra })) },
  { name: 'today', run: () => todayPOST(req('/api/hub/today', 'POST', { key: `task:${U}`, place: 1, ...extra })) },
  { name: 'today off', run: () => offPOST(req('/api/hub/today/off', 'POST', { key: `task:${U}`, ...extra })) },
  { name: 'group make', run: () => groupsPOST(req('/api/hub/groups', 'POST', { title: 'ThermalNetics launch', refs: [`task:${U}`], ...extra })) },
  { name: 'group change', run: () => groupPATCH(req(`/api/hub/groups/${U}`, 'PATCH', { title: 'Renamed', ...extra }), { params: Promise.resolve({ id: U }) }) },
];
const TAPS = tapsWith({});
const CHAT_TAPS = tapsWith({ words: WORDS });
const FEED = { name: 'new', run: () => newPOST(req('/api/hub/new', 'POST', { kind: 'report', slug: 'for-mike-a', title: 'A report', url: 'https://reports.becomeindelible.com/for-mike-a/', sent_at: '2027-01-14T15:00:00Z' })) };
const HANDOFFS = [
  { name: 'GET handoffs', run: () => handoffsGET(req('/api/hub/handoffs?state=open')) },
  { name: 'PATCH handoff', run: () => handoffPATCH(req(`/api/hub/handoffs/${U}`, 'PATCH', { state: 'done', outcome: 'split' }), { params: Promise.resolve({ id: U }) }) },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadHub).mockResolvedValue({ containers: [] } as never);
  vi.mocked(loadContainer).mockResolvedValue({ items: [] } as never);
  vi.mocked(loadList).mockResolvedValue({ containers: [] } as never);
  vi.mocked(notNow).mockResolvedValue({ results: [], event_ids: [] });
  vi.mocked(wrong).mockResolvedValue({ results: [], event_ids: [] });
  vi.mocked(undo).mockResolvedValue({ restored: [] });
  vi.mocked(upsertReport).mockResolvedValue({ ref_key: 'report:for-mike-a' });
  vi.mocked(listHandoffs).mockResolvedValue([]);
  vi.mocked(closeHandoff).mockResolvedValue({} as never);
  vi.mocked(setHubHome).mockResolvedValue({ home_view: 'hub', home_switched_at: '2026-12-17T21:00:00.000Z', home_switched_source: 'x' });
  vi.mocked(loadPins).mockResolvedValue({ pins: [], read_at: 'x' });
  vi.mocked(pinKeysShowingAs).mockResolvedValue([]);
  vi.mocked(pin).mockResolvedValue({ key: `task:${U}`, place: 1, event_id: U });
  vi.mocked(unpin).mockResolvedValue({ removed: [], event_ids: [] });
  vi.mocked(makeGroup).mockResolvedValue({ id: U, key: `c:group:${U}`, title: 't', refs: [], closed: false, event_id: U });
  vi.mocked(changeGroup).mockResolvedValue({ id: U, key: `c:group:${U}`, title: 't', refs: [], closed: false, event_id: U });
});

async function status(c: { run: () => Promise<Response> }) {
  const res = await c.run();
  expect(res.headers.get('cache-control')).toBe('no-store');
  return res.status;
}

describe('who may call', () => {
  it('reads: Mike, the front session and the bast lane; everyone else 404', async () => {
    for (const who of [OWNER, FRONT, BAST, BAST_UNLANED]) {
      auth.mockResolvedValue(who);
      for (const c of READS) expect(await status(c), `${c.name} ${JSON.stringify(who)}`).toBe(200);
    }
    for (const who of [SABEEN, CHAT, OTHER_KEY, DOX]) {
      auth.mockResolvedValue(who);
      for (const c of READS) expect(await status(c), `${c.name} ${JSON.stringify(who)}`).toBe(404);
    }
    expect(vi.mocked(loadHub).mock.calls.every((c) => c[1] === MIKE_USER_ID)).toBe(true);
  });

  it('Mike\'s taps: his session, or the front session with his words; the bast lane gets 403; anyone else 404', async () => {
    auth.mockResolvedValue(OWNER);
    for (const c of TAPS) expect([200, 201], c.name).toContain(await status(c));
    expect(vi.mocked(notNow).mock.calls[0][1]).toEqual({ ownerId: MIKE_USER_ID, actor: 'mike', lane: null, words: null });
    // Task 181b9b49: the front session acts on Mike's word, and must send his words.
    auth.mockResolvedValue(FRONT);
    for (const c of TAPS) {
      const res = await c.run();
      expect(res.status, c.name).toBe(400);
      expect((await res.json()).code, c.name).toBe('words_required');
    }
    for (const c of CHAT_TAPS) expect([200, 201], c.name).toContain(await status(c));
    const front = { ownerId: MIKE_USER_ID, actor: 'bast', lane: 'front-session', words: WORDS };
    expect(vi.mocked(notNow).mock.calls.at(-1)![1]).toEqual(front);
    expect(vi.mocked(wrong).mock.calls.at(-1)![1]).toEqual(front);
    expect(vi.mocked(undo).mock.calls.at(-1)![1]).toEqual(front);
    expect(vi.mocked(pin).mock.calls.at(-1)![1]).toEqual(front);
    expect(vi.mocked(pin).mock.calls.at(-1)![2]).toEqual({ key: `task:${U}`, place: 1, words: WORDS });
    expect(vi.mocked(unpin).mock.calls.at(-1)![1]).toEqual(front);
    expect(vi.mocked(makeGroup).mock.calls.at(-1)![1]).toEqual(front);
    expect(vi.mocked(changeGroup).mock.calls.at(-1)![1]).toEqual(front);
    for (const who of [BAST, BAST_UNLANED]) {
      auth.mockResolvedValue(who);
      for (const c of CHAT_TAPS) {
        const res = await c.run();
        expect(res.status, `${c.name} ${JSON.stringify(who)}`).toBe(403);
        expect((await res.json()).code).toBe('owner_only');
      }
    }
    for (const who of [SABEEN, CHAT, OTHER_KEY]) {
      auth.mockResolvedValue(who);
      for (const c of CHAT_TAPS) expect(await status(c)).toBe(404);
    }
  });

  it('the report feed: the bast lane only', async () => {
    for (const who of [BAST, BAST_UNLANED]) {
      auth.mockResolvedValue(who);
      expect(await status(FEED)).toBe(200);
    }
    for (const [who, code] of [[OWNER, 403], [FRONT, 403], [SABEEN, 404], [CHAT, 404]] as const) {
      auth.mockResolvedValue(who);
      expect(await status(FEED), JSON.stringify(who)).toBe(code);
    }
  });

  // The switch (spec 8.3; task cc3d78d9).
  it('the switch: the bast lane only, always on Mike\'s row, with his words', async () => {
    const SWITCH = { run: () => homePUT(req('/api/hub/home', 'PUT', { on: true, source: 'Mike, front session 2026-12-17' })) };
    for (const who of [BAST, BAST_UNLANED]) {
      auth.mockResolvedValue(who);
      expect(await status(SWITCH)).toBe(200);
    }
    expect(vi.mocked(setHubHome).mock.calls.every((c) => c[1] === MIKE_USER_ID)).toBe(true);
    expect(vi.mocked(setHubHome).mock.calls[0][2]).toEqual({ on: true, source: 'Mike, front session 2026-12-17' });
    for (const [who, code] of [[OWNER, 403], [FRONT, 403], [SABEEN, 404], [CHAT, 404], [DOX, 404]] as const) {
      auth.mockResolvedValue(who);
      expect(await status(SWITCH), JSON.stringify(who)).toBe(code);
    }
    auth.mockResolvedValue(BAST);
    for (const body of [{ on: true }, { on: 'yes', source: 'x' }, { on: true, source: '' }, { on: true, source: 'x', user_id: 'u' }]) {
      expect(await status({ run: () => homePUT(req('/api/hub/home', 'PUT', body)) }), JSON.stringify(body)).toBe(400);
    }
  });

  it('handoffs: the bast lane and the dox lane only', async () => {
    for (const who of [BAST, DOX]) {
      auth.mockResolvedValue(who);
      for (const c of HANDOFFS) expect(await status(c), `${c.name} ${who.lane}`).toBe(200);
    }
    expect(vi.mocked(closeHandoff).mock.calls[1][3]).toEqual({ actor: 'dox', lane: 'dox' });
    for (const who of [OWNER, FRONT, SABEEN, CHAT]) {
      auth.mockResolvedValue(who);
      for (const c of HANDOFFS) expect(await status(c)).toBe(404);
    }
  });

  it('no credentials is 401', async () => {
    auth.mockRejectedValue(new AuthError('Authentication required', 401));
    for (const c of [...READS, ...TAPS, FEED, ...HANDOFFS]) expect((await c.run()).status, c.name).toBe(401);
  });
});

describe('validation', () => {
  beforeEach(() => auth.mockResolvedValue(OWNER));

  it('a key outside the grammar, no keys, too many keys or an unknown reason is 400 invalid', async () => {
    for (const body of [{ keys: ['task:nope'] }, { keys: [] }, { keys: Array.from({ length: 51 }, () => `task:${U}`) }, { keys: [`task:${U}`], reasons: ['bored'] }, { keys: [`task:${U}`], extra: 1 }]) {
      const res = await notNowPOST(req('/api/hub/not-now', 'POST', body));
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect((await res.json()).code).toBe('invalid');
    }
    expect((await wrongPOST(req('/api/hub/wrong', 'POST', { keys: [`task:${U}`] }))).status).toBe(400);
    expect(notNow).not.toHaveBeenCalled();
  });

  it('a card key that does not parse, and an unknown list, are 400', async () => {
    expect((await containerGET(req('/x'), { params: Promise.resolve({ key: encodeURIComponent('c:nope') }) })).status).toBe(400);
    expect((await listGET(req('/x'), { params: Promise.resolve({ kind: 'everything' }) })).status).toBe(400);
  });

  it('chat changes: a group takes item refs only, a place in range, and a change that names something (task 181b9b49)', async () => {
    const bad = [
      () => groupsPOST(req('/api/hub/groups', 'POST', { title: 'G', refs: [`c:project:${U}`] })),
      () => groupsPOST(req('/api/hub/groups', 'POST', { title: '', refs: [`task:${U}`] })),
      () => groupsPOST(req('/api/hub/groups', 'POST', { title: 'G', refs: [] })),
      () => groupPATCH(req(`/api/hub/groups/${U}`, 'PATCH', {}), { params: Promise.resolve({ id: U }) }),
      () => groupPATCH(req('/api/hub/groups/x', 'PATCH', { title: 'A' }), { params: Promise.resolve({ id: 'x' }) }),
      () => todayPOST(req('/api/hub/today', 'POST', { key: `task:${U}`, place: 0 })),
      () => todayPOST(req('/api/hub/today', 'POST', { key: 'c:nope' })),
      () => offPOST(req('/api/hub/today/off', 'POST', {})),
    ];
    for (const run of bad) expect((await run()).status).toBe(400);
    expect(makeGroup).not.toHaveBeenCalled();
    expect(changeGroup).not.toHaveBeenCalled();
    expect(pin).not.toHaveBeenCalled();
    expect(unpin).not.toHaveBeenCalled();
  });

  it('taking a card off Today finds the pins that show as that card', async () => {
    vi.mocked(pinKeysShowingAs).mockResolvedValue([`task:${U}`]);
    const res = await offPOST(req('/api/hub/today/off', 'POST', { key: `c:project:${U}` }));
    expect(res.status).toBe(200);
    expect(vi.mocked(unpin).mock.calls[0][2]).toBe(`c:project:${U}`);
    expect(vi.mocked(unpin).mock.calls[0][3]).toEqual([`task:${U}`]);
  });

  it('the report feed takes only report page links', async () => {
    auth.mockResolvedValue(BAST);
    const res = await newPOST(req('/api/hub/new', 'POST', { kind: 'report', slug: 'a', title: 'A', url: 'https://example.test/a', sent_at: '2027-01-14T15:00:00Z' }));
    expect(res.status).toBe(400);
    expect(upsertReport).not.toHaveBeenCalled();
  });
});
