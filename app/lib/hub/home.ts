/**
 * The switch (spec 8.3, ~/Documents/projects/dashboard-version-c/work/architecture.md; task cc3d78d9): the hub becomes Mike's
 * first screen, or the Quest Board comes back. Only the owner's row is ever written; the API never takes a user id.
 */
import type { PrismaClient } from '@prisma/client';
import { ensureSettings } from './load';

export interface HubHomeResult {
  home_view: 'hub' | 'quest';
  home_switched_at: string | null;
  home_switched_source: string | null;
}

export async function setHubHome(
  db: PrismaClient,
  ownerId: string,
  body: { on: boolean; source: string },
  now: Date,
): Promise<HubHomeResult> {
  const homeView = body.on ? 'hub' : 'quest';
  await ensureSettings(db, ownerId, now);
  const [, settings] = await db.$transaction([
    db.userPreference.upsert({
      where: { user_id: ownerId },
      update: { home_view: homeView },
      create: { user_id: ownerId, home_view: homeView },
    }),
    db.hubSettings.update({
      where: { user_id: ownerId },
      data: body.on
        ? { home_switched_at: now, home_switched_source: body.source }
        : { home_switched_at: null, home_switched_source: null },
    }),
  ]);
  return {
    home_view: homeView,
    home_switched_at: settings.home_switched_at ? settings.home_switched_at.toISOString() : null,
    home_switched_source: settings.home_switched_source ?? null,
  };
}
