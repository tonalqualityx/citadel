import type { Prisma, PrismaClient } from '@prisma/client';
import { resolveImages, type EntityImage } from '@/lib/images/lookup';
import type { QuestPicture } from './types';

/**
 * A card's picture (spec 3.10). The order is fixed by Mike: site logo, else client logo, else site thumbnail, else an icon.
 * The image fields and the one lookup that returns that order belong to the client logos project (task aacf1257,
 * `lib/images/lookup.ts`). This file is the board's only door to it: no version calls the logo code directly.
 *
 * The lookup runs at most three batched reads per board (projects, sites, clients), never one query per card. A card with
 * no client, site or project gets the default building with no label, so a screen reader does not read "Default icon".
 */

export interface PictureRef {
  site_id: string | null;
  client_id: string | null;
  project_id: string | null;
}

type PictureDb = Pick<PrismaClient | Prisma.TransactionClient, 'client' | 'site' | 'project'>;

export function toQuestPicture(image: EntityImage): QuestPicture {
  return {
    kind: image.kind,
    url: image.url,
    url_dark: image.url_dark,
    icon: image.icon,
    tint: image.tint,
    alt: image.is_default && !image.from && image.alt === 'Default icon' ? '' : image.alt,
  };
}

export async function resolvePictures(db: PictureDb, refs: readonly PictureRef[]): Promise<QuestPicture[]> {
  if (refs.length === 0) return [];
  const images = await resolveImages(db, refs);
  return images.map(toQuestPicture);
}
