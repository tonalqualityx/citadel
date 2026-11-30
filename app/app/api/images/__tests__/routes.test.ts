// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { pngOf } from '@/lib/images/__tests__/fixtures';

// The image routes (project 976f672f; spec 3.3 to 3.7 and the route tests in 4.8). Prisma is an in-memory fake that
// evaluates the where clauses the service uses, so the person-choice and compare-and-set guards are really exercised.

vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/services/activity', () => ({ logUpdate: vi.fn() }));
vi.mock('@/lib/services/s3', () => ({
  isS3Configured: () => true,
  uploadToS3: vi.fn(async (_buf: Buffer, key: string) => `https://bucket.s3.us-east-2.amazonaws.com/uploads/${key}`),
}));

type Row = Record<string, unknown> & { id: string };
const db: { clients: Row[]; sites: Row[]; projects: Row[]; domains: Row[] } = { clients: [], sites: [], projects: [], domains: [] };

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Record<string, unknown>[]).some((w) => matches(row, w));
    if (k === 'id' && v && typeof v === 'object' && 'in' in (v as object)) return ((v as { in: string[] }).in).includes(row.id);
    if (v && typeof v === 'object' && !(v instanceof Date) && 'not' in (v as object)) return row[k] !== (v as { not: unknown }).not && row[k] !== undefined;
    if (v instanceof Date) return row[k] instanceof Date && (row[k] as Date).getTime() === v.getTime();
    return (row[k] ?? null) === v;
  });
}
const pickSelect = (row: Row, select?: Record<string, unknown>) => {
  if (!select) return { ...row };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(select)) out[k] = row[k] ?? null;
  return out;
};
function table(name: 'clients' | 'sites' | 'projects') {
  return {
    findUnique: vi.fn(async ({ where, select }: { where: { id: string }; select?: Record<string, unknown> }) => {
      const row = db[name].find((r) => r.id === where.id);
      return row ? pickSelect(row, select) : null;
    }),
    findMany: vi.fn(async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) =>
      db[name].filter((r) => matches(r, where)).map((r) => pickSelect(r, select))),
    updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hit = db[name].filter((r) => matches(r, where));
      for (const r of hit) Object.assign(r, data);
      return { count: hit.length };
    }),
  };
}
vi.mock('@/lib/db/prisma', () => ({ prisma: { client: table('clients'), site: table('sites'), project: table('projects') } }));

import { requireAuth } from '@/lib/auth/middleware';
import { uploadToS3 } from '@/lib/services/s3';
import * as typeRoute from '../[type]/[id]/route';
import * as resolveRoute from '../resolve/route';
import * as iconsRoute from '../icons/route';
import { BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';

const CLIENT = '11111111-1111-4111-8111-111111111111';
const OTHER_CLIENT = '22222222-2222-4222-8222-222222222222';
const SITE = '33333333-3333-4333-8333-333333333333';
const OTHER_SITE = '44444444-4444-4444-8444-444444444444';
const PROJECT = '55555555-5555-4555-8555-555555555555';

const asPerson = (role = 'admin') => vi.mocked(requireAuth).mockResolvedValue({ userId: 'mike', email: 'm@x', role, via: 'session' } as never);
const asAgent = () => vi.mocked(requireAuth).mockResolvedValue({ userId: BAST_USER_ID, email: 'bast@x', role: 'admin', via: 'api_key', lane: 'bast' } as never);

const ctx = (type: string, id: string) => ({ params: Promise.resolve({ type, id }) });

function upload(type: string, id: string, slot: string, bytes: Buffer, name = 'logo.png', extra: Record<string, string> = {}) {
  const fd = new FormData();
  fd.append('slot', slot);
  fd.append('file', new File([new Uint8Array(bytes)], name));
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return typeRoute.POST(new NextRequest(`http://localhost:3000/api/images/${type}/${id}`, { method: 'POST', body: fd }), ctx(type, id));
}
function patch(type: string, id: string, body: unknown) {
  return typeRoute.PATCH(
    new NextRequest(`http://localhost:3000/api/images/${type}/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    ctx(type, id),
  );
}

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');

beforeEach(() => {
  vi.mocked(uploadToS3).mockClear();
  const blankClient = { is_deleted: false, logo_url: null, logo_dark_url: null, logo_source: null, logo_source_url: null, icon: null, icon_source: null, image_fetch_requested_at: null, image_fetched_at: null, image_fetch_status: null, image_fetch_note: null };
  db.clients = [
    { id: CLIENT, name: 'Thermalnetics', ...blankClient },
    { id: OTHER_CLIENT, name: 'Other', ...blankClient },
  ];
  const blankSite = { is_deleted: false, logo_url: null, logo_dark_url: null, logo_source: null, logo_source_url: null, thumbnail_url: null, thumbnail_taken_at: null, image_fetch_requested_at: null, image_fetched_at: null, image_fetch_status: null, image_fetch_note: null };
  db.sites = [
    { id: SITE, name: 'Thermalnetics site', client_id: CLIENT, ...blankSite },
    { id: OTHER_SITE, name: 'Other site', client_id: OTHER_CLIENT, ...blankSite, logo_url: 'https://x/other.png' },
  ];
  db.projects = [{ id: PROJECT, name: 'Rebuild', client_id: CLIENT, site_id: null, is_deleted: false, icon: null, icon_source: null }];
});

describe('POST /api/images/:type/:id (upload)', () => {
  it('refuses an SVG with 415 bad_image', async () => {
    asPerson();
    const res = await upload('clients', CLIENT, 'logo', SVG, 'logo.svg');
    expect(res.status).toBe(415);
    expect((await res.json()).code).toBe('bad_image');
    expect(uploadToS3).not.toHaveBeenCalled();
  });

  it('stores a PNG and sets the URL, marking it a person\'s choice', async () => {
    asPerson();
    const res = await upload('clients', CLIENT, 'logo', pngOf(200, 80));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(uploadToS3).toHaveBeenCalledTimes(1);
    const key = vi.mocked(uploadToS3).mock.calls[0][1];
    expect(key).toMatch(new RegExp(`^images/clients/${CLIENT}/logo-[0-9a-f]{16}\\.png$`));
    expect(body.fields.logo_url).toBe(`https://bucket.s3.us-east-2.amazonaws.com/uploads/${key}`);
    expect(body.fields.logo_source).toBe('person');
    expect(body.fields.logo_source_url).toBeNull();
    expect(body.image).toMatchObject({ kind: 'client_logo', url: body.fields.logo_url });
  });

  it("refuses an agent's write over a person's logo with 409 person_choice", async () => {
    db.clients[0].logo_url = 'https://x/mine.png';
    db.clients[0].logo_source = 'person';
    asAgent();
    const res = await upload('clients', CLIENT, 'logo', pngOf(200, 80), 'logo.png', { source_url: 'https://site/logo.png' });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('person_choice');
    expect(db.clients[0].logo_url).toBe('https://x/mine.png');
    expect(uploadToS3).not.toHaveBeenCalled();
  });

  it('an agent upload records the source URL and source agent', async () => {
    asAgent();
    const res = await upload('sites', SITE, 'logo', pngOf(300, 100), 'logo.png', { source_url: 'https://site/logo.png' });
    expect(res.status).toBe(201);
    expect(db.sites[0]).toMatchObject({ logo_source: 'agent', logo_source_url: 'https://site/logo.png' });
  });

  it('a logo upload clears an old dark version, and the lookup shows no stale dark logo', async () => {
    db.sites[0].logo_url = 'https://x/old.png';
    db.sites[0].logo_dark_url = 'https://x/old-dark.png';
    db.sites[0].logo_source = 'agent';
    asAgent();
    const res = await upload('sites', SITE, 'logo', pngOf(300, 100));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(db.sites[0].logo_dark_url).toBeNull();
    expect(body.image).toMatchObject({ kind: 'site_logo', url_dark: null });
    expect(body.image.url).not.toBe('https://x/old.png');
  });

  it('a dark-ground upload with no light logo is 409 needs_light_logo, before anything is stored', async () => {
    asPerson();
    const res = await upload('clients', CLIENT, 'logo_dark', pngOf(200, 80));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('needs_light_logo');
    expect(uploadToS3).not.toHaveBeenCalled();
  });

  it('a dark-ground upload after a logo sets the pair', async () => {
    asPerson();
    await upload('clients', CLIENT, 'logo', pngOf(200, 80));
    const res = await upload('clients', CLIENT, 'logo_dark', pngOf(201, 80));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.image.url_dark).toMatch(/logo_dark-[0-9a-f]{16}\.png$/);
  });

  it('a thumbnail is agent only, sites only, exactly 720 x 450', async () => {
    asPerson();
    expect((await upload('sites', SITE, 'thumbnail', pngOf(720, 450))).status).toBe(400);
    asAgent();
    expect((await upload('clients', CLIENT, 'thumbnail', pngOf(720, 450))).status).toBe(400);
    const wrong = await upload('sites', SITE, 'thumbnail', pngOf(720, 451));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).code).toBe('bad_size');
    const ok = await upload('sites', SITE, 'thumbnail', pngOf(720, 450));
    expect(ok.status).toBe(201);
    expect(db.sites[0].thumbnail_taken_at).toBeInstanceOf(Date);
  });

  it('a logo over 2000 px a side is 400 bad_size; a projects upload is 400 bad_type', async () => {
    asPerson();
    const big = await upload('clients', CLIENT, 'logo', pngOf(2001, 10));
    expect(big.status).toBe(400);
    expect((await big.json()).code).toBe('bad_size');
    const proj = await upload('projects', PROJECT, 'logo', pngOf(10, 10));
    expect((await proj.json()).code).toBe('bad_type');
  });

  it('a deleted record is 404', async () => {
    db.clients[0].is_deleted = true;
    asPerson();
    expect((await upload('clients', CLIENT, 'logo', pngOf(200, 80))).status).toBe(404);
  });

  it('a designer session is 403', async () => {
    asPerson('designer');
    expect((await upload('clients', CLIENT, 'logo', pngOf(200, 80))).status).toBe(403);
    expect((await patch('clients', CLIENT, { icon: 'Utensils' })).status).toBe(403);
  });

  it('another lane key is 403', async () => {
    vi.mocked(requireAuth).mockResolvedValue({ userId: BAST_USER_ID, email: 'b', role: 'admin', via: 'api_key', lane: 'front-session' } as never);
    expect((await patch('clients', CLIENT, { icon: 'Utensils' })).status).toBe(403);
  });
});

describe('PATCH /api/images/:type/:id', () => {
  it('picks an icon from the list, and refuses one outside it', async () => {
    asPerson();
    const res = await patch('clients', CLIENT, { icon: 'Utensils' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fields).toMatchObject({ icon: 'Utensils', icon_source: 'person' });
    expect(body.image).toMatchObject({ kind: 'icon', icon: 'Utensils' });
    const bad = await patch('clients', CLIENT, { icon: 'Skull' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe('bad_icon');
  });

  it("refuses an agent's icon over a person's icon", async () => {
    db.clients[0].icon = 'Wine';
    db.clients[0].icon_source = 'person';
    asAgent();
    const res = await patch('clients', CLIENT, { icon: 'Beer' });
    expect(res.status).toBe(409);
    expect(db.clients[0].icon).toBe('Wine');
  });

  it('a project icon comes before the client icon, and clearing it falls back to the client', async () => {
    db.clients[0].icon = 'Wine';
    asPerson();
    const set = await (await patch('projects', PROJECT, { icon: 'Rocket' })).json();
    expect(set.image).toMatchObject({ icon: 'Rocket', from: { type: 'project', id: PROJECT } });
    const cleared = await (await patch('projects', PROJECT, { clear: ['icon'] })).json();
    expect(cleared.image).toMatchObject({ icon: 'Wine', from: { type: 'client', id: CLIENT } });
  });

  it("clear logo shows no logo and marks it a person's choice", async () => {
    db.clients[0].logo_url = 'https://x/a.png';
    db.clients[0].logo_dark_url = 'https://x/a-dark.png';
    db.clients[0].logo_source = 'agent';
    asPerson();
    const body = await (await patch('clients', CLIENT, { clear: ['logo'] })).json();
    expect(body.fields).toMatchObject({ logo_url: null, logo_dark_url: null, logo_source: 'person' });
    expect(body.image.kind).toBe('icon');
    asAgent();
    expect((await upload('clients', CLIENT, 'logo', pngOf(200, 80))).status).toBe(409);
  });

  it('clear is person only', async () => {
    asAgent();
    expect((await patch('clients', CLIENT, { clear: ['logo'] })).status).toBe(403);
  });

  it("logo_from_site copies this client's site logo and refuses another client's site", async () => {
    db.sites[0].logo_url = 'https://x/site.png';
    db.sites[0].logo_source_url = 'https://site/logo.png';
    asAgent();
    const refused = await patch('clients', CLIENT, { logo_from_site: OTHER_SITE });
    expect(refused.status).toBe(400);
    expect((await refused.json()).code).toBe('bad_site');
    const ok = await (await patch('clients', CLIENT, { logo_from_site: SITE })).json();
    expect(ok.fields).toMatchObject({ logo_url: 'https://x/site.png', logo_source: 'agent', logo_source_url: 'https://site/logo.png' });
  });

  it('request_fetch stamps the record', async () => {
    asPerson();
    const body = await (await patch('sites', SITE, { request_fetch: true })).json();
    expect(body.fields.image_fetch_requested_at).toBeTruthy();
  });

  it('fetch_result clears the stamp it saw', async () => {
    const seen = new Date('2026-11-29T10:00:00.000Z');
    db.sites[0].image_fetch_requested_at = seen;
    asAgent();
    const res = await patch('sites', SITE, { fetch_result: { status: 'ok', note: 'header logo', requested_at_seen: seen.toISOString() } });
    expect(res.status).toBe(200);
    expect(db.sites[0]).toMatchObject({ image_fetch_requested_at: null, image_fetch_status: 'ok', image_fetch_note: 'header logo' });
    expect(db.sites[0].image_fetched_at).toBeInstanceOf(Date);
  });

  it('fetch_result keeps a stamp that moved during the fetch', async () => {
    const newer = new Date('2026-11-29T10:05:00.000Z');
    db.sites[0].image_fetch_requested_at = newer;
    asAgent();
    const res = await patch('sites', SITE, { fetch_result: { status: 'no_logo', requested_at_seen: '2026-11-29T10:00:00.000Z' } });
    expect(res.status).toBe(200);
    expect(db.sites[0].image_fetch_requested_at).toEqual(newer);
    expect(db.sites[0].image_fetch_status).toBe('no_logo');
  });

  it('fetch_result is agent only; an empty body is refused', async () => {
    asPerson();
    expect((await patch('sites', SITE, { fetch_result: { status: 'ok', requested_at_seen: null } })).status).toBe(403);
    expect((await patch('sites', SITE, {})).status).toBe(400);
  });
});

describe('POST /api/images/resolve and GET /api/images/icons', () => {
  it('resolves refs in order and refuses bad refs', async () => {
    db.clients[0].icon = 'Utensils';
    asAgent();
    const res = await resolveRoute.POST(new NextRequest('http://localhost:3000/api/images/resolve', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [{ site_id: OTHER_SITE }, { project_id: PROJECT }] }),
    }));
    expect(res.status).toBe(200);
    const { images } = await res.json();
    expect(images[0]).toMatchObject({ kind: 'site_logo', url: 'https://x/other.png' });
    expect(images[1]).toMatchObject({ kind: 'icon', icon: 'Utensils' });
    const bad = await resolveRoute.POST(new NextRequest('http://localhost:3000/api/images/resolve', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refs: [{}] }),
    }));
    expect((await bad.json()).code).toBe('bad_refs');
  });

  it('serves the icon list', async () => {
    asPerson('tech');
    const res = await iconsRoute.GET();
    const body = await res.json();
    expect(body.icons.find((i: { name: string }) => i.name === 'Utensils')).toMatchObject({ label: expect.any(String), words: expect.any(Array) });
  });
});
