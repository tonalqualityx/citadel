import type { Prisma } from '@prisma/client';

/**
 * The raw image columns of each record (project 976f672f; spec 2.1 to 2.3). The single reads of a client, site and project
 * return them beside `image`, for the swap control; the image routes return them as `fields`.
 */

export const CLIENT_IMAGE_FIELDS = {
  logo_url: true,
  logo_dark_url: true,
  logo_source: true,
  logo_source_url: true,
  icon: true,
  icon_source: true,
  image_fetch_requested_at: true,
  image_fetched_at: true,
  image_fetch_status: true,
  image_fetch_note: true,
} as const satisfies Prisma.ClientSelect;

export const SITE_IMAGE_FIELDS = {
  logo_url: true,
  logo_dark_url: true,
  logo_source: true,
  logo_source_url: true,
  thumbnail_url: true,
  thumbnail_taken_at: true,
  image_fetch_requested_at: true,
  image_fetched_at: true,
  image_fetch_status: true,
  image_fetch_note: true,
} as const satisfies Prisma.SiteSelect;

export const PROJECT_IMAGE_FIELDS = {
  icon: true,
  icon_source: true,
} as const satisfies Prisma.ProjectSelect;

/** The image columns of a row read with `include` (every scalar present); a missing column reads as null. */
export function imageFieldsOf(row: Record<string, unknown>, fields: Record<string, true>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(fields)) out[key] = row[key] ?? null;
  return out;
}
