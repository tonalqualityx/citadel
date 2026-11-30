// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// The `image` field on the four single reads (project 976f672f; spec 3.2 and 4.8), plus the raw picture columns on the client,
// site and project reads and one batched lookup on the client and site lists.

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn(), requireRole: vi.fn() }));
// formatProjectResponse loads its estimates with a runtime require the test runner cannot resolve; the project tests mock it the same way.
vi.mock('@/lib/api/formatters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/formatters')>()),
  formatProjectResponse: vi.fn((project: Record<string, unknown>) => ({ id: project.id, name: project.name })),
}));
vi.mock('@/lib/deals/access', () => ({ mayReadDeal: vi.fn(async () => false) }));
vi.mock('@/lib/services/task-patch', () => ({
  checkTaskAccess: vi.fn(async () => undefined),
  patchTask: vi.fn(),
  mayLeaveTriage: vi.fn(() => false),
  TRIAGE_EXIT_TEXT: '',
}));

const CLIENT = { id: 'c1', name: 'Thermalnetics', is_deleted: false, logo_url: 'https://x/client.png', logo_dark_url: null, logo_source: 'agent', logo_source_url: 'https://t/logo.png', icon: 'Factory', icon_source: 'agent', image_fetch_requested_at: null, image_fetched_at: null, image_fetch_status: 'ok', image_fetch_note: null };
const SITE = { id: 's1', name: 'Thermalnetics site', client_id: 'c1', is_deleted: false, logo_url: null, logo_dark_url: null, logo_source: null, logo_source_url: null, thumbnail_url: 'https://x/thumb.webp', thumbnail_taken_at: null, image_fetch_requested_at: null, image_fetched_at: null, image_fetch_status: 'no_logo', image_fetch_note: null, domains: [] };
const PROJECT = { id: 'p1', name: 'Rebuild', client_id: 'c1', site_id: null, is_deleted: false, icon: 'Rocket', icon_source: 'person' };
const TASK = { id: 't1', title: 'A task', status: 'not_started', site_id: null, client_id: null, project_id: 'p1', project: null, blocked_by: [], blocking: [] };

const byIds = <T extends { id: string }>(rows: T[]) => vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => rows.filter((r) => where.id.in.includes(r.id)));

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    client: { findUnique: vi.fn(async () => CLIENT), findMany: vi.fn(), count: vi.fn(async () => 1) },
    site: { findUnique: vi.fn(async () => SITE), findMany: vi.fn(), count: vi.fn(async () => 1) },
    project: { findUnique: vi.fn(async () => PROJECT), findMany: vi.fn() },
    task: { findUnique: vi.fn(async () => TASK) },
  },
}));

import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import * as clientRoute from '../../clients/[id]/route';
import * as siteRoute from '../../sites/[id]/route';
import * as projectRoute from '../../projects/[id]/route';
import * as taskRoute from '../../tasks/[id]/route';
import * as clientsRoute from '../../clients/route';
import * as sitesRoute from '../../sites/route';

const get = (path: string) => new NextRequest(`http://localhost:3000${path}`);
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.mocked(requireAuth).mockResolvedValue({ userId: 'u1', email: 'u@x', role: 'admin', via: 'session' } as never);
  // Distinguish the lookup's batched reads (findMany with id: { in }) from a list route's page read.
  vi.mocked(prisma.client.findMany).mockImplementation(((args: { where: { id?: { in: string[] } } }) =>
    args.where?.id?.in ? byIds([CLIENT])(args as never) : Promise.resolve([CLIENT])) as never);
  vi.mocked(prisma.site.findMany).mockImplementation(((args: { where: { id?: { in: string[] } } }) =>
    args.where?.id?.in ? byIds([SITE])(args as never) : Promise.resolve([SITE])) as never);
  vi.mocked(prisma.project.findMany).mockImplementation(byIds([PROJECT]) as never);
});

describe('image on the single reads', () => {
  it('GET /api/clients/:id carries image and the raw columns', async () => {
    const res = await clientRoute.GET(get('/api/clients/c1'), params('c1'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.image).toMatchObject({ kind: 'client_logo', url: 'https://x/client.png', from: { type: 'client', id: 'c1' } });
    expect(body).toMatchObject({ logo_url: 'https://x/client.png', logo_source: 'agent', icon: 'Factory', image_fetch_status: 'ok' });
  });

  it('GET /api/sites/:id carries image (site logo, else client logo) and the raw columns', async () => {
    const res = await siteRoute.GET(get('/api/sites/s1'), params('s1'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.image).toMatchObject({ kind: 'client_logo', url: 'https://x/client.png' });
    expect(body).toMatchObject({ thumbnail_url: 'https://x/thumb.webp', image_fetch_status: 'no_logo', logo_url: null });
  });

  it('GET /api/projects/:id carries image and its icon columns', async () => {
    const res = await projectRoute.GET(get('/api/projects/p1'), params('p1'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.image).toMatchObject({ kind: 'client_logo' });
    expect(body).toMatchObject({ icon: 'Rocket', icon_source: 'person' });
  });

  it('GET /api/tasks/:id carries image from its site, client or project', async () => {
    const res = await taskRoute.GET(get('/api/tasks/t1'), params('t1'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.image).toMatchObject({ kind: 'client_logo', url: 'https://x/client.png' });
  });
});

describe('image on the list rows', () => {
  it('GET /api/clients and GET /api/sites give each row its image', async () => {
    const clients = await (await clientsRoute.GET(get('/api/clients'))).json();
    expect(clients.clients[0].image).toMatchObject({ kind: 'client_logo' });
    const sites = await (await sitesRoute.GET(get('/api/sites'))).json();
    expect(sites.sites[0].image).toMatchObject({ kind: 'client_logo' });
  });
});
