/**
 * Runs against a scratch Postgres (task 6f6fe575; spec 3.2 and 9.2): every live read of buildRanking works on the real
 * schema, a run is stored with its groups and counts, and findMorningRun reads it back. Skips unless DATABASE_URL names the
 * scratch database. It removes the runs it makes.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { buildRun, findMorningRun, toRunDto } from '../run';
import { RULESET } from '../rules';

const made: string[] = [];

describe.skipIf(!SCRATCH)('priority runs (real database)', () => {
  afterAll(async () => {
    if (made.length) await prisma.priorityRun.deleteMany({ where: { id: { in: made } } });
  });

  it('builds, stores and reads back a morning run', async () => {
    const owner = await prisma.user.findUnique({ where: { id: MIKE_USER_ID }, select: { id: true } });
    if (!owner) return; // the scratch database has no Mike user to rank for
    const now = new Date();
    const row = await buildRun(prisma, MIKE_USER_ID, 'morning', now);
    made.push(row.id);
    const dto = toRunDto(row);
    expect(dto.ruleset).toBe(RULESET);
    expect(Array.isArray(dto.units)).toBe(true);
    for (const g of dto.groups) expect(['now', 'today', 'quick', 'new']).toContain(g.key);
    expect(dto.groups.flatMap((g) => g.unit_keys).every((k) => dto.units.some((u) => u.line.unit_key === k))).toBe(true);
    expect(typeof dto.counts.moving_without_you).toBe('number');
    const back = await findMorningRun(prisma, MIKE_USER_ID, dto.date);
    expect(back?.id).toBe(row.id);
  });
});
