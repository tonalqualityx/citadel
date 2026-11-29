import type { PrismaClient } from '@prisma/client';
import type { QuestPicture } from './types';

/**
 * A card's picture (task 95cfe4ed; spec 3.10). The order is fixed by Mike: site logo, else client logo, else site thumbnail,
 * else a client icon. The image fields and the one lookup that returns that order belong to the client logos project (task
 * aacf1257, its architecture card 3e4e4cbe). This file is the board's only door to it: when that lookup lands, `resolvePictures`
 * calls it and maps its answer to QuestPicture; no version calls the logo code directly, so the swap is this one file.
 *
 * Until then every card falls through to the icon: Building2 with the client's tint, or Globe for a card with a site and no
 * client. One batched read of names per board, never one query per card.
 */

export const TINT_COUNT = 8;

export interface PictureRef {
  site_id: string | null;
  client_id: string | null;
  project_id: string | null;
}

type PictureDb = Pick<PrismaClient, 'client' | 'site'>;

/** A stable tint per client: a hash of the id over the eight --quest-tint-N variables (globals.css). */
export function tintFor(key: string | null): string {
  if (!key) return '--quest-tint-0';
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return `--quest-tint-${h % TINT_COUNT}`;
}

export function iconPicture(ref: PictureRef, names: { client?: string | null; site?: string | null }): QuestPicture {
  const siteOnly = !ref.client_id && !!ref.site_id;
  const name = (siteOnly ? names.site : names.client) ?? names.site ?? names.client ?? null;
  return {
    kind: 'icon',
    url: null,
    url_dark: null,
    icon: siteOnly ? 'Globe' : 'Building2',
    tint: tintFor(ref.client_id ?? ref.site_id),
    alt: name ? name : '',
  };
}

export async function resolvePictures(db: PictureDb, refs: readonly PictureRef[]): Promise<QuestPicture[]> {
  const clientIds = [...new Set(refs.map((r) => r.client_id).filter((id): id is string => !!id))];
  const siteIds = [...new Set(refs.map((r) => r.site_id).filter((id): id is string => !!id))];
  const [clients, sites] = await Promise.all([
    clientIds.length ? db.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    siteIds.length ? db.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  return refs.map((r) => iconPicture(r, {
    client: r.client_id ? clientName.get(r.client_id) ?? null : null,
    site: r.site_id ? siteName.get(r.site_id) ?? null : null,
  }));
}
