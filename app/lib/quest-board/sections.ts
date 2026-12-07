import { groupLabel, type GroupKey } from '@/lib/priority/copy';
import type { QuestSection, QuestSlot } from './types';

/**
 * The board's headed sections (spec ~/Documents/projects/priority-rework/spec.md 8.6; task 67eb8b4b), pure. When the morning
 * run placed today's cards, the board shows its groups as sections in the run's order: Needs you now, New since this morning,
 * Today, Quick ones, then anything no run placed (Mike's own adds, chat adds). With no run card on the board there are no
 * sections and the screen shows one row, as before.
 *
 * - A card's section is its run group. An open emergency (a rule emergency, or one Mike flagged) is shown in Needs you now
 *   whatever its group, after the run's own crises; its stored group is kept.
 * - Inside a section the run's order holds: open cards by board position (the order the run wrote, so two crises read as the
 *   message lists them, not by when each was flagged), then later and finished cards in the board's order.
 */

export const SECTION_ORDER: readonly QuestSection['key'][] = ['now', 'new', 'today', 'quick', 'other'];
export const OTHER_SECTION_LABEL = 'Also on your board';

const GROUP_KEYS = new Set<string>(['now', 'today', 'quick', 'new']);

export function isGroupKey(v: unknown): v is GroupKey {
  return typeof v === 'string' && GROUP_KEYS.has(v);
}

export interface SectionCard {
  id: string;
  slot: QuestSlot;
  group: GroupKey | null;
  /** The card's board position (the run writes its order here). */
  position: number;
}

function sectionOf(c: SectionCard): QuestSection['key'] {
  if (c.slot === 'emergency') return 'now';
  return c.group ?? 'other';
}

/** Inside a section: the run's own open cards by position, then emergencies from elsewhere, then the rest, each in board order. */
function band(c: SectionCard, key: QuestSection['key']): number {
  const open = c.slot === 'open' || c.slot === 'emergency';
  if (open && c.group === key) return 0;
  if (open) return 1;
  return 2;
}

export function boardSections(cards: readonly SectionCard[]): QuestSection[] | null {
  if (!cards.some((c) => c.group !== null)) return null;
  const by = new Map<QuestSection['key'], { c: SectionCard; i: number }[]>();
  cards.forEach((c, i) => {
    const key = sectionOf(c);
    const list = by.get(key) ?? [];
    list.push({ c, i });
    by.set(key, list);
  });
  return SECTION_ORDER.flatMap((key) => {
    const list = by.get(key);
    if (!list?.length) return [];
    const sorted = [...list].sort((a, b) => {
      const ba = band(a.c, key);
      const bb = band(b.c, key);
      if (ba !== bb) return ba - bb;
      if (ba === 0 && a.c.position !== b.c.position) return a.c.position - b.c.position;
      return a.i - b.i;
    });
    return [{ key, label: key === 'other' ? OTHER_SECTION_LABEL : groupLabel(key), item_ids: sorted.map((x) => x.c.id) }];
  });
}

/** The board's cards in section order, so card numbers and the strip run through the sections in the order shown. */
export function orderBySections<T extends { id: string }>(items: readonly T[], sections: readonly QuestSection[]): T[] {
  const byId = new Map(items.map((c) => [c.id, c]));
  const out = sections.flatMap((s) => s.item_ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])));
  const placed = new Set(out.map((c) => c.id));
  return [...out, ...items.filter((c) => !placed.has(c.id))];
}
