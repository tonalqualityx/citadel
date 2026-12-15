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
  /** Every open task left is a client approval or a launch step (spec 7.6); absent reads as false. */
  only_finish_left?: boolean;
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

// ---------------------------------------------------------------------------------------------------------------------
// Ranking, day and run shapes (task 6f6fe575; spec 4.2, 7 and 8)
// ---------------------------------------------------------------------------------------------------------------------

/** A place on the ladder (spec 7.1), top first. The table and its order live in `rules.ts` (`RUNGS`). */
export type RungId =
  | 'crisis'
  | 'risk_cut'
  | 'own_mistake'
  | 'finish_nudge'
  | 'fresh_lead'
  | 'client_paid_ask'
  | 'person_blocked'
  | 'finish_step'
  | 'pay_people'
  | 'agent_blocked'
  | 'client_waiting'
  | 'quote_new'
  | 'admin_48h'
  | 'client_raised'
  | 'finish_free'
  | 'internal_clears'
  | 'admin_due'
  | 'reports_due'
  | 'failed_agent'
  | 'proactive_paid'
  | 'internal_now'
  | 'maintenance'
  | 'proactive_free'
  | 'internal_other'
  | 'long_bet'
  | 'money_owed'
  | 'clutter';

export type TierValue = 1 | 2 | 3;

export interface RankedUnit {
  line: PriorityLine;
  rung: RungId;
  tier: TierValue | null; // null for internal and personal work
  shifted_index: number; // rung index after tier and age moves (spec 7.3, 7.4)
  sort_key: (number | string)[]; // full key, for tests and the week comparison; never shown
  position: number; // 0 based, dense, the rank
  why: string[]; // internal reasons, never shown to Mike
}

export type PriorityGroupKey = 'now' | 'today' | 'quick' | 'new';

export interface PriorityGroup {
  key: PriorityGroupKey;
  label: string;
  unit_keys: string[];
}

export interface DayMeeting {
  event_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  external: boolean;
  prep_unit_key: string | null;
}

export interface DayFacts {
  date: string;
  timezone: string;
  free_minutes: number; // spec 8.2
  leave_at: string | null; // spec 8.3
  meetings: DayMeeting[];
  deep_unit_key: string | null; // spec 8.4
}

export interface PriorityRunCounts {
  moving_without_you: number;
  waiting_on_others: number;
  held_for_admin_day: number;
}

/** A tier holder as the ranking reads it (spec 4.6): the stored tier and whether anyone has reviewed it. */
export interface RankTierHolder {
  tier: number | null;
  tier_reviewed_at: string | null;
}

export interface RankClient extends RankTierHolder {
  name: string;
  parent_agency_id: string | null;
  internal: boolean; // the client is Indelible itself
}

export interface RankSite extends RankTierHolder {
  client_id: string | null;
  update_window: string | null;
}

/**
 * Everything the ladder reads besides the lines, loaded by `run.ts` (live) or written by a test. Pure input: the ranking
 * never reads the clock or the database.
 */
export interface RankFacts {
  timezone: string;
  /** Every pool item, by ref. */
  items: Record<string, PoolItem>;
  projects: Record<string, PoolProject>;
  clients: Record<string, RankClient>;
  sites: Record<string, RankSite>;
  /** Lowercased attendee emails of calendar events in the next 14 days (a lead with a meeting booked, spec 7.2). */
  upcoming_meeting_emails: string[];
}

export interface DayEvent {
  event_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  /** At least one attendee outside Indelible. */
  external: boolean;
  /** The outside party is a client (not a prospect or lead); client meeting prep comes before internal. */
  client: boolean;
}

export interface AwayWindowFact {
  starts_at: string;
  ends_at: string;
}

/** The day's calendar and the facts `buildDay` reads (spec 8). */
export interface DayCalendar {
  events: DayEvent[];
  /** Mike's away windows (spec 8.7). */
  away_windows: AwayWindowFact[];
  /** Local dates (YYYY-MM-DD) of his Quest Board days in the last 5 calendar days (spec 8.7). */
  board_days: string[];
  /** When the newest morning run was built, if any (spec 8.7). */
  last_morning_run_at: string | null;
  /** When each open email ask owed his reply arrived (ISO), for the first day back's inbox item (spec 8.7). */
  open_asks_received: string[];
}

export interface DayResult {
  groups: PriorityGroup[];
  day: DayFacts;
  /** Units the day made that the ranking did not (the inbox on the first day back), already ranked first in `today`. */
  extra_units: RankedUnit[];
  /** The order of the whole day: now, today in the order the day runs, then every other unit by rank. For tests and the week comparison. */
  order: string[];
  /** Units held to after 6pm by their site's update window (spec 8.5). */
  after_six: string[];
  /** Every unit of the run, the day's extra units first, then the ranked ones; a unit held to after 6pm says so in its move. */
  units: RankedUnit[];
}
