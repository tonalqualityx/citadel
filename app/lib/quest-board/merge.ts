import type { ItemState } from './types';

/**
 * The set merge (task 95cfe4ed; spec 3.3), pure. The front session sends exactly the list it showed Mike, in the same order;
 * this decides what happens to every card on today's board.
 *
 * - A ref in the list: its position is its index and the given fields overwrite. Its state becomes open unless Mike changed it
 *   after Bast read the board (`state_version > based_on_version`): his tap wins and the state is left alone. A finished card
 *   is never reopened by a set. With no `based_on_version` (a fresh check-in) the list wins.
 * - An open or not_today card not in the list is dropped (recorded, never deleted), except a rule emergency, which a set never
 *   drops, and a card Mike changed or added after Bast read the board (the same "his tap wins" rule).
 * - Finished, tomorrow and dropped cards not in the list stay as they are.
 * - Positions are rewritten dense: the list first, in its order, then every other card by its old position.
 *
 * `opts.keep` replaces the version test for a writer that read no board (the morning run, spec priority-rework 8.6): a card it
 * returns true for is Mike's and is left as he set it; every other card follows the list.
 */

export interface MergeExisting {
  id: string;
  ref_key: string;
  state: ItemState | string;
  state_version: number;
  added_by: string;
  position: number;
  emergency_at: Date | null;
}

export interface MergeListItem {
  ref: string;
  emergency?: boolean;
}

export interface MergeUpdate {
  id: string;
  ref_key: string;
  position: number;
  /** True when the card is in the list, so the writer's fields overwrite. */
  in_list: boolean;
  /** The new state, or null to leave it. */
  state: ItemState | null;
  /** Flag it an emergency now. */
  flag_emergency: boolean;
}

export interface MergeCreate {
  ref: string;
  index: number;
  position: number;
  flag_emergency: boolean;
}

export interface MergePlan {
  updates: MergeUpdate[];
  creates: MergeCreate[];
  dropped: string[];
  added: string[];
  reopened: string[];
  kept_by_mike: string[];
  before: string[];
  after: string[];
}

function changedAfterRead(item: MergeExisting, basedOn: number | undefined): boolean {
  return basedOn !== undefined && item.state_version > basedOn;
}

export interface MergeOptions {
  keep?: (item: MergeExisting) => boolean;
}

export function planSet(existing: readonly MergeExisting[], list: readonly MergeListItem[], basedOn: number | undefined, opts: MergeOptions = {}): MergePlan {
  const kept = (e: MergeExisting) => (opts.keep ? opts.keep(e) : changedAfterRead(e, basedOn));
  const byRef = new Map(existing.map((e) => [e.ref_key, e]));
  const listRefs = new Set(list.map((l) => l.ref));
  const before = existing
    .filter((e) => e.state === 'open' || e.state === 'not_today')
    .sort((a, b) => a.position - b.position)
    .map((e) => e.ref_key);

  const updates: MergeUpdate[] = [];
  const creates: MergeCreate[] = [];
  const dropped: string[] = [];
  const added: string[] = [];
  const reopened: string[] = [];
  const keptByMike: string[] = [];

  list.forEach((l, index) => {
    const e = byRef.get(l.ref);
    if (!e) {
      creates.push({ ref: l.ref, index, position: index, flag_emergency: l.emergency === true });
      added.push(l.ref);
      return;
    }
    let state: ItemState | null = null;
    if (e.state !== 'finished') {
      if (kept(e)) keptByMike.push(e.ref_key);
      else if (e.state !== 'open') {
        state = 'open';
        reopened.push(e.ref_key);
      }
    }
    updates.push({ id: e.id, ref_key: e.ref_key, position: index, in_list: true, state, flag_emergency: l.emergency === true && e.emergency_at === null && e.state !== 'finished' });
  });

  let next = list.length;
  const rest = existing.filter((e) => !listRefs.has(e.ref_key)).sort((a, b) => a.position - b.position);
  for (const e of rest) {
    let state: ItemState | null = null;
    if ((e.state === 'open' || e.state === 'not_today') && e.added_by !== 'rule') {
      if (kept(e)) keptByMike.push(e.ref_key);
      else {
        state = 'dropped';
        dropped.push(e.ref_key);
      }
    }
    updates.push({ id: e.id, ref_key: e.ref_key, position: next, in_list: false, state, flag_emergency: false });
    next += 1;
  }

  const finalState = new Map<string, string>();
  for (const e of existing) finalState.set(e.ref_key, e.state);
  for (const u of updates) if (u.state) finalState.set(u.ref_key, u.state);
  for (const c of creates) finalState.set(c.ref, 'open');
  const positions = new Map<string, number>([...updates.map((u) => [u.ref_key, u.position] as const), ...creates.map((c) => [c.ref, c.position] as const)]);
  const after = [...finalState.entries()]
    .filter(([, s]) => s === 'open' || s === 'not_today')
    .map(([ref]) => ref)
    .sort((a, b) => (positions.get(a) ?? 0) - (positions.get(b) ?? 0));

  return { updates, creates, dropped, added, reopened, kept_by_mike: keptByMike, before, after };
}
