// @vitest-environment node
/**
 * The fetch request triggers against a real scratch Postgres (project 976f672f; spec 2.6 and 4.8, task ceea2cdc): every
 * way a client or site is created leaves `image_fetch_requested_at` set by the column default; a site PATCH that sets a
 * new url restamps it and one with the same url does not; primary domain changes restamp the right sites; a site with a
 * person's logo choice and a thumbnail is never restamped.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import type { Mock } from 'vitest';

vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireAuth: vi.fn(),
}));
// The recurring-work engine sync is shared global state and not what these tests are about.
vi.mock('@/lib/recurring-work/engine-sync', () => ({ syncEngineRowsSafe: vi.fn(async () => undefined) }));

import { prisma } from '@/lib/db/prisma';
import { requireAuth, type AuthPayload } from '@/lib/auth/middleware';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { POST as createClient } from '@/app/api/clients/route';
import { POST as createSite } from '@/app/api/sites/route';
import { PATCH as patchSite } from '@/app/api/sites/[id]/route';
import { POST as createDomain } from '@/app/api/domains/route';
import { PATCH as patchDomain } from '@/app/api/domains/[id]/route';

const authMock = requireAuth as Mock;
const req = (path: string, method: string, body: unknown) =>
  new NextRequest(new URL(`http://localhost${path}`), { method, body: JSON.stringify(body) } as never);
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe.skipIf(!SCRATCH)('picture fetch triggers (real database)', () => {
  const tag = `ftr${Date.now()}`;
  const clientIds: string[] = [];
  const siteIds: string[] = [];
  const domainIds: string[] = [];
  let clientId: string;

  const site = (id: string) => prisma.site.findUniqueOrThrow({ where: { id }, select: { image_fetch_requested_at: true } });
  /** A site with its stamp cleared, as the fetcher leaves it. */
  const mkSite = async (name: string, data: Record<string, unknown> = {}) => {
    const s = await prisma.site.create({ data: { name: `${tag} ${name}`, client_id: clientId, ...data } as never });
    siteIds.push(s.id);
    await prisma.site.update({ where: { id: s.id }, data: { image_fetch_requested_at: null } });
    return s.id;
  };
  const clearStamps = () => prisma.site.updateMany({ where: { id: { in: siteIds } }, data: { image_fetch_requested_at: null } });
  const mkDomain = async (name: string, site_id: string | null, is_primary: boolean) => {
    const d = await prisma.domain.create({ data: { name: `${tag}-${name}.test`, site_id, is_primary } });
    domainIds.push(d.id);
    return d.id;
  };

  beforeAll(async () => {
    authMock.mockResolvedValue({ userId: BAST_USER_ID, role: 'pm', email: 'bast@test', via: 'api_key' } as AuthPayload);
    const c = await prisma.client.create({ data: { name: `${tag} base client` } });
    clientIds.push(c.id);
    clientId = c.id;
  });

  afterAll(async () => {
    await prisma.domain.deleteMany({ where: { id: { in: domainIds } } });
    await prisma.site.deleteMany({ where: { id: { in: siteIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  });

  describe('create paths leave a stamp', () => {
    it('POST /api/clients', async () => {
      const res = await createClient(req('/api/clients', 'POST', { name: `${tag} posted client` }));
      expect(res.status).toBe(201);
      const { id } = await res.json();
      clientIds.push(id);
      const row = await prisma.client.findUniqueOrThrow({ where: { id } });
      expect(row.image_fetch_requested_at).toBeInstanceOf(Date);
    });

    it('POST /api/sites, with or without a url', async () => {
      for (const body of [{ name: `${tag} posted site`, client_id: clientId, url: 'https://example.com' }, { name: `${tag} bare site`, client_id: clientId }]) {
        const res = await createSite(req('/api/sites', 'POST', body));
        expect(res.status).toBe(201);
        const { id } = await res.json();
        siteIds.push(id);
        expect((await site(id)).image_fetch_requested_at).toBeInstanceOf(Date);
      }
    });

    it('a client created the way the portal onboarding and the chat start-project op do', async () => {
      // app/api/portal/onboard/[token]/route.ts and lib/bast-chat/ops/start-project.ts call client.create with no stamp.
      const onboard = await prisma.client.create({ data: { name: `${tag} onboarded`, type: 'direct', status: 'active' } });
      const chat = await prisma.client.create({ data: { name: `${tag} from chat` }, select: { id: true } });
      clientIds.push(onboard.id, chat.id);
      for (const id of [onboard.id, chat.id]) {
        expect((await prisma.client.findUniqueOrThrow({ where: { id } })).image_fetch_requested_at).toBeInstanceOf(Date);
      }
    });
  });

  describe('PATCH /api/sites/:id', () => {
    it('a url set where there was none restamps', async () => {
      const id = await mkSite('no url yet');
      const res = await patchSite(req(`/api/sites/${id}`, 'PATCH', { url: 'https://new.example.com' }), params(id));
      expect(res.status).toBe(200);
      expect((await site(id)).image_fetch_requested_at).toBeInstanceOf(Date);
    });

    it('a different url restamps; the same url, no url key, or clearing the url does not', async () => {
      const id = await mkSite('has url', { url: 'https://a.example.com' });
      await patchSite(req(`/api/sites/${id}`, 'PATCH', { url: 'https://a.example.com' }), params(id));
      expect((await site(id)).image_fetch_requested_at).toBeNull();
      await patchSite(req(`/api/sites/${id}`, 'PATCH', { notes: 'just a note' }), params(id));
      expect((await site(id)).image_fetch_requested_at).toBeNull();
      await patchSite(req(`/api/sites/${id}`, 'PATCH', { url: null }), params(id));
      expect((await site(id)).image_fetch_requested_at).toBeNull();
      await patchSite(req(`/api/sites/${id}`, 'PATCH', { url: 'https://b.example.com' }), params(id));
      expect((await site(id)).image_fetch_requested_at).toBeInstanceOf(Date);
    });

    it('a site with a person\'s logo choice and a thumbnail is not restamped', async () => {
      const id = await mkSite('person chose', { url: 'https://p.example.com', logo_source: 'person', thumbnail_url: 'https://bucket/t.webp' });
      await patchSite(req(`/api/sites/${id}`, 'PATCH', { url: 'https://q.example.com' }), params(id));
      expect((await site(id)).image_fetch_requested_at).toBeNull();
    });
  });

  describe('domains', () => {
    it('POST a primary domain restamps its site; a non-primary or unlinked one does not', async () => {
      const id = await mkSite('domain target');
      const plain = await createDomain(req('/api/domains', 'POST', { name: `${tag}-plain.test`, site_id: id }));
      domainIds.push((await plain.json()).id);
      const loose = await createDomain(req('/api/domains', 'POST', { name: `${tag}-loose.test`, is_primary: true }));
      domainIds.push((await loose.json()).id);
      expect((await site(id)).image_fetch_requested_at).toBeNull();
      const prim = await createDomain(req('/api/domains', 'POST', { name: `${tag}-prim.test`, site_id: id, is_primary: true }));
      expect(prim.status).toBe(201);
      domainIds.push((await prim.json()).id);
      expect((await site(id)).image_fetch_requested_at).toBeInstanceOf(Date);
    });

    it('PATCH: becoming primary, renaming a primary, moving a primary and dropping primary restamp the right sites', async () => {
      const a = await mkSite('site a');
      const b = await mkSite('site b');
      const other = await mkSite('bystander');
      const d = await mkDomain('moving', a, false);
      const patch = (body: unknown) => patchDomain(req(`/api/domains/${d}`, 'PATCH', body), params(d));

      // A note on a non-primary domain touches no site.
      await patch({ notes: 'hello' });
      expect((await site(a)).image_fetch_requested_at).toBeNull();

      // Becomes primary of a.
      await patch({ is_primary: true });
      expect((await site(a)).image_fetch_requested_at).toBeInstanceOf(Date);
      await clearStamps();

      // A primary renamed.
      await patch({ name: `${tag}-renamed.test` });
      expect((await site(a)).image_fetch_requested_at).toBeInstanceOf(Date);
      await clearStamps();

      // A primary moved from a to b (and kept primary): both sites.
      await patch({ site_id: b, is_primary: true });
      expect((await site(a)).image_fetch_requested_at).toBeInstanceOf(Date);
      expect((await site(b)).image_fetch_requested_at).toBeInstanceOf(Date);
      expect((await site(other)).image_fetch_requested_at).toBeNull();
      await clearStamps();

      // Stops being primary of b.
      await patch({ is_primary: false });
      expect((await site(b)).image_fetch_requested_at).toBeInstanceOf(Date);
      expect((await site(a)).image_fetch_requested_at).toBeNull();
      await clearStamps();

      // Unlinked while primary of a.
      await patch({ site_id: a, is_primary: true });
      await clearStamps();
      await patch({ site_id: null });
      expect((await site(a)).image_fetch_requested_at).toBeInstanceOf(Date);
    });

    it('a site with a person\'s logo choice and a thumbnail is not restamped by a domain change', async () => {
      const id = await mkSite('person domain', { logo_source: 'person', thumbnail_url: 'https://bucket/t2.webp' });
      const d = await createDomain(req('/api/domains', 'POST', { name: `${tag}-pd.test`, site_id: id, is_primary: true }));
      domainIds.push((await d.json()).id);
      expect((await site(id)).image_fetch_requested_at).toBeNull();
    });
  });
});
