import { describe, it, expect } from 'vitest';
import {
  CELEBRATION_CHANCE,
  finisherFor,
  pickFlourishes,
  stableHash,
  weightedPick,
  withoutRecent,
  type Pickable,
} from '../pool/pick';

/** A seeded random (mulberry32) so the picks are repeatable. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};
const mk = (n: number, prefix = 'f', extra: Partial<Pickable> = {}): Pickable[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i).padStart(2, '0')}`, weight: 1, last_picked_at: null, ...extra }));

describe('weightedPick', () => {
  it('returns null on an empty list', () => {
    expect(weightedPick([], Math.random)).toBeNull();
  });

  it('respects weight: a weight 5 entry comes up about five times as often as a weight 1', () => {
    const list = [{ id: 'a', weight: 5 }, { id: 'b', weight: 1 }];
    const rnd = seeded(7);
    let a = 0;
    for (let i = 0; i < 6000; i++) if (weightedPick(list, rnd)!.id === 'a') a++;
    expect(a / 6000).toBeGreaterThan(0.78);
    expect(a / 6000).toBeLessThan(0.88);
  });

  it('a random of exactly 1 still lands on the last entry', () => {
    expect(weightedPick(mk(3), () => 1)!.id).toBe('f02');
  });
});

describe('withoutRecent', () => {
  it('leaves a pool of 10 or fewer alone', () => {
    const list = mk(10).map((e, i) => ({ ...e, last_picked_at: new Date(2026, 10, 1, i) }));
    expect(withoutRecent(list)).toHaveLength(10);
  });

  it('skips the 5 most recently picked when more than 10 are active', () => {
    const list = mk(12).map((e, i) => ({ ...e, last_picked_at: i < 7 ? new Date(Date.UTC(2026, 10, 1, i)) : null }));
    const left = withoutRecent(list).map((e) => e.id);
    expect(left).toHaveLength(7);
    for (const id of ['f02', 'f03', 'f04', 'f05', 'f06']) expect(left).not.toContain(id);
    expect(left).toContain('f00');
    expect(left).toContain('f11');
  });

  it('reads ISO strings as well as dates', () => {
    const list = mk(11).map((e, i) => ({ ...e, last_picked_at: i === 3 ? '2026-11-29T10:00:00.000Z' : null }));
    expect(withoutRecent(list).map((e) => e.id)).not.toContain('f03');
  });
});

describe('pickFlourishes', () => {
  const pool = { finishers: mk(4, 'f'), cardCelebrations: mk(4, 'c'), clearedCelebrations: mk(2, 'b') };

  it('finish always returns a finisher; a celebration only when the roll is under the chance', () => {
    const yes = pickFlourishes('finish', pool, seq(0.1, CELEBRATION_CHANCE - 0.01, 0.5));
    expect(yes.finisher?.id).toMatch(/^f/);
    expect(yes.celebration?.id).toMatch(/^c/);
    const no = pickFlourishes('finish', pool, seq(0.1, CELEBRATION_CHANCE, 0.5));
    expect(no.finisher).not.toBeNull();
    expect(no.celebration).toBeNull();
  });

  it('not every finish celebrates: about 35 in 100 over many picks', () => {
    const rnd = seeded(42);
    let n = 0;
    for (let i = 0; i < 5000; i++) if (pickFlourishes('finish', pool, rnd).celebration) n++;
    expect(n / 5000).toBeGreaterThan(0.31);
    expect(n / 5000).toBeLessThan(0.39);
  });

  it('board_cleared returns no finisher and always a board cleared celebration', () => {
    const rnd = seeded(3);
    for (let i = 0; i < 50; i++) {
      const r = pickFlourishes('board_cleared', pool, rnd);
      expect(r.finisher).toBeNull();
      expect(r.celebration?.id).toMatch(/^b/);
    }
  });

  it('an empty pool gives nulls, never a throw', () => {
    expect(pickFlourishes('finish', { finishers: [], cardCelebrations: [], clearedCelebrations: [] }, () => 0)).toEqual({ finisher: null, celebration: null });
    expect(pickFlourishes('board_cleared', { finishers: [], cardCelebrations: [], clearedCelebrations: [] }, () => 0)).toEqual({ finisher: null, celebration: null });
  });

  it('is repeatable with the same seed', () => {
    const run = () => {
      const rnd = seeded(9);
      return Array.from({ length: 20 }, () => {
        const r = pickFlourishes('finish', pool, rnd);
        return [r.finisher?.id ?? null, r.celebration?.id ?? null];
      });
    };
    expect(run()).toEqual(run());
  });
});

describe('finisherFor', () => {
  const list = mk(7, 'z').map((e) => ({ ...e, active: true }));

  it('is stable for the same item and list, whatever the list order', () => {
    const shuffled = [...list].reverse();
    for (const item of ['item-1', 'item-2', '0b1c', 'a'.repeat(40)]) {
      expect(finisherFor(item, list)?.id).toBe(finisherFor(item, shuffled)?.id);
      expect(finisherFor(item, list)?.id).toBe(finisherFor(item, list)?.id);
    }
  });

  it('spreads items over the list and skips inactive entries', () => {
    const ids = new Set(Array.from({ length: 200 }, (_, i) => finisherFor(`item-${i}`, list)!.id));
    expect(ids.size).toBe(7);
    const withOff = [...list, { id: 'zz-off', weight: 1, active: false }];
    for (let i = 0; i < 100; i++) expect(finisherFor(`item-${i}`, withOff)!.id).not.toBe('zz-off');
  });

  it('returns null with no active finisher', () => {
    expect(finisherFor('item', [])).toBeNull();
  });

  it('stableHash is FNV-1a 32 bit', () => {
    expect(stableHash('')).toBe(0x811c9dc5);
    expect(stableHash('a')).toBe(0xe40c292c);
  });
});
