/**
 * The shapes of the priority rework (project 76f2a754; spec ~/Documents/projects/priority-rework/spec.md, section 4.2).
 * Task 74d489ab made this file with the pool and line shapes; the ranking task (6f6fe575) extends it with the rest.
 */
import type { AskKind as BoardAskKind } from '@/lib/quest-board/types';

export type UnitKind = 'project' | 'person' | 'item';
export type AskKind = BoardAskKind; // decide | answer | review | send | do | read

export type PoolItemSource = 'task' | 'question' | 'thread' | 'site_incident' | 'meeting';
export type MinutesBasis = 'estimate' | 'energy' | 'learned' | 'default';
export type PersonType = 'contact' | 'staff' | 'agent' | 'lead';

export interface PoolPerson {
  /** The person part of a unit key: `contact:<id>`, `email:<lowercased address>` or `client:<id>`; `staff:<id>` / `agent:<id>` for people inside. */
  key: string;
  name: string;
  type: PersonType;
}

export interface PoolItem {
  ref: string; // board ref grammar (lib/quest-board/ref.ts)
  source: PoolItemSource;
  title: string;
  client_id: string | null;
  project_id: string | null;
  site_id: string | null;
  person: PoolPerson | null; // who waits on Mike, if anyone
  waiting_since: string | null; // ISO; when that person started waiting
  created_at: string;
  due: { at: string; outside: boolean; source: string } | null; // hard or outside date only (spec 10.7)
  minutes: number;
  minutes_basis: MinutesBasis;
  ask_kind: AskKind;
  tags: string[];
  facts: Record<string, string | number | boolean | null>; // classification inputs named in spec 7.2, never shown
}

export type MoneyBasis = 'scheduled_invoice' | 'milestone' | 'fixed_budget' | 'unpaid_invoice' | 'none' | 'unknown';

export interface LineMoney {
  amount: number | null;
  basis: MoneyBasis;
  at_finish: boolean;
}

export interface LineStill {
  since: string | null;
  days: number | null;
  basis: 'movement' | 'waiting_since' | 'created';
}

export interface LineWaitsOn {
  who: 'mike' | 'client' | 'staff' | 'agent' | 'nobody';
  name: string | null;
  since: string | null;
}

export interface LineMove {
  ref: string;
  text: string;
  ask_kind: AskKind;
  minutes: number;
  minutes_basis: MinutesBasis;
  real_action: boolean;
}

export interface PriorityLine {
  unit_key: string;
  kind: UnitKind;
  title: string;
  client_id: string | null;
  project_id: string | null;
  site_id: string | null;
  money: LineMoney;
  still: LineStill;
  waits_on: LineWaitsOn;
  move: LineMove | null;
  members: string[]; // every Mike item folded into the line, move first
  checked_at: string; // when the live reads behind this line ran
}

/**
 * The live facts of one project, read by `loadPool` at build time so `buildLines` stays pure (spec 6.2). Never a stored
 * next step: money from the billing tables, last movement from `lastMovement()`, and who it waits on from the top blocker
 * of `classifyProjectBlockers()`.
 */
export interface PoolProject {
  project_id: string;
  name: string;
  client_id: string | null;
  money: LineMoney;
  last_movement_at: string | null;
  /** Who the project waits on when Mike has no move in it: the top blocker's owner, else the next step's assignee. */
  waits_on: LineWaitsOn;
  /** Open tasks left on the project (any assignee), for "at its finish" (spec 7.6). */
  open_task_count: number;
}

/** Money an item outside a project chases: the unpaid invoice it names (spec 6.2, person or item). */
export interface PoolItemMoney {
  amount: number;
  invoice_id: string;
}

export interface Pool {
  owner_id: string;
  checked_at: string;
  items: PoolItem[];
  /** Every project that has a pool item, plus any project asked for by id. Keyed by project id. */
  projects: Record<string, PoolProject>;
  /** Keyed by item ref. */
  item_money: Record<string, PoolItemMoney>;
  /** Personal admin held for the admin day (question 23), counted and not listed. */
  held_for_admin_day: number;
}

/** Orders two items of one unit, best first (negative when `a` comes first). The ranking task passes its own (spec 6.3). */
export type ItemOrder = (a: PoolItem, b: PoolItem) => number;
