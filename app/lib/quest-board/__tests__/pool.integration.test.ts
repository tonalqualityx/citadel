/**
 * The Quest Board pool against a scratch Postgres (task 792d7a14): the migration's table, the unique hash that blocks repeats,
 * the seed loading in one call and skipping on a rerun, a pick that bumps its counters, and switching an entry off.
 * Skips unless DATABASE_URL names the scratch database.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import seed from '../pool/seed.json';
import { addEntries, listPool, patchEntry, pickForEvent } from '../pool/service';

const BAST = { userId: BAST_USER_ID, lane: 'bast' };

describe.skipIf(!SCRATCH)('Quest Board pool (real database)', () => {
  beforeAll(async () => {
    await prisma.questFlourish.deleteMany({});
  });
  afterAll(async () => {
    await prisma.questFlourish.deleteMany({});
  });

  it('loads the seed in one call, and a rerun skips every entry as a repeat', async () => {
    const entries = (seed as { entries: unknown[] }).entries;
    const first = await addEntries(BAST, 'bast', entries);
    expect(first.skipped).toEqual([]);
    expect(first.added).toHaveLength(entries.length);
    const again = await addEntries(BAST, 'bast', entries);
    expect(again.added).toEqual([]);
    expect(again.skipped.every((s) => s.reason === 'repeat')).toBe(true);
    expect(await prisma.questFlourish.count()).toBe(entries.length);
  });

  it('a pick returns real rows and bumps their counters', async () => {
    const r = await pickForEvent('finish', () => 0.1);
    expect(r.finisher?.kind).toBe('finisher');
    expect(r.celebration?.scope).toBe('card');
    const row = await prisma.questFlourish.findUnique({ where: { id: r.finisher!.id } });
    expect(row!.times_picked).toBe(1);
    expect(row!.last_picked_at).not.toBeNull();
    const cleared = await pickForEvent('board_cleared', () => 0.5);
    expect(cleared.finisher).toBeNull();
    expect(cleared.celebration?.scope).toBe('board_cleared');
  });

  it('an entry switched off leaves the active list and stays in the table', async () => {
    const { entries } = await listPool({ kind: 'celebration', scope: 'board_cleared' });
    const target = entries[0];
    await patchEntry(target.id, { active: false });
    expect((await listPool({ kind: 'celebration', scope: 'board_cleared' })).entries.map((e) => e.id)).not.toContain(target.id);
    expect((await listPool({ kind: 'celebration', scope: 'board_cleared', include_inactive: true })).entries.map((e) => e.id)).toContain(target.id);
  });
});
