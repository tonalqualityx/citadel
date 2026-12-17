/**
 * The switch against a scratch Postgres (dashboard version C, task cc3d78d9; spec 8.3): the hub enum value lands, on sets
 * Mike's first screen to hub with his words and when, off puts the Quest Board back. Skips unless DATABASE_URL names the
 * scratch database. It puts back the rows it touched.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { setHubHome } from '../home';

const NOW = new Date('2031-03-12T15:00:00Z');

describe.skipIf(!SCRATCH)('setHubHome (scratch database)', () => {
  let before: { home_view: string } | null = null;
  let settingsBefore: { id: string; home_switched_at: Date | null; home_switched_source: string | null } | null = null;
  let userExisted = false;

  beforeAll(async () => {
    userExisted = !!(await prisma.user.findUnique({ where: { id: MIKE_USER_ID }, select: { id: true } }));
    if (!userExisted) {
      await prisma.user.create({ data: { id: MIKE_USER_ID, email: `hub-home-${Date.now()}@example.test`, name: 'Mike (scratch)', password_hash: 'x', role: 'admin' } });
    }
    before = await prisma.userPreference.findUnique({ where: { user_id: MIKE_USER_ID }, select: { home_view: true } });
    settingsBefore = await prisma.hubSettings.findUnique({ where: { user_id: MIKE_USER_ID }, select: { id: true, home_switched_at: true, home_switched_source: true } });
  });

  afterAll(async () => {
    if (before) await prisma.userPreference.update({ where: { user_id: MIKE_USER_ID }, data: { home_view: before.home_view as never } });
    else await prisma.userPreference.deleteMany({ where: { user_id: MIKE_USER_ID } });
    if (settingsBefore) {
      await prisma.hubSettings.update({ where: { user_id: MIKE_USER_ID }, data: { home_switched_at: settingsBefore.home_switched_at, home_switched_source: settingsBefore.home_switched_source } });
    } else await prisma.hubSettings.deleteMany({ where: { user_id: MIKE_USER_ID } });
    if (!userExisted) await prisma.user.deleteMany({ where: { id: MIKE_USER_ID } });
  });

  it('on: hub is his first screen, with his words and when', async () => {
    const out = await setHubHome(prisma, MIKE_USER_ID, { on: true, source: 'Mike, front session 2026-12-17' }, NOW);
    expect(out).toEqual({ home_view: 'hub', home_switched_at: NOW.toISOString(), home_switched_source: 'Mike, front session 2026-12-17' });
    expect((await prisma.userPreference.findUnique({ where: { user_id: MIKE_USER_ID } }))?.home_view).toBe('hub');
    const s = await prisma.hubSettings.findUnique({ where: { user_id: MIKE_USER_ID } });
    expect(s?.home_switched_at?.toISOString()).toBe(NOW.toISOString());
  });

  it('off: the Quest Board is back and the switch record is cleared', async () => {
    const out = await setHubHome(prisma, MIKE_USER_ID, { on: false, source: 'Mike asked for the old board' }, NOW);
    expect(out).toEqual({ home_view: 'quest', home_switched_at: null, home_switched_source: null });
    expect((await prisma.userPreference.findUnique({ where: { user_id: MIKE_USER_ID } }))?.home_view).toBe('quest');
  });
});
