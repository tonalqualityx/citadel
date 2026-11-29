import type { QuestSlot } from './types';

/**
 * The board's display order (task 95cfe4ed; spec 3.1), pure. Screens never re-sort.
 *   1. emergency: open items flagged an emergency and not cleared, oldest flag first
 *   2. open:      open items by Bast's position
 *   3. later:     not_today items, in the order they were sent there
 *   4. finished:  finished items, oldest finish first ("finished cards move to the end")
 * tomorrow and dropped items are off today's board and are not returned.
 */

export interface OrderableItem {
  id: string;
  state: string;
  position: number;
  emergency_at: Date | null;
  emergency_outcome: string | null;
  state_at: Date | null;
}

export function isOpenEmergency(item: Pick<OrderableItem, 'state' | 'emergency_at' | 'emergency_outcome'>): boolean {
  return item.state === 'open' && item.emergency_at !== null && item.emergency_outcome === null;
}

export function slotOf(item: OrderableItem): QuestSlot | null {
  if (item.state === 'open') return isOpenEmergency(item) ? 'emergency' : 'open';
  if (item.state === 'not_today') return 'later';
  if (item.state === 'finished') return 'finished';
  return null;
}

const SLOT_RANK: Record<QuestSlot, number> = { emergency: 0, open: 1, later: 2, finished: 3 };

function time(d: Date | null): number {
  return d ? d.getTime() : 0;
}

export function orderItems<T extends OrderableItem>(items: readonly T[]): { item: T; slot: QuestSlot }[] {
  const shown = items.flatMap((item) => {
    const slot = slotOf(item);
    return slot ? [{ item, slot }] : [];
  });
  return shown.sort((a, b) => {
    const r = SLOT_RANK[a.slot] - SLOT_RANK[b.slot];
    if (r !== 0) return r;
    let c = 0;
    if (a.slot === 'emergency') c = time(a.item.emergency_at) - time(b.item.emergency_at);
    else if (a.slot === 'open') c = a.item.position - b.item.position;
    else c = time(a.item.state_at) - time(b.item.state_at);
    if (c !== 0) return c;
    return a.item.position - b.item.position || a.item.id.localeCompare(b.item.id);
  });
}
