/**
 * Lines (spec ~/Documents/projects/priority-rework/spec.md, section 6; task 74d489ab). One line per unit: a project, a
 * person, or a single item. Every field comes from the pool's live reads (`loadPool`), never from a stored next step.
 *
 * Pure: takes `now`, never reads the clock or the database.
 */
import { emergencyReasons } from '@/lib/quest-board/rules';
import type { ItemOrder, LineMove, LineWaitsOn, Pool, PoolItem, PriorityLine, UnitKind } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The tags the line reads (spec 6.5). The closer sets both after it read the live draft against the ask (spec 10.5). */
export const DRAFT_READY_TAG = 'draft-ready';
export const DRAFT_INCOMPLETE_TAG = 'draft-incomplete';

const SEND_TITLE_RE = /^send\b/i;
const STATUS_TITLE_RE = /^find out the status\b/i;
const MIKE_PREFIX_RE = /^mike,\s*/i;
const FIND_OUT_RE = /^find out\b[:\s]*/i;

/** The unit an item belongs to (spec 6.1), first match: its project, the person waiting, or the item alone. */
export function unitKeyOf(item: PoolItem): string {
  if (item.project_id) return `project:${item.project_id}`;
  if (item.person) {
    if (item.person.key.startsWith('contact:') || item.person.key.startsWith('email:')) return `person:${item.person.key}`;
    if (item.client_id) return `person:client:${item.client_id}`;
  }
  return `item:${item.ref}`;
}

function unitKindOf(key: string): UnitKind {
  if (key.startsWith('project:')) return 'project';
  if (key.startsWith('person:')) return 'person';
  return 'item';
}

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/**
 * How urgent an item reads before any ranking, lower first: an outage (an incident, or a card the board's emergency
 * rule reads as a site down), then security, then a client, lead or teammate
 * waiting, then an agent waiting, then the rest. A coarse cut of the top of the ladder (spec 7.1: crisis, risk, a person
 * blocked) so a routine card never stands in front of an outage in the same unit.
 */
export function itemUrgency(item: PoolItem): number {
  if (item.source === 'site_incident' || item.facts.incident === true) return 0;
  // The board's own emergency words and tags (lib/quest-board/rules.ts), so a card titled "the live site is down" counts too.
  const reasons = emergencyReasons(item);
  if (reasons.includes('site_down')) return 0;
  if (reasons.includes('security')) return 1;
  const who = item.person?.type;
  if (who === 'contact' || who === 'lead' || who === 'staff') return 2;
  if (who === 'agent') return 3;
  return 4;
}

/**
 * The order inside a unit when the caller gives none: urgency first (`itemUrgency`), then the order of spec 7.6 that does
 * not need a rung: an outside deadline (nearest first), the person waiting longest, fewer minutes, then the ref. The
 * ranking task passes its own order, rung first (spec 6.3: "the unit's best item by section 7's order inside the unit").
 */
export const defaultItemOrder: ItemOrder = (a, b) => {
  const ua = itemUrgency(a);
  const ub = itemUrgency(b);
  if (ua !== ub) return ua - ub;
  const da = time(a.due?.at);
  const db = time(b.due?.at);
  if (da !== db) {
    if (da === null) return 1;
    if (db === null) return -1;
    return da - db;
  }
  const wa = time(a.waiting_since);
  const wb = time(b.waiting_since);
  if (wa !== wb) {
    if (wa === null) return 1;
    if (wb === null) return -1;
    return wa - wb;
  }
  if (a.minutes !== b.minutes) return a.minutes - b.minutes;
  return a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0;
};

/** Mike's own move text: the title with a leading "Mike, " removed (spec 6.3). */
export function moveTitle(title: string): string {
  const t = title.trim().replace(MIKE_PREFIX_RE, '');
  return t.length > 0 ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

export function isSendItem(item: PoolItem): boolean {
  return item.ask_kind === 'send' || SEND_TITLE_RE.test(moveTitle(item.title));
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

/**
 * The move for one item (spec 6.3). A send is "send" only on positive proof the draft answers the ask: the closer's
 * `draft-ready` tag, no open question on the card and no placeholder in its description. A draft the closer found
 * incomplete becomes the missing answer to find out; a draft nobody has checked becomes "check the draft", which is not
 * a real action yet.
 */
export function moveFor(item: PoolItem): LineMove {
  const base = { ref: item.ref, ask_kind: item.ask_kind, minutes: item.minutes, minutes_basis: item.minutes_basis };
  const title = moveTitle(item.title);
  const who = item.person?.name ?? 'the request';

  if (isSendItem(item)) {
    const tags = new Set(item.tags);
    const proven = tags.has(DRAFT_READY_TAG) && item.facts.open_question !== true && item.facts.placeholder !== true;
    if (proven) return { ...base, ask_kind: 'send', text: SEND_TITLE_RE.test(title) ? title : 'Send the draft', real_action: true };
    if (tags.has(DRAFT_INCOMPLETE_TAG)) {
      const missing = str(item.facts.missing_answer);
      const rest = missing ? missing.replace(FIND_OUT_RE, '').replace(/[.\s]+$/, '') : null;
      const text = rest ? `Find out: ${rest.charAt(0).toLowerCase()}${rest.slice(1)}` : `Find out what the draft for ${who} is missing`;
      return { ...base, ask_kind: 'do', text, real_action: true };
    }
    return { ...base, ask_kind: 'review', text: `Check the draft answers ${who}`, real_action: false };
  }

  if (STATUS_TITLE_RE.test(title)) {
    const action = str(item.facts.named_action);
    if (action) return { ...base, ask_kind: 'do', text: moveTitle(action), real_action: true };
  }

  return { ...base, text: title, real_action: true };
}

function daysBetween(fromIso: string | null, now: Date): number | null {
  const t = time(fromIso);
  if (t === null) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / DAY_MS));
}

function oldest(isos: (string | null)[]): string | null {
  let best: string | null = null;
  let bestT = Infinity;
  for (const iso of isos) {
    const t = time(iso);
    if (t !== null && t < bestT) {
      bestT = t;
      best = iso;
    }
  }
  return best;
}

function sameOrNull<T>(values: (T | null)[]): T | null {
  const set = new Set(values.filter((v): v is T => v !== null));
  return set.size === 1 ? [...set][0] : null;
}

export interface BuildLinesOptions {
  /** The order inside a unit, best first. Defaults to `defaultItemOrder`. */
  order?: ItemOrder;
}

/**
 * One line per unit (spec 6). Every unit with a pool item gets a line with Mike's move; a project in `pool.projects`
 * with no item of his gets a line with `move: null` (the re-cut check reads those, spec 9.1). Lines come out in unit
 * key order; ranking them is the ranking task's job (spec 7).
 */
export function buildLines(pool: Pool, now: Date, opts: BuildLinesOptions = {}): PriorityLine[] {
  const order = opts.order ?? defaultItemOrder;
  const units = new Map<string, PoolItem[]>();
  for (const item of pool.items) {
    const key = unitKeyOf(item);
    const list = units.get(key) ?? [];
    list.push(item);
    units.set(key, list);
  }
  for (const id of Object.keys(pool.projects)) {
    const key = `project:${id}`;
    if (!units.has(key)) units.set(key, []);
  }

  const lines: PriorityLine[] = [];
  for (const [key, unsorted] of units) {
    const members = [...unsorted].sort(order);
    const kind = unitKindOf(key);
    const best = members[0] ?? null;
    const move = best ? moveFor(best) : null;
    const project = kind === 'project' ? (pool.projects[key.slice('project:'.length)] ?? null) : null;

    let title: string;
    if (project) title = project.name;
    else if (kind === 'person' && key.startsWith('person:client:')) title = str(best?.facts.client_name) ?? best?.person?.name ?? 'A client';
    else if (kind === 'person') title = best?.person?.name ?? 'Someone';
    else title = best ? moveTitle(best.title) : key;

    const waitingSince = oldest(members.map((m) => m.waiting_since));

    let still: PriorityLine['still'];
    if (kind === 'project') {
      const since = project?.last_movement_at ?? null;
      still = { since, days: daysBetween(since, now), basis: 'movement' };
    } else if (waitingSince) {
      still = { since: waitingSince, days: daysBetween(waitingSince, now), basis: 'waiting_since' };
    } else {
      const since = oldest(members.map((m) => m.created_at));
      still = { since, days: daysBetween(since, now), basis: 'created' };
    }

    let waits_on: LineWaitsOn;
    if (move && best) waits_on = { who: 'mike', name: null, since: best.waiting_since ?? best.created_at };
    else if (project) waits_on = project.waits_on;
    else waits_on = { who: 'nobody', name: null, since: null };

    let money: PriorityLine['money'];
    if (project) money = project.money;
    else {
      const invoices = new Map<string, number>();
      for (const m of members) {
        const owed = pool.item_money[m.ref];
        if (owed) invoices.set(owed.invoice_id, owed.amount);
      }
      money = invoices.size > 0
        ? { amount: [...invoices.values()].reduce((s, n) => s + n, 0), basis: 'unpaid_invoice', at_finish: false }
        : { amount: null, basis: 'none', at_finish: false };
    }

    lines.push({
      unit_key: key,
      kind,
      title,
      client_id: project ? project.client_id : sameOrNull(members.map((m) => m.client_id)),
      project_id: project ? project.project_id : null,
      site_id: sameOrNull(members.map((m) => m.site_id)),
      money,
      still,
      waits_on,
      move,
      members: members.map((m) => m.ref),
      checked_at: pool.checked_at,
    });
  }
  lines.sort((a, b) => (a.unit_key < b.unit_key ? -1 : a.unit_key > b.unit_key ? 1 : 0));
  return lines;
}
