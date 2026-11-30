import { describe, it, expect, vi } from 'vitest';
import { pickImage, resolveImages, type ClientImageRow, type ProjectImageRow, type SiteImageRow } from '../lookup';
import { tintFor } from '../tint';

// The one lookup (project 976f672f; spec 3.1 and 4.8): Mike's order, first hit wins, deleted records skipped.

const site = (o: Partial<SiteImageRow> = {}): SiteImageRow => ({
  id: 'site-1', name: 'Alder', is_deleted: false, client_id: 'client-1', logo_url: null, logo_dark_url: null, thumbnail_url: null, ...o,
});
const client = (o: Partial<ClientImageRow> = {}): ClientImageRow => ({
  id: 'client-1', name: 'Thermalnetics', is_deleted: false, logo_url: null, logo_dark_url: null, icon: null, ...o,
});
const project = (o: Partial<ProjectImageRow> = {}): ProjectImageRow => ({
  id: 'project-1', name: 'Rebuild', is_deleted: false, site_id: null, client_id: 'client-1', icon: null, ...o,
});

const everything = () => ({
  site: site({ logo_url: 'https://x/site-logo.png', logo_dark_url: 'https://x/site-logo-dark.png', thumbnail_url: 'https://x/thumb.webp' }),
  client: client({ logo_url: 'https://x/client-logo.png', icon: 'Utensils' }),
  project: project({ icon: 'Rocket' }),
});

describe('pickImage: the order', () => {
  it('1. site logo first, with its dark version', () => {
    const img = pickImage(everything());
    expect(img).toMatchObject({ kind: 'site_logo', url: 'https://x/site-logo.png', url_dark: 'https://x/site-logo-dark.png', icon: null, alt: 'Alder logo', from: { type: 'site', id: 'site-1' }, is_default: false });
  });

  it('2. client logo when the site has none', () => {
    const rows = everything();
    rows.site.logo_url = null;
    rows.site.logo_dark_url = null;
    expect(pickImage(rows)).toMatchObject({ kind: 'client_logo', url: 'https://x/client-logo.png', alt: 'Thermalnetics logo', from: { type: 'client', id: 'client-1' } });
  });

  it('3. site thumbnail when neither has a logo', () => {
    const rows = everything();
    rows.site.logo_url = null;
    rows.client.logo_url = null;
    expect(pickImage(rows)).toMatchObject({ kind: 'site_thumbnail', url: 'https://x/thumb.webp', url_dark: null, alt: 'Alder home page', from: { type: 'site', id: 'site-1' } });
  });

  it('4. project icon before the client icon', () => {
    const rows = everything();
    rows.site.logo_url = null;
    rows.site.thumbnail_url = null;
    rows.client.logo_url = null;
    expect(pickImage(rows)).toMatchObject({ kind: 'icon', url: null, icon: 'Rocket', alt: 'Rebuild icon', from: { type: 'project', id: 'project-1' } });
  });

  it('5. client icon when the project has none', () => {
    const rows = everything();
    rows.site.logo_url = null;
    rows.site.thumbnail_url = null;
    rows.client.logo_url = null;
    rows.project.icon = null;
    expect(pickImage(rows)).toMatchObject({ kind: 'icon', icon: 'Utensils', alt: 'Thermalnetics icon', from: { type: 'client', id: 'client-1' }, is_default: false });
  });

  it('6. the built-in default: Building2, or Globe for a site with no client and no project', () => {
    expect(pickImage({ site: null, client: client(), project: null })).toMatchObject({ kind: 'icon', icon: 'Building2', from: null, is_default: true });
    expect(pickImage({ site: site({ client_id: null }), client: null, project: null })).toMatchObject({ kind: 'icon', icon: 'Globe', from: null, is_default: true });
    expect(pickImage({ site: null, client: null, project: null })).toMatchObject({ icon: 'Building2', is_default: true, alt: 'Default icon' });
  });
});

describe('pickImage: what is skipped', () => {
  it('a deleted record gives no picture', () => {
    const img = pickImage({ site: site({ is_deleted: true, logo_url: 'https://x/a.png' }), client: client({ logo_url: 'https://x/c.png' }), project: null });
    expect(img).toMatchObject({ kind: 'client_logo', url: 'https://x/c.png' });
    const none = pickImage({ site: null, client: client({ is_deleted: true, logo_url: 'https://x/c.png', icon: 'Wine' }), project: null });
    expect(none.is_default).toBe(true);
  });

  it("a person's cleared logo (URLs null) falls through to the next step", () => {
    // Clearing sets the URLs null and the source person; the lookup sees no logo and moves on.
    const img = pickImage({ site: site({ thumbnail_url: 'https://x/t.webp' }), client: client({ logo_url: null }), project: null });
    expect(img.kind).toBe('site_thumbnail');
  });

  it('an icon name not in the icon list is skipped as if null', () => {
    expect(pickImage({ site: null, client: client({ icon: 'NotAnIcon' }), project: project({ icon: 'alert(1)' }) })).toMatchObject({ icon: 'Building2', is_default: true });
  });

  it('a new light logo after a dark one shows no stale dark version', () => {
    // A logo upload sets logo_dark_url null (spec 2.5); the lookup passes that null through.
    const img = pickImage({ site: site({ logo_url: 'https://x/new.png', logo_dark_url: null }), client: null, project: null });
    expect(img).toMatchObject({ kind: 'site_logo', url: 'https://x/new.png', url_dark: null });
  });
});

describe('pickImage: tint', () => {
  it('comes from the client, else the site, else the project', () => {
    expect(pickImage({ site: site(), client: client(), project: project() }).tint).toBe(tintFor('client-1'));
    expect(pickImage({ site: site({ client_id: null }), client: null, project: project() }).tint).toBe(tintFor('site-1'));
    expect(pickImage({ site: null, client: null, project: project() }).tint).toBe(tintFor('project-1'));
  });
});

function fakeDb(rows: { projects?: ProjectImageRow[]; sites?: SiteImageRow[]; clients?: ClientImageRow[] }) {
  const pick = <T extends { id: string }>(list: T[]) => vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => list.filter((r) => where.id.in.includes(r.id)));
  return {
    project: { findMany: pick(rows.projects ?? []) },
    site: { findMany: pick(rows.sites ?? []) },
    client: { findMany: pick(rows.clients ?? []) },
  };
}

describe('resolveImages', () => {
  it('a task with only a project reaches the project site and client', async () => {
    const db = fakeDb({
      projects: [project({ site_id: 'site-1', client_id: 'client-1' })],
      sites: [site({ logo_url: 'https://x/s.png' })],
      clients: [client()],
    });
    const [img] = await resolveImages(db as never, [{ site_id: null, client_id: null, project_id: 'project-1' }]);
    expect(img).toMatchObject({ kind: 'site_logo', url: 'https://x/s.png', tint: tintFor('client-1') });
  });

  it("a site with no client falls back to its own picture and Globe", async () => {
    const db = fakeDb({ sites: [site({ client_id: null })] });
    const [img] = await resolveImages(db as never, [{ site_id: 'site-1' }]);
    expect(img).toMatchObject({ icon: 'Globe', is_default: true, tint: tintFor('site-1') });
    expect(db.client.findMany).not.toHaveBeenCalled();
  });

  it("a site's client comes from the site when the ref has none", async () => {
    const db = fakeDb({ sites: [site()], clients: [client({ logo_url: 'https://x/c.png' })] });
    const [img] = await resolveImages(db as never, [{ site_id: 'site-1' }]);
    expect(img).toMatchObject({ kind: 'client_logo', url: 'https://x/c.png' });
  });

  it('makes at most three queries for 50 refs, one result per ref in order', async () => {
    const projects = Array.from({ length: 20 }, (_, i) => project({ id: `p${i}`, site_id: `s${i}`, client_id: `c${i}` }));
    const sites = Array.from({ length: 30 }, (_, i) => site({ id: `s${i}`, client_id: `c${i}`, logo_url: i % 2 ? `https://x/s${i}.png` : null }));
    const clients = Array.from({ length: 30 }, (_, i) => client({ id: `c${i}`, name: `Client ${i}` }));
    const db = fakeDb({ projects, sites, clients });
    const refs = Array.from({ length: 50 }, (_, i) => (i < 20 ? { project_id: `p${i}` } : i < 40 ? { site_id: `s${i - 10}` } : { client_id: `c${i - 20}` }));
    const images = await resolveImages(db as never, refs);
    expect(images).toHaveLength(50);
    const calls = db.project.findMany.mock.calls.length + db.site.findMany.mock.calls.length + db.client.findMany.mock.calls.length;
    expect(calls).toBeLessThanOrEqual(3);
    expect(images[1]).toMatchObject({ kind: 'site_logo', url: 'https://x/s1.png' });
    expect(images[0]).toMatchObject({ kind: 'icon', icon: 'Building2', alt: 'Client 0 icon' });
    expect(images[45]).toMatchObject({ tint: tintFor('c25') });
  });

  it('no refs, no queries', async () => {
    const db = fakeDb({});
    expect(await resolveImages(db as never, [])).toEqual([]);
    expect(db.project.findMany).not.toHaveBeenCalled();
  });
});
