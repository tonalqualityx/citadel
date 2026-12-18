/**
 * Dashboard version C, the hub (project af34bcb1; spec ~/Documents/projects/dashboard-version-c/work/architecture.md).
 * The shapes the hub's routes answer and its screens read. Section numbers below are the spec's.
 */

/** `group`: a card made by hand from the front session chat, several items under one name (task 181b9b49). */
export type HubKind = 'incident' | 'deal' | 'project' | 'client' | 'person' | 'item' | 'admin' | 'emails' | 'money' | 'group';

/** The card's marks (4.5, 6.2): the client's logo, else a monogram; internal work shows the house icon. */
export interface HubMark {
  logo_url: string | null;
  logo_dark_url: string | null;
  monogram: string | null;
  icon: HubKind;
}

export type HubStatusShape = 'go' | 'wait' | 'stuck' | 'down' | 'plain';

export interface HubStatus {
  word: string;
  shape: HubStatusShape;
}

/** A real date (7.5): only a date someone outside gave. */
export interface HubDate {
  at: string;
  label: string; // "Jan 19"
  source: string; // "Nerd Herd email, Dec 16"
}

export interface HubMove {
  text: string;
  minutes: number | null;
  ref: string;
}

/** One card on the hub (4.5). */
export interface HubContainer {
  key: string; // 4.2
  kind: HubKind;
  title: string;
  client: { id: string; name: string } | null;
  internal: boolean;
  mark: HubMark;
  order: number | null; // 4.3
  group: 'now' | 'today' | 'counted' | null;
  status: HubStatus; // 4.6
  move: HubMove | null; // the best unit's line.move, as the run wrote it
  inside: { tasks: number; questions: number; emails: number }; // visible items that are his
  done: { done: number; total: number } | null; // projects only
  quiet_since: string | null; // "Nov 26", only past 7 quiet days
  date: HubDate | null; // the earliest real date among its items, or the project's
  person_waiting: string | null;
  new_count: number;
  item_refs: string[]; // visible items, run member order, then the rest by created_at
  citadel_url: string | null; // the full project or task screen
  unit_keys: string[];
  /** Put on Today by Mike for today (task 181b9b49): it stays there whatever the morning run ranked. */
  pinned?: boolean;
  /** Its place on Today, 1 at the top, when it is on Today (task 181b9b49). The screen orders Today by it. */
  today_place?: number;
  /** Step 4: a deal record's facts on its card (9.2). Only on `c:deal:<accord id>` cards. */
  deal?: HubDealCard;
  /** Step 5: what is owed, on the `c:money` card (9.3.3). */
  money?: HubMoneyCard;
}

/** The Money owed card's facts (step 5, 9.3.3): how many items and how much in all. */
export interface HubMoneyCard {
  count: number;
  total_label: string | null; // "$4,200"; null when no amount could be read
  day30: number; // items at day 30 with the take-offline tap
  failed: string[]; // sources that could not be read: "QuickBooks invoices", ...
}

/** The day 30 tap on a hosted site (9.3.3): it answers the payment-stop clock's open question, nothing else. */
export interface HubMoneyDay30 {
  task_id: string;
  site_id: string;
  question_id: string | null; // null: the clock's question is not open, so there is nothing to tap
  option_id: string | null;
  answer_route: string | null;
  answer_version: string | null; // the question's version, sent back with the tap (the answer route requires it)
}

/** One thing owed to Indelible (step 5, 9.3.1): who, how much, how long, its drafted reminder, and at day 30 the tap. */
export interface HubMoneyItem {
  key: string; // qbo:<qbo invoice id> | stripe:<kind>:<stripe id> | stop:<task id>
  source: 'quickbooks' | 'stripe' | 'payment_stop';
  client: { id: string; name: string } | null;
  mark: HubMark;
  what: string; // "Invoice 1043"
  amount: number | null;
  amount_label: string; // "$1,200" or "amount not read"
  since: string | null; // the payment's own date, YYYY-MM-DD
  since_label: string; // "since Nov 13" or "date not read"
  days: number | null;
  draft_url: string | null; // the reminder drafted for this amount
  draft_for_other_amount: boolean; // a draft exists, for an amount that has since changed
  task_id: string | null; // the task behind it (a Stripe alert or the day 30 task)
  site_id: string | null; // a Stripe alert's site, for the day 30 join
  day30: HubMoneyDay30 | null;
}

/** The Money owed screen (9.3.3). */
export interface HubMoney {
  items: HubMoneyItem[];
  total_label: string | null;
  failed: string[];
}

/** GET /api/hub/money: every item, for the machine's reminder pass (9.3.2). No email address. */
export interface HubMoneyFeedRow {
  key: string;
  source: HubMoneyItem['source'];
  client: { id: string; name: string } | null;
  what: string;
  amount: number | null;
  since: string | null;
  days: number | null;
  draft: { draft_id: string; draft_url: string; for_amount: number; drafted_at: string } | null;
  needs_draft: boolean; // no draft for the current amount, an amount was read, and no payment-stop reminder in the last 14 days
  recent_payment_stop_reminder: boolean;
}

/** The deal facts a card on the main screen carries (step 4, 9.2): client, type, ask, price range then price, stage, days, next. */
export interface HubDealCard {
  id: string;
  step: number; // 1 to 8
  stage: string; // "Proposal"
  stage_line: string; // "Step 5 of 8: Proposal"
  days_in_stage: number;
  work_type: string | null;
  ask: string | null;
  range_label: string | null; // "$3,000 to $6,500"
  price_label: string | null; // "$4,500", the price on the deal
  next: { text: string; whose: string } | null;
}

export type DealOptionKind = 'lean' | 'recommended' | 'full';

export interface HubDealOption {
  id: string;
  kind: DealOptionKind;
  name: string; // "Recommended"
  amount: number;
  amount_label: string; // "$4,500"
  reason: string;
  basis: string;
  picked: boolean;
}

/** One follow-up on a waiting deal (9.2.6): scheduled, then due (Mike's task made), then drafted. Never sent by us. */
export interface HubDealFollowup {
  wait_id: string;
  state: 'scheduled' | 'due' | 'drafted' | 'closed';
  started_at: string;
  due_at: string;
  label: string; // "Follow-up on Dec 22, drafted for you"
  last_message_ref: string | null;
  thread_key: string | null;
  task_id: string | null;
  draft_id: string | null;
  draft_url: string | null;
}

/** A deal's inner screen (6.3, 9.2): the stepper, the facts, the three options and the follow-ups. */
export interface HubDeal extends HubDealCard {
  name: string;
  status: string;
  steps: readonly string[];
  client: string | null;
  price_low: number | null;
  price_high: number | null;
  price: number | null;
  options: HubDealOption[];
  followups: HubDealFollowup[];
  full_url: string; // the full deal screen
}

/** GET /api/hub/deals: every open deal, for the machine's pricing and follow-up pass (9.2.3, 9.2.6). */
export interface HubDealFeedRow {
  id: string;
  name: string;
  status: string;
  step: number;
  step_label: string;
  on_hub: boolean;
  client: { id: string; name: string } | null;
  work_type: string | null;
  ask_summary: string | null;
  price_low: number | null;
  price_high: number | null;
  total_value: number | null;
  has_options: boolean;
  source_unit_key: string | null;
  source_thread_key: string | null;
  thread_keys: string[];
  task_ids: string[];
  followups: HubDealFollowup[];
}

/** One count card at the top (6.2). `figure` is shown as is; `href` opens its list, null when it opens nothing. */
export type HubCountKey = 'ready_to_invoice' | 'owed' | 'sales' | 'projects' | 'agents';
export interface HubCount {
  key: HubCountKey;
  label: string;
  figure: string; // "could not read" when its read failed
  line: string | null;
  href: string | null;
  failed: boolean;
}

/** The list keys the count cells open (`/hub/list/<key>`). */
export type HubListKey = 'deal' | 'clientproject' | 'client' | 'own' | 'emails' | 'admin' | 'money' | 'incident' | 'projects' | 'new';

export interface HubCountedCell {
  key: Exclude<HubListKey, 'projects' | 'new' | 'incident'>;
  icon: HubKind;
  internal: boolean; // the own-projects cell shows the house icon
  label: string;
  count: number;
}

/** The New spot (7.4). */
export interface HubFresh {
  ref: string;
  kind: 'task' | 'question' | 'report' | 'arrival';
  title: string;
  container_key: string | null;
  url: string | null; // a report's private link; a card's Citadel link otherwise
  when: string; // ISO
}

/** GET /api/hub (5.1). */
export interface HubScreen {
  run: { id: string; date: string; built_at: string; ruleset: string } | null; // null: no morning run yet today
  read_at: string;
  timezone: string;
  counts: HubCount[];
  containers: HubContainer[]; // every visible container with an order, plus c:emails when it holds anything
  counted: HubCountedCell[];
  rest: { waiting_on_others: number; moving_without_you: number; held_for_admin_day: number; put_off: number };
  fresh: HubFresh[]; // at most 8
  fresh_more: number;
  /** The words for the next business day a first Not now returns on, "Fri, Dec 18", for the sheet. */
  next_day_label: string;
}

/** One row inside a container (5.2). */
export interface HubItem {
  ref: string;
  type: 'task' | 'question' | 'email' | 'report' | 'note';
  title: string;
  detail: string | null; // task description summary or email gist, 1 to 3 sentences
  minutes: number | null;
  client: string | null;
  project: string | null;
  from: string | null; // emails: the sender's name only, never an address
  received: string | null; // "Dec 12"
  options: { id: string; label: string }[]; // questions; empty means a free answer
  answer_route: string | null; // the existing question answer route (POST)
  answer_version: string | null; // project questions send it back as `version`
  thread_url: string | null;
  citadel_url: string | null;
  task_id: string | null; // a task row opens in the peek
  bumps: number;
  date: HubDate | null;
  draft_ready: boolean;
  is_new: boolean;
}

export interface HubSection {
  key: string;
  title: string | null;
  item_refs: string[];
}

/** One line on an incident's timeline (step 3, 9.1.3). `by` is a name or watchdog, bast, mike; never an address. */
export interface HubIncidentEvent {
  id: string;
  at: string; // ISO
  kind: string; // opened | check | tried | result | email_in | email_out | draft_note | task | closed | note
  text: string;
  by: string;
  url: string | null; // a Gmail thread or draft link, or a task link
  draft: boolean; // a note to the client drafted in Mike's inbox, never sent
}

/** The incident facts on its inner screen (6.3); step 3 adds the record's id, state and timeline (9.1.3). */
export interface HubIncident {
  id?: string | null; // the incident record (step 3); absent on a step 1 site card
  site_id: string;
  domain: string;
  since: string | null; // ISO
  last_checked_at: string | null;
  last_check_up: boolean | null;
  summary: string | null;
  state?: 'open' | 'closed';
  closed_at?: string | null;
  client_name?: string | null;
  timeline?: HubIncidentEvent[];
}

/** GET /api/hub/containers/:key (5.2). */
export interface HubContainerScreen {
  container: HubContainer;
  items: HubItem[];
  sections: HubSection[];
  incident?: HubIncident;
  deal?: HubDeal;
  money?: HubMoney;
  read_at: string;
  timezone: string;
}

export interface HubProjectRow {
  id: string;
  name: string;
  client: { id: string; name: string } | null;
  internal: boolean;
  mark: HubMark;
  stage: 'Ready' | 'In progress';
  status: HubStatus;
  done: { done: number; total: number } | null;
  quiet_since: string | null;
  url: string; // the full project screen
  hub_url: string; // the my-work view
}

export interface HubAccordRow {
  id: string;
  name: string;
  client: string | null;
  stage: string;
  url: string;
  /** Step 4: the deal's own screen on the hub. */
  hub_url?: string;
}

/** GET /api/hub/list/:kind (5.3). */
export interface HubList {
  key: HubListKey;
  title: string;
  containers: HubContainer[];
  projects?: HubProjectRow[];
  others?: HubAccordRow[]; // deals not waiting on him
  fresh?: HubFresh[]; // the whole New spot
  read_at: string;
  timezone: string;
}

export type NotNowReason = 'too_big' | 'waiting_other' | 'need_info' | 'wrong_day' | 'someone_else';
export type WrongReason = 'already_done' | 'duplicate' | 'not_mine' | 'out_of_date';

export interface HubNotNowResult {
  results: { key: string; return_at: string | null; bumps: number; handed_to_dox: boolean; new_cleared: boolean; held_by_date: boolean }[];
  event_ids: string[];
}

export interface HubWrongResult {
  results: { key: string; handoff_id: string | null; closed: boolean }[];
  event_ids: string[];
}

export interface HubHandoffRow {
  id: string;
  key: string;
  kind: 'third_not_now' | 'wrong';
  reason: string | null;
  reasons: string[];
  note: string | null;
  title: string;
  card_url: string | null;
  task_id: string | null;
  question_id: string | null;
  project_id: string | null;
  thread_key: string | null;
  state: string;
  outcome: string | null;
  outcome_note: string | null;
  created_at: string;
  handled_at: string | null;
}
