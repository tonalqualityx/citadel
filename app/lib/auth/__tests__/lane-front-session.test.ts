import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';

// Front-session lane (project 1e374bad; Mike, 2026-11-24: "The bast session will need to be able to release triage cards"): born enforced, acts as
// Bast, reaches exactly fifteen routes (read one Triage card for its why and release_version, task b6ba58b0; read the Quest Board pool, task 792d7a14; write Mike's Quest Board, task 95cfe4ed; release a Triage card on Mike's words; sort a Triage card, its kind and project link, Mike, 2026-11-24: "The
// whole point of this chat is that we can triage and release things."; record his words on a card as a silent internal comment, Mike,
// 2026-11-24: "every time you attach a comment from me on a card I get a slack notification. Would love for that to stop."; read a card's
// questions and answer one with his words, Mike, 2026-11-24: "fix that issue in Citadel so we can answer questions from here") and is refused
// everywhere else.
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

function key(scopes: string[], user = BAST_USER) {
  return { id: 'key-1', key_prefix: 'citadel_0123abcd', scopes, expires_at: null, is_revoked: false, user };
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

const RELEASE = '/api/tasks/7f1c/triage/release';
const SORT = '/api/tasks/7f1c/triage';
const COMMENT = '/api/tasks/7f1c/comments';
const QUESTIONS = '/api/tasks/7f1c/questions';
const ANSWER = '/api/tasks/7f1c/questions/9a/answer';
const POOL = '/api/quest-board/pool';
const DOCS = '/api/docs';

const DENIED: [string, string][] = [
  // every other way to move a card or a task
  ['PATCH', '/api/tasks/7f1c'],
  ['PATCH', '/api/tasks/bulk'],
  ['POST', '/api/home/act'],
  ['POST', '/api/home/undo'],
  ['PUT', '/api/tasks/7f1c/triage/shape'],
  ['DELETE', '/api/tasks/7f1c/triage'],
  ['POST', '/api/tasks/7f1c/triage'],
  ['GET', RELEASE],
  ['PUT', RELEASE],
  ['PATCH', RELEASE],
  ['DELETE', RELEASE],
  // reading or writing anything else
  ['GET', '/api/auth/me'],
  ['GET', '/api/tasks'],
  ['POST', '/api/tasks'],
  ['GET', '/api/tasks/7f1c'],
  ['DELETE', '/api/tasks/7f1c'],
  ['GET', COMMENT],
  ['PATCH', COMMENT],
  ['DELETE', COMMENT],
  ['PATCH', '/api/comments/c1'],
  ['DELETE', '/api/comments/c1'],
  // questions: read and answer only; never ask, edit, withdraw or block
  ['POST', QUESTIONS],
  ['PATCH', '/api/tasks/7f1c/questions/9a'],
  ['GET', ANSWER],
  ['PATCH', ANSWER],
  ['POST', '/api/tasks/7f1c/questions/9a/blocks'],
  ['GET', '/api/questions'],
  ['POST', '/api/projects/p1/questions/9a/answer'],
  ['PATCH', '/api/tasks/7f1c/plan'],
  ['POST', '/api/tasks/7f1c/live'],
  ['POST', '/api/tasks/7f1c/staged'],
  ['POST', '/api/bast-chat/worker/ops'],
  ['GET', '/api/email-outbox'],
  ['GET', '/api/clients'],
  ['GET', '/api/projects'],
  ['GET', '/api/api-keys'],
  // Quest Board pool: read only (task 792d7a14); never add, retire or pick
  ['POST', POOL],
  ['PATCH', '/api/quest-board/pool/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11'],
  ['POST', '/api/quest-board/pool/pick'],
  // Quest Board board: never delete a card or the day, never put a card by another method
  ['DELETE', '/api/quest-board/items/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11'],
  ['DELETE', '/api/quest-board/today'],
  ['POST', '/api/quest-board/today'],
  ['PUT', '/api/quest-board/items/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11'],
  ['GET', '/api/quest-board/items/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11/act'],
  // API docs: read only (task 5f3f6eab); never write, and never a path below it
  ['POST', DOCS],
  ['PUT', DOCS],
  ['PATCH', DOCS],
  ['DELETE', DOCS],
  ['GET', '/api/docs/extra'],
  // Email asks (task 9f587bd6): list and close only; never a link, a new task, a delete or an ask's own read
  ['POST', '/api/email-asks'],
  ['DELETE', '/api/email-asks/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11'],
  ['GET', '/api/email-asks/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11'],
  ['POST', '/api/email-asks/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11/attach'],
  ['POST', '/api/email-asks/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11/create-task'],
  ['POST', '/api/home/act'],
  // the hub: never the report feed, handoffs, the switch, a deal or money write, or a group's delete (task 181b9b49)
  ['POST', '/api/hub/new'],
  ['PATCH', '/api/hub/handoffs/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11'],
  ['PUT', '/api/hub/home'],
  ['PUT', '/api/hub/money/drafts/qbo:1'],
  ['DELETE', '/api/hub/groups/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11'],
  ['DELETE', '/api/hub/today'],
];

describe('lane front-session', () => {
  it('is always enforced, acts as Bast, and a key for it must carry scope-mode:enforce and no other lane', () => {
    expect(LANES).toContain('front-session');
    expect(ALWAYS_ENFORCED_LANES).toContain('front-session');
    expect(LANE_IDENTITY['front-session']).toBe('bast');
    expect(keyScopesSchema.safeParse(['lane:front-session']).success).toBe(false);
    expect(keyScopesSchema.safeParse(['lane:front-session', 'scope-mode:enforce']).success).toBe(true);
    expect(keyScopesSchema.safeParse(['lane:front-session', 'lane:bast-chat', 'scope-mode:enforce']).success).toBe(false);
  });

  it('holds exactly forty-two routes: POST release, PATCH a card\'s sort, GET a card (its why and release_version), POST a comment, GET a card\'s questions, POST an answer, GET the Quest Board pool, the eight Quest Board board routes, the priority lines, the five priority run routes, the three hub reads, the two incident reads, the deal feed read, the nine hub change routes on Mike\'s word, the API docs read, the two email ask routes and the three order check routes', () => {
    expect(LANE_ROUTES['front-session'].map((r) => `${r.method} ${r.pattern}`)).toEqual([
      'POST /api/tasks/:id/triage/release',
      'PATCH /api/tasks/:id/triage',
      'GET /api/tasks/:id/triage',
      'POST /api/tasks/:id/comments',
      'GET /api/tasks/:id/questions',
      'POST /api/tasks/:id/questions/:qid/answer',
      'GET /api/quest-board/pool',
      // Quest Board board (task 95cfe4ed; spec 4.2): the check-in writes Mike's list and chat edits follow
      'GET /api/quest-board',
      'PUT /api/quest-board/today',
      'POST /api/quest-board/items',
      'POST /api/quest-board/reorder',
      'PATCH /api/quest-board/items/:id',
      'POST /api/quest-board/items/:id/act',
      'GET /api/quest-board/skips',
      'GET /api/quest-board/summary',
      'GET /api/priority/lines',
      // Priority runs (task 6f6fe575; spec 9.2 to 9.4): the morning build, its delivery write-back, today's run and the at-once compare
      'POST /api/priority/runs',
      'GET /api/priority/runs',
      'PATCH /api/priority/runs/:id',
      'GET /api/priority/today',
      'GET /api/priority/rank',
      // Dashboard version C, the hub (task 7dd16cd6; spec 5.0): the screen's reads only
      'GET /api/hub',
      'GET /api/hub/containers/:key',
      'GET /api/hub/list/:kind',
      // Incidents (task 8ba05a6f; spec 9.1): reads only
      'GET /api/incidents',
      'GET /api/incidents/:id',
      // Deals (task baedf855; spec 3.3): the feed read only
      'GET /api/hub/deals',
      // Money owed (task 2c5e8ea8; spec 9.3): the feed read only
      'GET /api/hub/money',
      // The hub changed on Mike's word in chat (task 181b9b49): Today, Not now, Wrong, undo and groups, each with his words
      'POST /api/hub/not-now',
      'POST /api/hub/wrong',
      'POST /api/hub/undo',
      'GET /api/hub/today',
      'POST /api/hub/today',
      'POST /api/hub/today/off',
      'GET /api/hub/groups',
      'POST /api/hub/groups',
      'PATCH /api/hub/groups/:id',
      // API docs, read only (task 5f3f6eab): the front session checks a route before a call it has not made
      'GET /api/docs',
      // Email asks (task 9f587bd6): find the ask behind a thread link, close it on Mike's word that it needs no reply
      'GET /api/email-asks',
      'PATCH /api/email-asks/:id',
      // Project order check (task 52884972): read the owed rows, record the check, settle a project's setup rows
      'GET /api/order-checks',
      'POST /api/order-checks/result',
      'POST /api/projects/:id/order-checks/setup',
    ]);
    expect(laneAllows('front-session', 'GET', POOL)).toBe(true);
    expect(laneAllows('front-session', 'POST', RELEASE)).toBe(true);
    expect(laneAllows('front-session', 'PATCH', SORT)).toBe(true);
    expect(laneAllows('front-session', 'GET', SORT)).toBe(true);
    expect(laneAllows('front-session', 'POST', COMMENT)).toBe(true);
    expect(laneAllows('front-session', 'GET', QUESTIONS)).toBe(true);
    expect(laneAllows('front-session', 'POST', ANSWER)).toBe(true);
  });

  it('refuses everything else', () => {
    for (const [m, p] of DENIED) expect(laneAllows('front-session', m, p), `${m} ${p}`).toBe(false);
  });

  it('no other lane reaches the release route', () => {
    for (const lane of LANES.filter((l) => l !== 'front-session')) expect(laneAllows(lane, 'POST', RELEASE), lane).toBe(false);
  });

  it('an enforced front-session key authenticates with its lane on the release route', async () => {
    findKey.mockResolvedValue(key(['lane:front-session', 'scope-mode:enforce']));
    request(`POST ${RELEASE}`);
    const auth = await requireAuth();
    expect(auth.lane).toBe('front-session');
    expect(auth.laneEnforced).toBe(true);
    expect(createViolation).not.toHaveBeenCalled();
  });

  it('an enforced front-session key authenticates with its lane on the comment route', async () => {
    findKey.mockResolvedValue(key(['lane:front-session', 'scope-mode:enforce']));
    request(`POST ${COMMENT}`);
    const auth = await requireAuth();
    expect(auth.lane).toBe('front-session');
    expect(auth.laneEnforced).toBe(true);
    expect(createViolation).not.toHaveBeenCalled();
  });

  it('an enforced front-session key authenticates with its lane on the answer route', async () => {
    findKey.mockResolvedValue(key(['lane:front-session', 'scope-mode:enforce']));
    request(`POST ${ANSWER}`);
    const auth = await requireAuth();
    expect(auth.lane).toBe('front-session');
    expect(auth.laneEnforced).toBe(true);
    expect(createViolation).not.toHaveBeenCalled();
  });

  it('an enforced front-session key authenticates with its lane on the Quest Board pool read', async () => {
    findKey.mockResolvedValue(key(['lane:front-session', 'scope-mode:enforce']));
    request(`GET ${POOL}`);
    const auth = await requireAuth();
    expect(auth.lane).toBe('front-session');
    expect(createViolation).not.toHaveBeenCalled();
  });

  it('an enforced front-session key reads the API docs (task 5f3f6eab), with or without a group', async () => {
    expect(laneAllows('front-session', 'GET', DOCS)).toBe(true);
    expect(laneAllows('front-session', 'GET', `${DOCS}?group=tasks`)).toBe(true);
    findKey.mockResolvedValue(key(['lane:front-session', 'scope-mode:enforce']));
    request(`GET ${DOCS}`);
    const auth = await requireAuth();
    expect(auth.lane).toBe('front-session');
    expect(auth.laneEnforced).toBe(true);
    expect(createViolation).not.toHaveBeenCalled();
  });

  it('an enforced front-session key finds an email ask and closes it (task 9f587bd6)', async () => {
    expect(laneAllows('front-session', 'GET', '/api/email-asks?thread=1a1c573216d9ca34')).toBe(true);
    expect(laneAllows('front-session', 'PATCH', '/api/email-asks/fc3b2e22-5cb2-4bb1-9e9e-c845f777b82c')).toBe(true);
    findKey.mockResolvedValue(key(['lane:front-session', 'scope-mode:enforce']));
    request('PATCH /api/email-asks/fc3b2e22-5cb2-4bb1-9e9e-c845f777b82c');
    const auth = await requireAuth();
    expect(auth.lane).toBe('front-session');
    expect(auth.laneEnforced).toBe(true);
    expect(createViolation).not.toHaveBeenCalled();
  });

  it('enforce: the key is refused (403, logged) on every other route', async () => {
    findKey.mockResolvedValue(key(['lane:front-session', 'scope-mode:enforce']));
    for (const [m, p] of DENIED) {
      createViolation.mockClear();
      resetKeyViolationThrottle();
      request(`${m} ${p}`);
      await expect(requireAuth(), `${m} ${p}`).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it('on the release route itself: no credentials is 401, and another lane\'s enforced key is refused 403 by the lane check', async () => {
    (headers as Mock).mockResolvedValue({ get: (n: string) => (n.toLowerCase() === 'x-citadel-route' ? `POST ${RELEASE}` : null) });
    await expect(requireAuth()).rejects.toMatchObject({ statusCode: 401 });
    for (const lane of ['bast-chat', 'triage-desk', 'bast', 'dox']) {
      findKey.mockResolvedValue(key([`lane:${lane}`, 'scope-mode:enforce']));
      request(`POST ${RELEASE}`);
      await expect(requireAuth(), lane).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it('a key planted without scope-mode:enforce is still refused outside the lane', async () => {
    findKey.mockResolvedValue(key(['lane:front-session']));
    request('PATCH /api/tasks/7f1c');
    await expect(requireAuth()).rejects.toMatchObject({ statusCode: 403 });
    request('POST /api/home/act');
    await expect(requireAuth()).rejects.toMatchObject({ statusCode: 403 });
  });
});
