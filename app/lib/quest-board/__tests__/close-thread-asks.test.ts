import { describe, it, expect } from 'vitest';
import { closeThreadAsksForFinish, type ThreadAskDb } from '../close-thread-asks';

const NOW = new Date('2026-12-14T16:00:00Z');
const REF = 'thread:mike@whoismikedion.com:1a2507fda934e185';

function fake(rows: { id: string; task: { tags: string[] } | null }[]) {
  const updates: unknown[] = [];
  const finds: unknown[] = [];
  const db = {
    emailAsk: {
      findMany: async (a: unknown) => { finds.push(a); return rows; },
      updateMany: async (a: unknown) => { updates.push(a); return { count: rows.length }; },
    },
  } as unknown as ThreadAskDb;
  return { db, updates, finds };
}

describe('closeThreadAsksForFinish', () => {
  it('closes the open asks on the thread as Mike\'s (the Ashlei insurance thread)', async () => {
    const f = fake([{ id: 'bf01fbac', task: null }]);
    const ids = await closeThreadAsksForFinish(f.db, REF, NOW);
    expect(ids).toEqual(['bf01fbac']);
    expect(f.finds[0]).toMatchObject({ where: { account: 'mike@whoismikedion.com', state: 'open' } });
    expect(f.updates[0]).toMatchObject({
      where: { id: { in: ['bf01fbac'] }, state: 'open' },
      data: { state: 'handled', closed_reason: 'mike', closed_by: 'mike', closed_at: NOW },
    });
  });

  it('leaves a security task\'s ask open', async () => {
    const f = fake([{ id: 'a', task: { tags: ['security'] } }, { id: 'b', task: { tags: [] } }]);
    expect(await closeThreadAsksForFinish(f.db, REF, NOW)).toEqual(['b']);
  });

  it('writes nothing when no ask is open', async () => {
    const f = fake([]);
    expect(await closeThreadAsksForFinish(f.db, REF, NOW)).toEqual([]);
    expect(f.updates).toEqual([]);
  });

  it('ignores a card that is not an email thread', async () => {
    const f = fake([{ id: 'x', task: null }]);
    expect(await closeThreadAsksForFinish(f.db, 'task:0e8a5a4c-0a1b-4c1d-8e2f-123456789abc', NOW)).toEqual([]);
    expect(f.finds).toEqual([]);
  });
});
