/**
 * Quest Board pool picks (task 792d7a14; spec 3.12). Pure, with an injected random source, so the
 * rules are tested with a seeded random. Browser safe: the screen imports finisherFor from here.
 *
 * - finish: always one finisher, weighted by weight, skipping the 5 most recently picked when more
 *   than 10 are active. A card celebration with chance CELEBRATION_CHANCE, else none. Not every
 *   finish gets a celebration (Mike, 2026-11-28).
 * - board_cleared: no finisher; always one board_cleared celebration (the bigger one).
 * The same recent-skip applies to celebrations, so a line does not come round twice in a row.
 */

export const CELEBRATION_CHANCE = 0.35;
export const RECENT_SKIP = 5;
export const RECENT_SKIP_MIN_ACTIVE = 10;

export type PickEvent = 'finish' | 'board_cleared';
export type RandomSource = () => number;

export interface Pickable {
  id: string;
  weight: number;
  last_picked_at?: Date | string | null;
}

export interface PoolForPick<T extends Pickable> {
  finishers: T[];
  cardCelebrations: T[];
  clearedCelebrations: T[];
}

export interface PickResult<T> {
  finisher: T | null;
  celebration: T | null;
}

function pickedAt(e: Pickable): number {
  if (!e.last_picked_at) return 0;
  const t = typeof e.last_picked_at === 'string' ? Date.parse(e.last_picked_at) : e.last_picked_at.getTime();
  return Number.isFinite(t) ? t : 0;
}

/** Drop the most recently picked entries when the pool is big enough that skipping them still leaves a real choice. */
export function withoutRecent<T extends Pickable>(entries: T[]): T[] {
  if (entries.length <= RECENT_SKIP_MIN_ACTIVE) return entries;
  const recent = new Set(
    entries
      .filter((e) => pickedAt(e) > 0)
      .sort((a, b) => pickedAt(b) - pickedAt(a) || (a.id < b.id ? -1 : 1))
      .slice(0, RECENT_SKIP)
      .map((e) => e.id),
  );
  return entries.filter((e) => !recent.has(e.id));
}

/** Weighted random choice; a weight below 1 counts as 1. Null on an empty list. */
export function weightedPick<T extends Pickable>(entries: T[], random: RandomSource): T | null {
  if (entries.length === 0) return null;
  const weights = entries.map((e) => Math.max(1, Math.floor(e.weight || 1)));
  const total = weights.reduce((s, w) => s + w, 0);
  let r = Math.min(Math.max(random(), 0), 0.999999999) * total;
  for (let i = 0; i < entries.length; i++) {
    r -= weights[i];
    if (r < 0) return entries[i];
  }
  return entries[entries.length - 1];
}

export function pickFlourishes<T extends Pickable>(event: PickEvent, pool: PoolForPick<T>, random: RandomSource = Math.random): PickResult<T> {
  if (event === 'board_cleared') {
    return { finisher: null, celebration: weightedPick(withoutRecent(pool.clearedCelebrations), random) };
  }
  const finisher = weightedPick(withoutRecent(pool.finishers), random);
  const celebrate = random() < CELEBRATION_CHANCE;
  const celebration = celebrate ? weightedPick(withoutRecent(pool.cardCelebrations), random) : null;
  return { finisher, celebration };
}

/** FNV-1a 32 bit over the string's UTF-16 code units: a stable hash the browser and the server agree on. */
export function stableHash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The finisher shown on a card finished somewhere else (no stored finisher_id): a stable pick by the
 * item id over the active finishers sorted by id. Same card, same list, same finisher. No write.
 */
export function finisherFor<T extends { id: string; active?: boolean }>(itemId: string, activeFinishers: T[]): T | null {
  const list = activeFinishers.filter((f) => f.active !== false).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (list.length === 0) return null;
  return list[stableHash(itemId) % list.length];
}
