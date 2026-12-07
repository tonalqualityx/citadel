/**
 * The one ranking (spec ~/Documents/projects/priority-rework/spec.md 7; task 6f6fe575): each unit gets the best rung among
 * its members after the age lifts (7.4), its tier moves it one rung from rung 3 down (7.3), and units on the same place
 * sort by 7.6. Never the old ordering (lib/home/score.ts, selectHome, Project.next_step_*).
 *
 * Pure: takes `now`, never reads the clock or the database.
 */
import { businessDaysLate } from '@/lib/waits/business-days';
import { effectiveTier, type TierHolder } from './tier';
import { classifyItem, isInternalItem, isSecurityItem, type Classification } from './classify';
import {
  RUNGS,
  rungIndex,
  NOW_RUNGS,
  TIER_MOVE_FROM,
  SMALL_ASK_MAX_MINUTES,
  SMALL_ASK_FIRST_LIFT_DAYS,
  SMALL_ASK_SECOND_LIFT_DAYS,
  SECURITY_LIFT_DAYS,
  STALLED_BUSINESS_DAYS,
} from './rules';
import type { ItemOrder, PoolItem, PriorityLine, RankFacts, RankedUnit, RungId, TierValue } from './types';

const BIG = Number.MAX_SAFE_INTEGER;

export interface RankedItem {
  item: PoolItem;
  rung: RungId;
  /** Rung index after the age lifts of spec 7.4 (before the unit's tier move). */
  index: number;
  why: string[];
}

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

function holder(h: { tier: number | null; tier_reviewed_at: string | null } | undefined | null): TierHolder | null {
  return h ? { tier: h.tier, tier_reviewed_at: h.tier_reviewed_at } : null;
}

/** Business days an item has been still: since the person started waiting, else since it was made. */
function businessDaysStill(item: PoolItem, now: Date): number {
  const since = time(item.waiting_since ?? item.created_at);
  return since === null ? 0 : businessDaysLate(new Date(since), now);
}

/** The item's rung, then the age lifts of spec 7.4: only a small content ask and non-urgent client security climb. */
export function rankItem(item: PoolItem, facts: RankFacts, now: Date, emails: ReadonlySet<string>): RankedItem {
  const project = item.project_id ? (facts.projects[item.project_id] ?? null) : null;
  const c: Classification = classifyItem(item, { now, project, upcoming_meeting_emails: emails });
  let index = rungIndex(c.rung);
  const why = [`${c.rung}: ${c.reason}`];
  if (c.rung === 'client_waiting' && item.minutes <= SMALL_ASK_MAX_MINUTES) {
    const days = businessDaysStill(item, now);
    const lift = days >= SMALL_ASK_SECOND_LIFT_DAYS ? 2 : days >= SMALL_ASK_FIRST_LIFT_DAYS ? 1 : 0;
    if (lift > 0) {
      index -= lift;
      why.push(`age lift: small ask, ${days} business days`);
    }
  } else if (c.rung === 'maintenance' && isSecurityItem(item)) {
    const days = businessDaysStill(item, now);
    if (days >= SECURITY_LIFT_DAYS) {
      index -= 1;
      why.push(`age lift: non-urgent security, ${days} business days`);
    }
  }
  // An age lift never carries a unit into the crisis rungs.
  index = Math.max(index, rungIndex(TIER_MOVE_FROM));
  if (NOW_RUNGS.includes(c.rung)) index = rungIndex(c.rung);
  return { item, rung: c.rung, index, why };
}

function itemCompare(a: RankedItem, b: RankedItem): number {
  if (a.index !== b.index) return a.index - b.index;
  return tieBreak(a.item, b.item);
}

/** Spec 7.6 steps 3 to 5 for two items: an outside deadline, the person waiting longest, fewer minutes, then the ref. */
function tieBreak(a: PoolItem, b: PoolItem): number {
  const da = time(a.due?.at) ?? BIG;
  const db = time(b.due?.at) ?? BIG;
  if (da !== db) return da - db;
  const wa = time(a.waiting_since) ?? BIG;
  const wb = time(b.waiting_since) ?? BIG;
  if (wa !== wb) return wa - wb;
  if (a.minutes !== b.minutes) return a.minutes - b.minutes;
  return a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0;
}

function emailSet(facts: RankFacts): Set<string> {
  return new Set(facts.upcoming_meeting_emails.map((e) => e.toLowerCase()));
}

/** The order inside a unit (spec 6.3: "the unit's best item by section 7's order inside the unit"), for `buildLines`. */
export function ladderItemOrder(facts: RankFacts, now: Date): ItemOrder {
  const emails = emailSet(facts);
  const memo = new Map<string, RankedItem>();
  const ranked = (item: PoolItem) => {
    let r = memo.get(item.ref);
    if (!r) {
      r = rankItem(item, facts, now, emails);
      memo.set(item.ref, r);
    }
    return r;
  };
  return (a, b) => itemCompare(ranked(a), ranked(b));
}

/** The tier that moves a unit (spec 4.6 and 7.3): null for internal and personal work, and for a lead with no client yet. */
export function unitTier(line: PriorityLine, best: PoolItem, facts: RankFacts): TierValue | null {
  if (isInternalItem(best)) return null;
  const siteId = line.site_id ?? best.site_id;
  const clientId = line.client_id ?? best.client_id ?? (siteId ? (facts.sites[siteId]?.client_id ?? null) : null);
  if (!siteId && !clientId) return null;
  const site = siteId ? facts.sites[siteId] : undefined;
  const client = clientId ? facts.clients[clientId] : undefined;
  if (client?.internal) return null;
  const parent = client?.parent_agency_id ? facts.clients[client.parent_agency_id] : undefined;
  return effectiveTier({ site: holder(site), client: holder(client), parentAgency: holder(parent) }).tier;
}

/** Spec 7.3: from rung 3 down, tier 1 sorts one rung higher and tier 3 one lower; rungs 1 and 2 are never entered or left. */
export function tierShift(index: number, rung: RungId, tier: TierValue | null): number {
  if (NOW_RUNGS.includes(rung) || tier === null || tier === 2) return index;
  const floor = rungIndex(TIER_MOVE_FROM);
  if (index < floor) return index;
  if (tier === 1) return Math.max(floor, index - 1);
  return Math.min(RUNGS.length - 1, index + 1);
}

/**
 * Rank the lines Mike has a move in (spec 7). Lines with no move are not ranked (they never reach his list). Returns every
 * ranked unit in order, with `position` dense from 0.
 */
export function rankUnits(lines: readonly PriorityLine[], facts: RankFacts, now: Date): RankedUnit[] {
  const emails = emailSet(facts);
  const out: Omit<RankedUnit, 'position'>[] = [];
  for (const line of lines) {
    if (!line.move) continue;
    const members = line.members.map((ref) => facts.items[ref]).filter((i): i is PoolItem => !!i);
    if (members.length === 0) continue;
    const ranked = members.map((m) => rankItem(m, facts, now, emails)).sort(itemCompare);
    const best = ranked[0];
    const tier = unitTier(line, best.item, facts);
    const shifted = tierShift(best.index, best.rung, tier);
    const why = [...best.why];
    if (shifted < best.index) why.push(`tier ${tier} lift`);
    if (shifted > best.index) why.push(`tier ${tier} drop`);

    const finishing = best.rung === 'finish_step' || best.rung === 'finish_nudge';
    const stillDays = finishing && line.still.since ? businessDaysLate(new Date(line.still.since), now) : 0;
    const stalled = finishing && stillDays >= STALLED_BUSINESS_DAYS ? 0 : 1;
    if (finishing && stalled === 0) why.push(`stalled ${stillDays} business days`);
    const money = finishing ? -(line.money.amount ?? 0) : 0;
    const due = time(best.item.due?.outside ? best.item.due.at : null) ?? BIG;
    const waiting = time(best.item.waiting_since) ?? BIG;

    out.push({
      line,
      rung: best.rung,
      tier,
      shifted_index: shifted,
      sort_key: [shifted, tier ?? 4, stalled, money, due, waiting, line.move.minutes, line.unit_key],
      why,
    });
  }
  out.sort((a, b) => compareKeys(a.sort_key, b.sort_key));
  return out.map((u, position) => ({ ...u, position }));
}

export function compareKeys(a: readonly (number | string)[], b: readonly (number | string)[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

export function rungName(rung: RungId): string {
  return RUNGS[rungIndex(rung)]?.what ?? rung;
}

export interface BoardItemFact {
  ref_key: string;
  state: string;
  added_by?: string;
  /** The run group that placed the card (spec 3.3). When the board reports it, only an at-once addition (`new`) holds back a lower arrival. */
  group_key?: string | null;
}

export interface RunGroupsFact {
  units: readonly RankedUnit[];
  groups: readonly { key: string; unit_keys: readonly string[] }[];
}

/**
 * The at-once compare (spec 9.3): fresh units whose move is not among the run's group items nor today's board items, and
 * which rank above every unit still open in today's groups (the run's now, today and quick units still in the pool with
 * their board card not finished or dropped, plus the board's open cards that are earlier at-once arrivals). Crisis units
 * never appear: emergencies keep their own path.
 */
export function outranksRun(fresh: readonly RankedUnit[], run: RunGroupsFact, board: readonly BoardItemFact[]): RankedUnit[] {
  const grouped = new Set(run.groups.filter((g) => g.key !== 'new').flatMap((g) => g.unit_keys));
  const runMoveRefs = new Set(run.units.filter((u) => grouped.has(u.line.unit_key)).map((u) => u.line.move?.ref).filter((r): r is string => !!r));
  const boardState = new Map(board.map((b) => [b.ref_key, b.state]));
  const freshByMove = new Map(fresh.filter((u) => u.line.move).map((u) => [u.line.move!.ref, u]));

  const openPositions: number[] = [];
  for (const u of fresh) {
    if (!grouped.has(u.line.unit_key)) continue;
    const ref = u.line.move?.ref;
    const state = ref ? boardState.get(ref) : undefined;
    if (state === undefined || state === 'open') openPositions.push(u.position);
  }
  // Earlier arrivals still open on the board: an open card whose move is a fresh unit outside the run's groups.
  for (const b of board) {
    if (b.state !== 'open' || runMoveRefs.has(b.ref_key)) continue;
    if (b.group_key !== undefined && b.group_key !== 'new') continue;
    const u = freshByMove.get(b.ref_key);
    if (u && !grouped.has(u.line.unit_key)) openPositions.push(u.position);
  }
  const bar = openPositions.length > 0 ? Math.min(...openPositions) : Number.POSITIVE_INFINITY;

  return fresh.filter((u) => {
    const ref = u.line.move?.ref;
    if (!ref || NOW_RUNGS.includes(u.rung)) return false;
    if (runMoveRefs.has(ref) || boardState.has(ref) || grouped.has(u.line.unit_key)) return false;
    return u.position < bar;
  });
}
