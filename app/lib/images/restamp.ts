import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * The fetch request triggers (project 976f672f; spec 2.6, task ceea2cdc). A new client or site is stamped by the column
 * default on every create path; these helpers restamp a site when what the fetcher reads from it changes: its url, or
 * which domain is its primary. The scheduled `fetch_images.py --requested` run picks the stamp up and clears it.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * A site with a person's logo choice and a thumbnail already has nothing left to fetch, so it is never stamped (2.6).
 * The `where` this adds keeps that rule inside the one write.
 */
const HAS_SOMETHING_TO_FETCH: Prisma.SiteWhereInput = {
  NOT: { AND: [{ logo_source: 'person' }, { thumbnail_url: { not: null } }] },
};

/** Stamp `image_fetch_requested_at` now on each live site named, skipping the ones with nothing left to fetch. */
export async function restampSites(db: Db, siteIds: Array<string | null | undefined>, now: Date = new Date()): Promise<number> {
  const ids = [...new Set(siteIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return 0;
  const res = await db.site.updateMany({
    where: { id: { in: ids }, is_deleted: false, ...HAS_SOMETHING_TO_FETCH },
    data: { image_fetch_requested_at: now },
  });
  return res.count;
}

/** True when a site PATCH changes `url` to a different non-null value (2.6): only then is the site restamped. */
export function urlChanged(before: string | null | undefined, next: string | null | undefined): boolean {
  return typeof next === 'string' && next.length > 0 && next !== (before ?? null);
}

export interface DomainState {
  site_id: string | null;
  is_primary: boolean;
  name: string;
}

/**
 * The sites to restamp when a domain changes (2.6): when a domain becomes or stops being a site's primary, or a primary
 * domain's name or site changes, the site it now points at and the one it left. A domain that was never a primary
 * touches no site. `before` is null for a domain just created.
 */
export function sitesTouchedByDomain(before: DomainState | null, after: DomainState): string[] {
  const wasPrimaryOf = before && before.is_primary ? before.site_id : null;
  const isPrimaryOf = after.is_primary ? after.site_id : null;
  const nameMoved = !!before && before.name !== after.name;
  if (wasPrimaryOf === isPrimaryOf && !(isPrimaryOf && nameMoved)) return [];
  return [...new Set([isPrimaryOf, wasPrimaryOf].filter((id): id is string => !!id))];
}
