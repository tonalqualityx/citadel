/**
 * The order check routes with a mocked Prisma (project order check, spec 6.1 to 6.4 and 10.5; task 52884972): lanes, validation, the Dox
 * binding, the 409s, bad edges, the cycle refusal, the setup condition, and removing an edge to a deleted card. The trigger itself is tested
 * on a real database in trigger.integration.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => {
  const state = {
    tasks: [] as Array<Record<string, unknown> & { id: string }>,
    projects: [] as Array<Record<string, unknown> & { id: string }>,
    checks: [] as Array<Record<string, unknown> & { id: string }>,
    edges: [] as Array<{ A: string; B: string }>, // A waits on B
    briefs: [] as Array<{ id: string; project_id: string }>,
    passes: [] as Array<Record<string, unknown>>,
    users: [{ id: 'user-bast', name: 'Bast' }],
  };
  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'NOT') return !matches(row, v as Record<string, unknown>);
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        const o = v as Record<string, unknown>;
        if ('in' in o) return (o.in as unknown[]).includes(row[k]);
        if ('lt' in o) return (row[k] as Date) < (o.lt as Date);
        if ('hasSome' in o) return ((row[k] as string[]) ?? []).some((t) => (o.hasSome as string[]).includes(t));
        if ('not' in o) return row[k] !== o.not;
        return true;
      }
      return row[k] === v;
    });
  let seq = 0;
  const client = {
    orderCheck: {
      findMany: async ({ where }: { where?: Record<string, unknown> } = {}) => state.checks.filter((r) => matches(r, where)).map((r) => ({ ...r })),
      findFirst: async ({ where }: { where?: Record<string, unknown> }) => state.checks.find((r) => matches(r, where)) ?? null,
      count: async ({ where }: { where?: Record<string, unknown> }) => state.checks.filter((r) => matches(r, where)).length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, state: 'owed', owed_at: new Date(), edges_added: [], edges_removed: [], dependents: [], blockers: [], ...data } as Row;
        state.checks.push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = state.checks.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
    task: {
      findMany: async ({ where }: { where?: Record<string, unknown> } = {}) => state.tasks.filter((r) => matches(r, where)).map((r) => ({ ...r })),
      findFirst: async ({ where }: { where?: Record<string, unknown> }) => state.tasks.find((r) => matches(r, where)) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) => {
        const t = state.tasks.find((r) => r.id === where.id);
        if (!t) return null;
        const blockers = state.edges.filter((e) => e.A === t.id).map((e) => state.tasks.find((x) => x.id === e.B)!);
        return { ...t, blocked_by: blockers.filter((b) => !b.is_deleted), blocked_by_questions: [] };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const t = state.tasks.find((r) => r.id === where.id)!;
        const bb = data.blocked_by as { connect?: { id: string }; disconnect?: { id: string } } | undefined;
        if (bb?.connect) state.edges.push({ A: t.id, B: bb.connect.id });
        if (bb?.disconnect) state.edges = state.edges.filter((e) => !(e.A === t.id && e.B === bb.disconnect!.id));
        if (data.status) t.status = data.status;
        return t;
      },
    },
    project: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => state.projects.find((r) => matches(r, where)) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) => state.projects.find((r) => r.id === where.id) ?? null,
    },
    user: { findMany: async ({ where }: { where: Record<string, unknown> }) => state.users.filter((u) => matches(u, where)) },
    engagementBrief: { findUnique: async ({ where }: { where: { project_id: string } }) => state.briefs.find((b) => b.project_id === where.project_id) ?? null },
    engagementPass: { findMany: async ({ where }: { where: Record<string, unknown> }) => state.passes.filter((p) => p.brief_id === where.brief_id && (!where.mode || p.mode === where.mode)) },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('FOR UPDATE')) return [];
      if (sql.includes('order_check_holds')) return [{ dependents: state.edges.filter((e) => e.B === values[0]).map((e) => e.A), blockers: [] }];
      if (sql.includes('"_TaskDependencies"')) {
        const a = values[0] as string[];
        const b = values[1] as string[] | undefined;
        let rows = state.edges;
        if (sql.includes('"A" = ANY(?::uuid[]) OR')) rows = rows.filter((e) => a.includes(e.A) || b!.includes(e.B));
        else if (sql.includes('"A" = ANY(?::uuid[]) AND')) rows = rows.filter((e) => a.includes(e.A) && b!.includes(e.B));
        else rows = rows.filter((e) => a.includes(e.A));
        return rows.map((e) => ({ blocked: e.A, blocker: e.B }));
      }
      throw new Error(`unexpected raw query: ${sql}`);
    },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(client),
  };
  return { state, client };
});

vi.mock('@/lib/db/prisma', () => ({ prisma: db.client }));
const auth = vi.hoisted(() => ({ current: { userId: 'user-bast', role: 'pm', email: 'bast@example.test', lane: null as string | null } }));
vi.mock('@/lib/auth/middleware', async (orig) => {
  const real = await orig<typeof import('@/lib/auth/middleware')>();
  return { ...real, requireAuth: vi.fn(async () => auth.current) };
});
vi.mock('@/lib/auth/actor-lane', () => ({ actorLaneField: vi.fn(async () => (auth.current.lane ? { actor_lane: auth.current.lane } : {})) }));
const logUpdate = vi.fn();
vi.mock('@/lib/services/activity', () => ({ logUpdate: (...a: unknown[]) => logUpdate(...a) }));
const notifyReleased = vi.fn();
vi.mock('@/lib/services/notifications', () => ({ notifyReleasedAssignees: (...a: unknown[]) => notifyReleased(...a) }));
vi.mock('@/lib/tasks/review-coverage-db', () => ({ dropStampsCoveredBy: vi.fn() }));

import { GET as listRoute, POST as createRoute } from '@/app/api/order-checks/route';
import { POST as resultRoute } from '@/app/api/order-checks/result/route';
import { POST as setupRoute } from '@/app/api/projects/[id]/order-checks/setup/route';
import { laneAllows } from '@/lib/auth/lane-scopes';

const P = '11111111-1111-4111-8111-111111111111';
const Q = '22222222-2222-4222-8222-222222222222';
const id = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const REASON = 'The new card comes before the write-up, because the write-up describes it.';

function task(n: number, extra: Record<string, unknown> = {}) {
  const t = { id: id(n), title: `Task ${n}`, status: 'not_started', project_id: P, is_deleted: false, tags: [], site_id: null, assignee_id: null, plan_item_ids: [], needs_review: false, approved: false, ...extra };
  db.state.tasks.push(t);
  return t;
}
function owed(taskN: number, extra: Record<string, unknown> = {}) {
  const row = { id: `cccccccc-cccc-4ccc-8ccc-${String(db.state.checks.length + 1).padStart(12, '0')}`, task_id: id(taskN), project_id: P, change: 'joined', how: 'created', state: 'owed', owed_at: new Date('2026-12-15T10:00:00Z'), dependents: [], blockers: [], outcome: null, reason: null, edges_added: [], edges_removed: [], after: null, batch_id: null, checked_at: null, checked_by_id: null, checked_lane: null, ...extra };
  db.state.checks.push(row);
  return row;
}
const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
const result = (body: unknown, headers?: Record<string, string>) => resultRoute(json('/api/order-checks/result', body, headers));
const setup = (projectId: string, body: unknown, headers?: Record<string, string>) =>
  setupRoute(json(`/api/projects/${projectId}/order-checks/setup`, body, headers), { params: Promise.resolve({ id: projectId }) });

beforeEach(() => {
  vi.clearAllMocks();
  db.state.tasks = [];
  db.state.checks = [];
  db.state.edges = [];
  db.state.briefs = [];
  db.state.passes = [];
  db.state.projects = [
    { id: P, status: 'in_progress', is_deleted: false, type: 'project', client_id: 'c', name: 'P' },
    { id: Q, status: 'in_progress', is_deleted: false, type: 'project', client_id: 'c', name: 'Q' },
  ];
  auth.current = { userId: 'user-bast', role: 'pm', email: 'bast@example.test', lane: null };
});

describe('lanes', () => {
  it('bast and dox reach all four routes; front-session reads, records and settles setup; bast-chat reads and records', () => {
    for (const lane of ['bast', 'dox']) {
      expect(laneAllows(lane, 'GET', '/api/order-checks')).toBe(true);
      expect(laneAllows(lane, 'POST', '/api/order-checks')).toBe(true);
      expect(laneAllows(lane, 'POST', '/api/order-checks/result')).toBe(true);
      expect(laneAllows(lane, 'POST', `/api/projects/${P}/order-checks/setup`)).toBe(true);
    }
    expect(laneAllows('front-session', 'GET', '/api/order-checks')).toBe(true);
    expect(laneAllows('front-session', 'POST', '/api/order-checks/result')).toBe(true);
    expect(laneAllows('front-session', 'POST', `/api/projects/${P}/order-checks/setup`)).toBe(true);
    expect(laneAllows('front-session', 'POST', '/api/order-checks')).toBe(false);
    expect(laneAllows('bast-chat', 'GET', '/api/order-checks')).toBe(true);
    expect(laneAllows('bast-chat', 'POST', '/api/order-checks/result')).toBe(true);
    expect(laneAllows('bast-chat', 'POST', '/api/order-checks')).toBe(false);
    expect(laneAllows('bast-chat', 'POST', `/api/projects/${P}/order-checks/setup`)).toBe(false);
    for (const lane of ['courier', 'triage-desk', 'content-feed', 'porter']) {
      expect(laneAllows(lane, 'POST', '/api/order-checks/result')).toBe(false);
    }
  });

  it('a tech session is refused', async () => {
    auth.current = { ...auth.current, role: 'tech' };
    const res = await listRoute(new NextRequest('http://localhost/api/order-checks'));
    expect(res.status).toBe(403);
  });
});

describe('GET /api/order-checks', () => {
  it('lists rows with their card, even a deleted card', async () => {
    task(1, { is_deleted: true, status: 'abandoned' });
    owed(1, { change: 'left', how: 'deleted' });
    const res = await listRoute(new NextRequest(`http://localhost/api/order-checks?state=owed&project_id=${P}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(1);
    expect(body.checks[0].task).toMatchObject({ id: id(1), is_deleted: true });
    expect(body).toMatchObject({ page: 1, limit: 50 });
  });

  it('refuses a bad filter and a limit over 200', async () => {
    expect((await listRoute(new NextRequest('http://localhost/api/order-checks?state=maybe'))).status).toBe(400);
    expect((await listRoute(new NextRequest('http://localhost/api/order-checks?limit=500'))).status).toBe(400);
  });
});

describe('POST /api/order-checks', () => {
  it('adds an owed row, with what a left card holds now, and refuses a second owed row with 409 order_check_owed', async () => {
    task(1, { is_deleted: true });
    task(2);
    db.state.edges.push({ A: id(2), B: id(1) });
    const body = { task_id: id(1), project_id: P, change: 'left', how: 'deleted', reason: 'Citadel did not record this change; added by the gap check.' };
    const res = await createRoute(json('/api/order-checks', body));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ state: 'owed', change: 'left', dependents: [id(2)] });
    const again = await createRoute(json('/api/order-checks', body));
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe('order_check_owed');
  });

  it('refuses a missing card, a bad change and a short reason', async () => {
    expect((await createRoute(json('/api/order-checks', { task_id: id(9), project_id: P, change: 'joined', how: 'created', reason: REASON }))).status).toBe(404);
    task(1);
    expect((await createRoute(json('/api/order-checks', { task_id: id(1), project_id: P, change: 'moved', how: 'created', reason: REASON }))).status).toBe(400);
    expect((await createRoute(json('/api/order-checks', { task_id: id(1), project_id: P, change: 'joined', how: 'created', reason: 'short' }))).status).toBe(400);
  });
});

describe('POST /api/order-checks/result', () => {
  it('records the check: applies the edges, blocks the waiting task, settles every row with one batch id', async () => {
    task(1); // the new card
    task(2, { title: 'Draft the write-up' });
    const a = owed(1);
    const res = await result({ check_ids: [a.id], edges_add: [{ blocker_id: id(1), blocked_id: id(2), why: 'J1' }], reason: REASON });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.checks[0]).toMatchObject({ state: 'checked', outcome: 'changed', reason: REASON, checked_by_id: 'user-bast', batch_id: body.batch_id });
    expect(body.checks[0].edges_added).toEqual([{ blocker_id: id(1), blocked_id: id(2), why: 'J1' }]);
    expect(body.checks[0].after).toEqual({ [id(1)]: [], [id(2)]: [id(1)] });
    expect(db.state.tasks.find((t) => t.id === id(2))!.status).toBe('blocked');
    expect(logUpdate).toHaveBeenCalledWith('user-bast', 'task', id(1), 'Task 1', expect.objectContaining({ order_check: expect.anything() }));
  });

  it('no edges is no_change; the lane is recorded', async () => {
    auth.current = { ...auth.current, lane: 'front-session' };
    task(1);
    const a = owed(1);
    const body = await (await result({ check_ids: [a.id], reason: REASON })).json();
    expect(body.checks[0]).toMatchObject({ outcome: 'no_change', checked_lane: 'front-session' });
  });

  it('409 order_check_settled names the rows already settled', async () => {
    task(1);
    const a = owed(1, { state: 'checked' });
    const res = await result({ check_ids: [a.id], reason: REASON });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'order_check_settled', check_ids: [a.id] });
  });

  it('400 order_check_mixed_projects', async () => {
    task(1);
    task(2, { project_id: Q });
    const a = owed(1);
    const b = owed(2, { project_id: Q });
    const res = await result({ check_ids: [a.id, b.id], reason: REASON });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('order_check_mixed_projects');
  });

  it('400 order_check_bad_edge: off the project, deleted, touching no card in the check, repeated, already there, not there', async () => {
    task(1);
    task(2);
    task(3);
    task(4, { project_id: Q });
    task(5, { is_deleted: true });
    db.state.edges.push({ A: id(3), B: id(2) });
    const a = owed(1);
    const bad = async (body: Record<string, unknown>) => {
      const res = await result({ check_ids: [a.id], reason: REASON, ...body });
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('order_check_bad_edge');
    };
    await bad({ edges_add: [{ blocker_id: id(1), blocked_id: id(4) }] });
    await bad({ edges_add: [{ blocker_id: id(5), blocked_id: id(1) }] });
    await bad({ edges_add: [{ blocker_id: id(2), blocked_id: id(3) }] });
    await bad({ edges_add: [{ blocker_id: id(1), blocked_id: id(2) }], edges_remove: [{ blocker_id: id(1), blocked_id: id(2) }] });
    db.state.edges.push({ A: id(2), B: id(1) });
    await bad({ edges_add: [{ blocker_id: id(1), blocked_id: id(2) }] });
    await bad({ edges_remove: [{ blocker_id: id(1), blocked_id: id(3) }] });
    expect(db.state.checks[0].state).toBe('owed');
  });

  it('400 order_check_cycle when an edge closes a loop', async () => {
    task(1);
    task(2);
    db.state.edges.push({ A: id(1), B: id(2) }); // 1 waits on 2
    const a = owed(1);
    const res = await result({ check_ids: [a.id], edges_add: [{ blocker_id: id(1), blocked_id: id(2) }], reason: REASON });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('order_check_cycle');
  });

  it('a left card: removes the edge to the deleted card, keeps the order through its blocker, and releases nothing still held', async () => {
    task(1, { is_deleted: true, status: 'not_started' }); // the deleted card X
    task(2, { status: 'in_progress' }); // X's blocker B
    task(3, { status: 'blocked' }); // D waited on X
    db.state.edges.push({ A: id(1), B: id(2) }, { A: id(3), B: id(1) });
    const left = owed(1, { change: 'left', how: 'deleted', dependents: [id(3)], blockers: [id(2)] });
    const res = await result({
      check_ids: [left.id],
      edges_add: [{ blocker_id: id(2), blocked_id: id(3), why: 'L1' }],
      edges_remove: [{ blocker_id: id(1), blocked_id: id(3), why: 'L1' }],
      reason: 'The write-up now waits on the plugin test directly, since the card between them was deleted.',
    });
    expect(res.status).toBe(200);
    expect(db.state.edges).toEqual(expect.arrayContaining([{ A: id(3), B: id(2) }]));
    expect(db.state.edges).not.toEqual(expect.arrayContaining([{ A: id(3), B: id(1) }]));
    expect(db.state.tasks.find((t) => t.id === id(3))!.status).toBe('blocked');
  });

  it('removing the last unfinished blocker releases the waiting task and sends its held notice after commit', async () => {
    task(1, { is_deleted: true });
    task(3, { status: 'blocked' });
    db.state.edges.push({ A: id(3), B: id(1) });
    const left = owed(1, { change: 'left', how: 'deleted', dependents: [id(3)] });
    const res = await result({ check_ids: [left.id], edges_remove: [{ blocker_id: id(1), blocked_id: id(3) }], reason: REASON });
    expect(res.status).toBe(200);
    expect(db.state.tasks.find((t) => t.id === id(3))!.status).toBe('not_started');
    expect(notifyReleased).toHaveBeenCalledWith([id(3)]);
  });

  it('removing an edge keeps a task blocked while another blocker is done but awaits its required approval; no notice goes out', async () => {
    task(1, { is_deleted: true });
    task(2, { status: 'done', needs_review: true, approved: false });
    task(3, { status: 'blocked' });
    db.state.edges.push({ A: id(3), B: id(1) }, { A: id(3), B: id(2) });
    const left = owed(1, { change: 'left', how: 'deleted', dependents: [id(3)] });
    const res = await result({ check_ids: [left.id], edges_remove: [{ blocker_id: id(1), blocked_id: id(3) }], reason: REASON });
    expect(res.status).toBe(200);
    expect(db.state.tasks.find((t) => t.id === id(3))!.status).toBe('blocked');
    expect(notifyReleased).not.toHaveBeenCalled();
  });

  it('moving a waiting task onto a done blocker that still awaits approval blocks it', async () => {
    task(1, { is_deleted: true });
    task(2, { status: 'done', needs_review: true, approved: false });
    task(3, { status: 'not_started' });
    db.state.edges.push({ A: id(3), B: id(1) });
    const left = owed(1, { change: 'left', how: 'deleted', dependents: [id(3)], blockers: [id(2)] });
    const res = await result({
      check_ids: [left.id],
      edges_add: [{ blocker_id: id(2), blocked_id: id(3) }],
      edges_remove: [{ blocker_id: id(1), blocked_id: id(3) }],
      reason: REASON,
    });
    expect(res.status).toBe(200);
    expect(db.state.tasks.find((t) => t.id === id(3))!.status).toBe('blocked');
    expect(notifyReleased).not.toHaveBeenCalled();
  });

  it('Dox: needs the header naming the rows\' project and a live pass', async () => {
    auth.current = { ...auth.current, lane: 'dox' };
    task(1);
    const a = owed(1);
    let res = await result({ check_ids: [a.id], reason: REASON });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('order_check_wrong_project');
    res = await result({ check_ids: [a.id], reason: REASON }, { 'x-dox-project': Q });
    expect((await res.json()).code).toBe('order_check_wrong_project');
    res = await result({ check_ids: [a.id], reason: REASON }, { 'x-dox-project': P });
    expect((await res.json()).code).toBe('dox_no_pass');
    db.state.briefs.push({ id: 'brief-1', project_id: P });
    db.state.passes.push({ id: 'pass-1', brief_id: 'brief-1', lane: 'dox', mode: 'live', finished_at: null, started_at: new Date() });
    res = await result({ check_ids: [a.id], reason: REASON }, { 'x-dox-project': P });
    expect(res.status).toBe(200);
  });

  it('Dox reads only with a pass on the project named', async () => {
    auth.current = { ...auth.current, lane: 'dox' };
    let res = await listRoute(new NextRequest('http://localhost/api/order-checks?state=owed'));
    expect((await res.json()).code).toBe('order_check_wrong_project');
    db.state.briefs.push({ id: 'brief-1', project_id: P });
    db.state.passes.push({ id: 'pass-1', brief_id: 'brief-1', lane: 'dox', mode: 'dry', finished_at: null, started_at: new Date() });
    res = await listRoute(new NextRequest(`http://localhost/api/order-checks?project_id=${P}`, { headers: { 'x-dox-project': P } }));
    expect(res.status).toBe(200);
  });
});

describe('POST /api/projects/:id/order-checks/setup', () => {
  it('settles every owed joined row as setup while only the setup card has started', async () => {
    task(1, { tags: ['from-triage'], status: 'in_progress' });
    task(2);
    task(3);
    owed(2);
    owed(3);
    owed(3, { change: 'left', how: 'moved_off' });
    const res = await setup(P, { reason: 'The tasks the project was set up with, in the order setup gave them.' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ settled: 2 });
    expect(db.state.checks.filter((c) => c.outcome === 'setup')).toHaveLength(2);
    expect(db.state.checks.find((c) => c.change === 'left')!.state).toBe('owed');
  });

  it('409 order_check_not_setup once other work has started', async () => {
    task(1, { status: 'done' });
    owed(1);
    const res = await setup(P, { reason: 'The tasks the project was set up with.' });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('order_check_not_setup');
  });

  it('404 for a missing project and 400 for a missing reason', async () => {
    expect((await setup('33333333-3333-4333-8333-333333333333', { reason: REASON })).status).toBe(404);
    expect((await setup(P, {})).status).toBe(400);
  });
});
