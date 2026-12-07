/**
 * The publish seam (spec ~/Documents/projects/priority-rework/spec.md 4.4 and 8.6; task 67eb8b4b). The morning run writes
 * today's Quest Board, so the dashboard shows the same groups, in the same order, as the 5am message rendered from that run.
 * Nothing else writes the board from a run.
 *
 * - One card per unit in `now`, `today`, `quick` order (then `new`, which a morning run never holds), each unit in its group's
 *   order. The card's ref is the unit's move ref; label the line title plus the move; reason the still and waits words;
 *   ask kind and minutes the move's; `group_key`, `unit_key`, `run_id` and the line's display facts beside them.
 * - Mike's taps keep winning: a card he added, flagged or changed, or one added from his chat today, is left as he set it.
 *   Every other card not in the run (a carried card, an earlier run's card) is dropped, recorded as dropped by the rule. A
 *   rule emergency is never dropped (the merge's own rule). Groups last one day.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { setBoard, type RunFields, type Writer } from '@/lib/quest-board/service';
import type { QuestSetItem } from '@/lib/quest-board/schemas';
import type { MergeExisting } from '@/lib/quest-board/merge';
import { parseBoardRef } from '@/lib/quest-board/ref';
import { lineWords } from './copy';
import type { PriorityGroupKey, RankedUnit } from './types';
import type { PriorityRunDto } from './run';

export interface PublishResult {
  board: 'written' | 'not_built';
  version?: number;
}

/** The order the board lists the groups in (spec 8.6), the same as the daily message's. */
export const BOARD_GROUP_ORDER: readonly PriorityGroupKey[] = ['now', 'today', 'quick', 'new'];

const LABEL_MAX = 300;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cut(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

function uuidOrUndefined(v: string | null | undefined): string | undefined {
  return v && UUID_RE.test(v) ? v.toLowerCase() : undefined;
}

/** "Stronghold: Look over the staged site", or the move alone when it already names the title. */
export function cardLabel(unit: RankedUnit): string {
  const w = lineWords(unit.line);
  const head = !w.move ? w.title : w.title && !w.move.toLowerCase().includes(w.title.toLowerCase()) ? `${w.title}: ${w.move}` : w.move;
  return cut(head || w.title || 'Untitled', LABEL_MAX);
}

/** "Still 12 days. Waits on Kue", leaving out "Waits on you" (every card on his board waits on him). */
export function cardReason(unit: RankedUnit): string | undefined {
  const w = lineWords(unit.line);
  const parts = [w.still, w.waits === 'Waits on you' ? '' : w.waits].filter((p) => p);
  return parts.length ? cut(parts.join('. '), LABEL_MAX) : undefined;
}

export interface BoardList {
  items: QuestSetItem[];
  fields: Map<string, RunFields>;
  /** The groups as the board will show them: group keys in board order, the unit keys it placed in each. */
  groups: { key: PriorityGroupKey; unit_keys: string[] }[];
}

/** The board list a run writes (pure). A unit with no move, an unreadable ref or a ref already placed is left out. */
export function boardListFromRun(run: Pick<PriorityRunDto, 'id' | 'units' | 'groups'>): BoardList {
  const units = new Map(run.units.map((u) => [u.line.unit_key, u]));
  const byKey = new Map(run.groups.map((g) => [g.key, g]));
  const items: QuestSetItem[] = [];
  const fields = new Map<string, RunFields>();
  const groups: BoardList['groups'] = [];
  const placedUnits = new Set<string>();
  for (const key of BOARD_GROUP_ORDER) {
    const g = byKey.get(key);
    if (!g) continue;
    const placed: string[] = [];
    for (const unitKey of g.unit_keys) {
      const unit = units.get(unitKey);
      const move = unit?.line.move;
      if (!unit || !move || placedUnits.has(unitKey) || fields.has(move.ref) || !parseBoardRef(move.ref)) continue;
      placedUnits.add(unitKey);
      const line = unit.line;
      const item: QuestSetItem = {
        ref: move.ref,
        label: cardLabel(unit),
        ask_kind: move.ask_kind,
        size_minutes: Math.min(480, Math.max(1, Math.round(move.minutes))),
      };
      const reason = cardReason(unit);
      if (reason) item.reason = reason;
      const client = uuidOrUndefined(line.client_id);
      const project = uuidOrUndefined(line.project_id);
      const site = uuidOrUndefined(line.site_id);
      if (client) item.client_id = client;
      if (project) item.project_id = project;
      if (site) item.site_id = site;
      items.push(item);
      fields.set(move.ref, {
        group_key: key,
        unit_key: unitKey,
        run_id: run.id,
        line: { money: line.money, still: line.still, waits_on: line.waits_on, minutes: move.minutes } as unknown as Prisma.InputJsonValue,
      });
      placed.push(unitKey);
    }
    if (placed.length) groups.push({ key, unit_keys: placed });
  }
  return { items, fields, groups };
}

/**
 * A card is Mike's, and the run leaves it as he set it, when he added it, flagged it or changed its state, or when it was
 * added today from his chat (a Bast card no run placed). Carried cards and an earlier run's cards are not.
 */
export function isMikesCard(e: MergeExisting & { state_by?: string | null; emergency_by?: string | null; group_key?: string | null }): boolean {
  if (e.added_by === 'mike' || e.state_by === 'mike' || e.emergency_by === 'mike') return true;
  return e.added_by === 'bast' && !e.group_key;
}

export async function publishMorningRun(db: PrismaClient, run: PriorityRunDto): Promise<PublishResult> {
  if (run.kind !== 'morning') return { board: 'not_built' };
  const list = boardListFromRun(run);
  const writer: Writer = { ownerId: run.owner_user_id, actor: 'bast', lane: 'priority', setBy: 'priority' };
  const board = await setBoard(db, writer, { items: list.items }, new Date(run.built_at), {
    keep: isMikesCard,
    dropBy: 'rule',
    runFields: list.fields,
    quietReasons: true,
  });
  return { board: 'written', version: board.version };
}
