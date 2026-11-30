// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { restampSites, sitesTouchedByDomain, urlChanged } from '../restamp';

// The fetch request triggers (project 976f672f; spec 2.6, task ceea2cdc). The real-database proof is
// fetch-triggers.integration.test.ts; these cover the rules without a database.

const A = 'site-a';
const B = 'site-b';

describe('urlChanged', () => {
  it('is true only for a different non-null url', () => {
    expect(urlChanged(null, 'https://x.test')).toBe(true);
    expect(urlChanged('https://x.test', 'https://y.test')).toBe(true);
    expect(urlChanged('https://x.test', 'https://x.test')).toBe(false);
    expect(urlChanged('https://x.test', null)).toBe(false);
    expect(urlChanged('https://x.test', undefined)).toBe(false);
    expect(urlChanged(null, '')).toBe(false);
  });
});

describe('sitesTouchedByDomain', () => {
  const d = (site_id: string | null, is_primary: boolean, name = 'x.test') => ({ site_id, is_primary, name });
  it('a new primary domain touches its site; a new plain or unlinked one touches none', () => {
    expect(sitesTouchedByDomain(null, d(A, true))).toEqual([A]);
    expect(sitesTouchedByDomain(null, d(A, false))).toEqual([]);
    expect(sitesTouchedByDomain(null, d(null, false))).toEqual([]);
  });
  it('becoming or stopping being primary touches the site', () => {
    expect(sitesTouchedByDomain(d(A, false), d(A, true))).toEqual([A]);
    expect(sitesTouchedByDomain(d(A, true), d(A, false))).toEqual([A]);
  });
  it('a primary renamed touches its site; a plain one renamed touches none', () => {
    expect(sitesTouchedByDomain(d(A, true, 'a.test'), d(A, true, 'b.test'))).toEqual([A]);
    expect(sitesTouchedByDomain(d(A, false, 'a.test'), d(A, false, 'b.test'))).toEqual([]);
  });
  it('a primary moved touches both sites; unlinked touches the one it left', () => {
    expect(sitesTouchedByDomain(d(A, true), d(B, true)).sort()).toEqual([A, B]);
    expect(sitesTouchedByDomain(d(A, true), d(B, false))).toEqual([A]);
    expect(sitesTouchedByDomain(d(A, true), d(null, false))).toEqual([A]);
    expect(sitesTouchedByDomain(d(A, false), d(B, false))).toEqual([]);
  });
  it('nothing that matters changed: no site', () => {
    expect(sitesTouchedByDomain(d(A, true), d(A, true))).toEqual([]);
  });
});

describe('restampSites', () => {
  it('stamps live sites only, skips a person\'s logo with a thumbnail, and makes no call for no ids', async () => {
    const updateMany = vi.fn(async () => ({ count: 2 }));
    const db = { site: { updateMany } } as never;
    expect(await restampSites(db, [null, undefined])).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
    const now = new Date('2026-11-29T12:00:00Z');
    expect(await restampSites(db, [A, B, A, null], now)).toBe(2);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: [A, B] }, is_deleted: false, NOT: { AND: [{ logo_source: 'person' }, { thumbnail_url: { not: null } }] } },
      data: { image_fetch_requested_at: now },
    });
  });
});

describe('create paths rely on the column default', () => {
  // Spec 2.6: the default stamps every new client and site, so no create path may write the stamp itself.
  const root = path.resolve(__dirname, '../../..');
  const files = ['app/api/clients/route.ts', 'app/api/sites/route.ts', 'app/api/portal/onboard/[token]/route.ts', 'lib/bast-chat/ops/start-project.ts'];
  it.each(files)('%s never writes image_fetch_requested_at', (f) => {
    expect(readFileSync(path.join(root, f), 'utf8')).not.toMatch(/image_fetch_requested_at/);
  });
  it('the schema and the migration give clients and sites the default', () => {
    const schema = readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8');
    expect(schema.match(/image_fetch_requested_at\s+DateTime\?\s+@default\(now\(\)\)/g)?.length).toBe(2);
    const sql = readFileSync(path.join(root, 'prisma/migrations/20261212100000_entity_images/migration.sql'), 'utf8');
    for (const t of ['clients', 'sites']) {
      expect(sql).toContain(`ALTER TABLE "${t}" ALTER COLUMN "image_fetch_requested_at" SET DEFAULT CURRENT_TIMESTAMP`);
    }
  });
});
