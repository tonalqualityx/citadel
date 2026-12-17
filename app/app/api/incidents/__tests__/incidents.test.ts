/**
 * The incident routes (dashboard version C step 3, task 8ba05a6f; spec 5.0 and 9.1.2): who may call each one. Reads take Mike's
 * session, the front session and the bast lane; the timeline feed takes the bast lane only; close and thread join take Mike's
 * session or the bast lane (the front session gets 403); everyone else 404 not_found. Validation is 400 invalid (an address in a
 * line included) and every answer is no-store. The services are covered by lib/hub/__tests__/incidents*.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { incident: { findUnique: vi.fn() } } }));
vi.mock('@/lib/hub/incidents', async (orig) => ({
  ...(await orig<object>()),
  listFeed: vi.fn(),
  getIncident: vi.fn(),
  closeIncident: vi.fn(),
  addEvents: vi.fn(),
  updateSummary: vi.fn(),
  joinThread: vi.fn(),
}));

import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { addEvents, closeIncident, getIncident, joinThread, listFeed, updateSummary } from '@/lib/hub/incidents';
import { GET as listGET } from '../route';
import { GET as oneGET, PATCH as onePATCH } from '../[id]/route';
import { POST as eventsPOST } from '../[id]/events/route';
import { POST as threadsPOST } from '../[id]/threads/route';

const auth = vi.mocked(requireAuth);
const OWNER = { userId: MIKE_USER_ID, role: 'admin', email: 'm@x', via: 'session' as const };
const SABEEN = { userId: 'someone-else', role: 'admin', email: 's@x', via: 'session' as const };
const BAST = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast' };
const FRONT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'front-session' };
const CHAT = { userId: BAST_USER_ID, role: 'pm', email: 'b@x', via: 'api_key' as const, lane: 'bast-chat' };

const U = '3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
const P = { params: Promise.resolve({ id: U }) };
const req = (url: string, method = 'GET', body?: unknown) =>
  new NextRequest(new URL(url, 'http://localhost'), { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
const line = { kind: 'email_in', at: '2027-01-14T15:00:00Z', text: 'Jill says the shop will not load', by: 'Jill', ref: '<m1@mail>' };

const run = {
  list: () => listGET(req('/api/incidents?scope=feed')),
  one: () => oneGET(req(`/api/incidents/${U}`), P),
  close: () => onePATCH(req(`/api/incidents/${U}`, 'PATCH', { state: 'closed', close_reason: 'fixed' }), { params: Promise.resolve({ id: U }) }),
  events: (body: unknown = { events: [line] }) => eventsPOST(req(`/api/incidents/${U}/events`, 'POST', body), { params: Promise.resolve({ id: U }) }),
  thread: (key = 'thread:acct@example.test:t1') => threadsPOST(req(`/api/incidents/${U}/threads`, 'POST', { thread_key: key }), { params: Promise.resolve({ id: U }) }),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listFeed).mockResolvedValue({ incidents: [] });
  vi.mocked(getIncident).mockResolvedValue({ incident: { id: U }, events: [], tasks: [] } as never);
  vi.mocked(closeIncident).mockResolvedValue({ closed: true, tasks_closed: [], tasks_left: [] });
  vi.mocked(addEvents).mockResolvedValue(1);
  vi.mocked(joinThread).mockResolvedValue(['thread:acct@example.test:t1']);
  vi.mocked(prisma.incident.findUnique).mockResolvedValue({ id: U } as never);
});

describe('who may call', () => {
  const cases: [string, () => Promise<Response>, Record<string, number>][] = [
    ['GET list', run.list, { owner: 200, front: 200, bast: 200, sabeen: 404, chat: 404 }],
    ['GET one', run.one, { owner: 200, front: 200, bast: 200, sabeen: 404, chat: 404 }],
    ['PATCH close', run.close, { owner: 200, front: 403, bast: 200, sabeen: 404, chat: 404 }],
    ['POST events', () => run.events(), { owner: 403, front: 403, bast: 200, sabeen: 404, chat: 404 }],
    ['POST threads', () => run.thread(), { owner: 200, front: 403, bast: 200, sabeen: 404, chat: 404 }],
  ];
  const who = { owner: OWNER, front: FRONT, bast: BAST, sabeen: SABEEN, chat: CHAT };
  for (const [name, call, want] of cases) {
    for (const [k, code] of Object.entries(want)) {
      it(`${name}: ${k} gets ${code}`, async () => {
        auth.mockResolvedValue(who[k as keyof typeof who] as never);
        const res = await call();
        expect(res.status).toBe(code);
        expect(res.headers.get('cache-control')).toBe('no-store');
      });
    }
  }
});

describe('what each route does', () => {
  beforeEach(() => auth.mockResolvedValue(BAST as never));

  it('the list needs scope=feed', async () => {
    expect((await listGET(req('/api/incidents'))).status).toBe(400);
  });

  it('a close records who closed it and passes the caller and the claim token on', async () => {
    auth.mockResolvedValue(OWNER as never);
    await run.close();
    expect(closeIncident).toHaveBeenCalledWith(expect.anything(), U, expect.objectContaining({ reason: 'fixed', by: 'mike', actor: OWNER }));
  });

  it('a close takes only state closed and a known reason', async () => {
    const bad = await onePATCH(req(`/api/incidents/${U}`, 'PATCH', { state: 'open', close_reason: 'fixed' }), { params: Promise.resolve({ id: U }) });
    expect(bad.status).toBe(400);
    const why = await onePATCH(req(`/api/incidents/${U}`, 'PATCH', { state: 'closed', close_reason: 'bored' }), { params: Promise.resolve({ id: U }) });
    expect(why.status).toBe(400);
  });

  it('lines are added idempotently and the one line updates in place', async () => {
    const res = await run.events({ events: [line], summary: 'Still a 503 from the origin', checked_at: '2027-01-14T15:05:00Z', up: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: 1 });
    expect(addEvents).toHaveBeenCalledWith(expect.anything(), U, [expect.objectContaining({ kind: 'email_in', ref: '<m1@mail>', by: 'Jill' })]);
    expect(updateSummary).toHaveBeenCalledWith(expect.anything(), U, expect.objectContaining({ summary: 'Still a 503 from the origin', up: false }));
  });

  it('an address in a line, a system kind, or a bad thread key is 400 and writes nothing', async () => {
    expect((await run.events({ events: [{ ...line, text: 'From jill@example.test: down' }] })).status).toBe(400);
    expect((await run.events({ events: [{ ...line, kind: 'closed' }] })).status).toBe(400);
    expect((await run.events({ events: [{ ...line, thread_key: 'acct:t1' }] })).status).toBe(400);
    expect(addEvents).not.toHaveBeenCalled();
  });

  it('an unknown incident is 404', async () => {
    vi.mocked(prisma.incident.findUnique).mockResolvedValue(null as never);
    expect((await run.events()).status).toBe(404);
    expect((await oneGET(req('/api/incidents/not-a-uuid'), { params: Promise.resolve({ id: 'not-a-uuid' }) })).status).toBe(404);
  });
});
