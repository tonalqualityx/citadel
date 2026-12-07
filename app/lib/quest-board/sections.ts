import { groupLabel, type GroupKey } from '@/lib/priority/copy';
import type { QuestSection, QuestSlot } from './types';

/**
 * The board's headed sections (spec ~/Documents/projects/priority-rework/spec.md 8.6; task 67eb8b4b), pure. When the morning
 * run placed today's cards, the board shows its groups as sections in the run's order: Needs you now, New since this morning,
 * Today, Quick ones, then anything no run placed (Mike's own adds, chat adds). An emergency no run placed joins Needs you now.
 * Inside a section the board's own order holds (emergencies, open by position, later, finished). With no run card on the
 * board there are no sections and the screen shows one row, as before.
 */

export const SECTION_ORDER: readonly QuestSection['key'][] = ['now', 'new', 'today', 'quick', 'other'];
export const OTHER_SECTION_LABEL = 'Also on your board';

const GROUP_KEYS = new Set<string>(['now', 'today', 'quick', 'new']);

export function isGroupKey(v: unknown): v is GroupKey {
  return typeof v === 'string' && GROUP_KEYS.has(v);
}

export function boardSections(cards: readonly { id: string; slot: QuestSlot; group: GroupKey | null }[]): QuestSection[] | null {
  if (!cards.some((c) => c.group !== null)) return null;
  const by = new Map<QuestSection['key'], string[]>();
  for (const c of cards) {
    const key: QuestSection['key'] = c.group ?? (c.slot === 'emergency' ? 'now' : 'other');
    const list = by.get(key) ?? [];
    list.push(c.id);
    by.set(key, list);
  }
  return SECTION_ORDER.flatMap((key) => {
    const ids = by.get(key);
    if (!ids?.length) return [];
    return [{ key, label: key === 'other' ? OTHER_SECTION_LABEL : groupLabel(key), item_ids: ids }];
  });
}
