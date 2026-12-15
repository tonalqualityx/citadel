/**
 * The ladder, version 2, and every number the ranking and the day decide by (project 76f2a754; spec
 * ~/Documents/projects/priority-rework/spec.md, sections 7 and 8; task 6f6fe575). Model version 2 is the DRAFT MODEL
 * version 1 comment on the home card fcffaa0a, plus fixes 1 to 6 and the six gaps of its MODEL TEST comment, plus interview
 * questions 23 and 24, plus the two rungs Dox set on 2026-12-07 for scenarios 4, 5 and 10 (`client_raised`, `money_owed`;
 * ruleset v2.1). The ten scenarios on that card are the acceptance test (`__tests__/fixtures/scenarios.ts`).
 *
 * Change a rung's place only through Dox (spec 7.7). Bump `RULESET` whenever the ladder or a number here changes, so
 * stored runs say which rules built them.
 */
import type { RungId } from './types';

export const RULESET = 'v2.2'; // v2.2: client_paid_ask (Mike, front session, 2026-12-15)

export interface Rung {
  id: RungId;
  /** What lands here, in plain words (for the run's `why` lines; never shown to Mike). */
  what: string;
}

/** Top first (spec 7.1). */
export const RUNGS: readonly Rung[] = [
  { id: 'crisis', what: 'a live site down or losing money; client security or income at risk' },
  { id: 'risk_cut', what: 'a quick fix that cuts a large risk' },
  { id: 'own_mistake', what: 'our own mistake on a live site of a tier 1 or 2 client' },
  { id: 'finish_nudge', what: 'a short nudge that gets a project with money to its finish' },
  { id: 'fresh_lead', what: 'a new lead with no meeting booked' },
  { id: 'client_paid_ask', what: 'an existing client asking to spend money on new work' },
  { id: 'person_blocked', what: 'a person blocked on him' },
  { id: 'finish_step', what: 'the step that finishes a project and releases an invoice; an invoice to send' },
  { id: 'pay_people', what: 'paying people' },
  { id: 'agent_blocked', what: 'agents blocked on a quick call' },
  { id: 'client_waiting', what: 'a client or partner waiting on an answer' },
  { id: 'quote_new', what: 'new paid work to quote' },
  { id: 'admin_48h', what: 'admin inside 48 hours of an outside deadline' },
  { id: 'client_raised', what: 'proactive work the client has now raised' },
  { id: 'finish_free', what: 'a project step with no money at the finish' },
  { id: 'internal_clears', what: 'internal work that clears a current client project' },
  { id: 'admin_due', what: 'admin with an outside deadline before the next admin day' },
  { id: 'reports_due', what: 'a client report or update that is due' },
  { id: 'failed_agent', what: 'a failed agent run with the site fine and no client waiting' },
  { id: 'proactive_paid', what: 'proactive work that brings in money' },
  { id: 'internal_now', what: 'internal work that pays back in daily work now' },
  { id: 'maintenance', what: 'non-urgent updates and security on client sites' },
  { id: 'proactive_free', what: 'proactive work with no money' },
  { id: 'internal_other', what: 'other internal work' },
  { id: 'long_bet', what: 'long bets and other ventures' },
  { id: 'money_owed', what: 'a failed autopay still retrying, unpaid under 14 days' },
  { id: 'clutter', what: 'old low-value items that only need clearing' },
];

export const RUNG_IDS: readonly RungId[] = RUNGS.map((r) => r.id);

export function rungIndex(id: RungId): number {
  return RUNG_IDS.indexOf(id);
}

export function isRungId(value: string): value is RungId {
  return (RUNG_IDS as readonly string[]).includes(value);
}

/** Rungs 1 and 2: never entered or left by a tier move (spec 7.3); the day's `now` group (spec 8.1). */
export const NOW_RUNGS: readonly RungId[] = ['crisis', 'risk_cut'];
/** From this rung down a tier moves a unit one rung (spec 7.3). */
export const TIER_MOVE_FROM: RungId = 'own_mistake';

// ---------------------------------------------------------------------------------------------------------------------
// Classification numbers (spec 7.2)
// ---------------------------------------------------------------------------------------------------------------------

/** A risk cut is a fix of this many minutes or fewer (spec 7.1, rung 2). */
export const RISK_CUT_MAX_MINUTES = 30;
/** A finishing nudge is this many minutes or fewer (fix 1). */
export const FINISH_NUDGE_MAX_MINUTES = 15;
/** "At its finish": a project's open work is 2 open tasks or fewer (spec 7.6). */
export const AT_FINISH_MAX_OPEN_TASKS = 2;
/** A client approval or a launch step (spec 7.6, "at its finish"). */
export const FINISH_STEP_RE = /\b(launch|go[ -]?live|flip the dns|dns (switch|cutover|change)|client approv\w*|sign[ -]?off|final review)\b/i;
export const FINISH_STEP_TAGS: readonly string[] = ['launch', 'go-live', 'client-approval', 'final-step'];
/** A lead with a calendar event in this many days has a meeting booked (spec 7.2, fresh_lead). */
export const LEAD_MEETING_LOOKAHEAD_DAYS = 14;
/** Admin inside this many hours of its outside deadline (spec 7.1, rung 12). */
export const ADMIN_URGENT_HOURS = 48;
/** A client report or update due within this many business days (spec 7.2, reports_due). */
export const REPORT_DUE_BUSINESS_DAYS = 2;

/** Published, easy-to-abuse services (fix 2): a key for one of these is a large risk; a key on an internal tool is not. */
export const EASY_ABUSE_SERVICES_RE =
  /\b(sendgrid|stripe|aws|amazon web services|cloudflare|google|openai|anthropic|github|wpmu ?dev|mailgun|twilio|paypal|square)\b/i;
/** A key, token or secret that is out in the open, or must be rotated because it is. */
export const KEY_EXPOSED_RE =
  /\b(exposed|leak(ed)?|public|compromised?)\b[^.]{0,60}\b(key|token|secret|credential|password)s?\b|\b(key|token|secret|credential|password)s?\b[^.]{0,60}\b(exposed|leak(ed)?|in a public|compromised?)\b|\brotate\b[^.]{0,40}\b(key|token|secret|credential|password)s?\b/i;
/** An active compromise on a client site (crisis), as opposed to a weakness to fix (maintenance). */
export const ACTIVE_COMPROMISE_RE = /\b(hacked|malware|compromised|breach(ed)?|defaced|phishing)\b/i;
export const ACTIVE_COMPROMISE_TAGS: readonly string[] = ['compromise', 'inquisitor', 'hacked', 'malware'];
/** A client's income is stopping: a store or payment path that errors (spec 7.2, crisis). */
export const INCOME_LOSS_RE =
  /\b(checkout|cart|payments?|orders?|store|donations?)\b[^.]{0,60}\b(error|errors|erroring|broken|failing|fails|down|not working|thrown)\b|\b(error|broken|failing|down)\b[^.]{0,40}\b(checkout|cart|payments?)\b/i;
/** A nudge or follow-up to the party a project waits on (spec 7.2, finish_nudge). */
export const NUDGE_RE = /^(nudge|follow[ -]?up|chase|remind|check in|ping|reply to|answer|respond)\b/i;
export const PAY_PEOPLE_RE = /^(pay\b|run payroll)|\bpayroll\b/i;
export const SEND_INVOICE_RE = /\b(send|issue|bill)\b[^.]{0,40}\binvoices?\b|\binvoices?\b[^.]{0,30}\bgo(es)? out\b/i;
export const QUOTE_RE = /\b(quote|quotes|pricing|price|estimate|proposal|scope (it|the|a)\b)/i;
export const REPORT_RE = /\b(report|update|recap|summary)\b/i;
export const SITE_UPDATE_RE = /\b(plugin|core|theme|wordpress|wp)\b[^.]{0,30}\bupdates?\b|\bupdates?\b[^.]{0,30}\b(plugin|core|theme)s?\b/i;
export const MAINTENANCE_RE = /\b(security|vulnerab\w*|spam (check|protection)|turnstile|hardening|backups?)\b/i;
/** Site upkeep an alert asks for (a WPMU DEV or Wordfence email made into a task): updates switched off, PHP, plugins. */
export const UPKEEP_RE = /\b(re-?enable|disabled) (the )?(disabled )?updates?\b|\bphp version\b|\bwpmu ?dev\b|\bwordfence\b/i;
/** A follow-up to someone else: never the finishing step itself when the project waits on Mike. */
export const FOLLOW_UP_RE = /\b(follow[ -]?up|nudge|chase|has not (answered|replied)|hasn't (answered|replied))\b/i;
/** A crisis read only from a title (no tag, no incident) counts while the item is this many days old or newer. */
export const CRISIS_TITLE_FRESH_DAYS = 14;
/** Proactive work the client has now raised (spec 7.2, client_raised): a client's message about a problem we already held. */
export const CLIENT_RAISED_TAG = 'client-raised';
export const MONEY_CHASE_RE = /\b(unpaid|overdue|declined|autopays?|recovery|collect|chase)\b|\bpayments? failed\b/i;
/** A title naming a failed autopay, whose own retries still run (spec 7.2, money_owed; Dox, 2026-12-07, scenario 5). */
export const AUTOPAY_RE = /\bautopays?\b/i;
export const FAILED_AGENT_TAGS: readonly string[] = ['retry-cap', 'access-failure', 'outside-failure', 'ci-failure'];
export const DEEP_WORK_TAG = 'deep-work';

// ---------------------------------------------------------------------------------------------------------------------
// Age (spec 7.4): only the named kinds climb
// ---------------------------------------------------------------------------------------------------------------------

/** A small content ask: a client waiting, this many minutes or fewer. */
export const SMALL_ASK_MAX_MINUTES = 60;
/** It climbs one rung after this many business days still, and a second after `SMALL_ASK_SECOND_LIFT_DAYS`. */
export const SMALL_ASK_FIRST_LIFT_DAYS = 3;
export const SMALL_ASK_SECOND_LIFT_DAYS = 5;
/** Non-urgent client security, or an easy-to-abuse key, climbs one rung after this many business days. */
export const SECURITY_LIFT_DAYS = 3;
/** A stalled finishing step sorts first inside its rung once it has sat this many business days (spec 7.6). */
export const STALLED_BUSINESS_DAYS = 10;
/**
 * Small money owed (spec 7.4; Dox, 2026-12-07, scenarios 2, 5 and 10): a failed autopay whose own retries still run sits at
 * `money_owed`, just under the long bets, for fewer than this many calendar days; at this many days or more it ranks at
 * `proactive_paid`. Counted from the item's `owed_since` fact, else its `created_at`. Money a person must chase (a declined
 * renewal, unpaid hosting, a recovery email) ranks at `proactive_paid` at any age. The money chasing Triage card 7c18c1b2
 * may tune it.
 */
export const MONEY_OWED_LIFT_DAYS = 14;
/** An item still this many calendar days or more, whose rung would be proactive_free or internal_other, is clutter. */
export const CLUTTER_DAYS = 60;

// ---------------------------------------------------------------------------------------------------------------------
// The day (spec 8)
// ---------------------------------------------------------------------------------------------------------------------

/** Free minutes are counted between these local hours (spec 8.2). */
export const WORKDAY_START_HOUR = 9;
export const WORKDAY_END_HOUR = 17;
/** Recovery after each timed meeting (spec 8.2, the rule of DAY_WINDOW in lib/home/rules.ts). */
export const MEETING_RECOVERY_MINUTES = 30;
/** Mike's four to five hour day (spec 8.2). */
export const FREE_MINUTES_CAP = 300;
export const FREE_MINUTES_FLOOR = 60;
/** At most this many units in `today` (spec 8.1). Meeting prep and the first day back's inbox ride on top. */
export const TODAY_MAX_UNITS = 5;
export const QUICK_MAX_UNITS = 5;
/** Deep work: a move this long or longer, or tagged `deep-work` (spec 8.4). */
export const DEEP_MIN_MINUTES = 90;
/**
 * Deep work with an outside deadline this many business days away or fewer is placed in today even when other work
 * outranks it (model test, gap 2: "placed by the calendar as an early block ahead of its deadline").
 */
export const DEEP_DEADLINE_BUSINESS_DAYS = 3;
/**
 * On an early start, replies people wait on go out from this local time (scenario 7: "doesn't have to go out before 8 or
 * 9am"); work that is not a reply fills the time before it.
 */
export const EARLY_REPLIES_FROM_MINUTES = 8 * 60 + 30;
/**
 * Prep for a meeting with someone outside (the "well ahead" stage, spec 8.4) is placed before the first unit that would
 * end later than this many minutes before the meeting. An internal meeting's prep is only the refresh, placed just
 * before the meeting (lead 0).
 */
export const EXTERNAL_PREP_LEAD_MINUTES = 75;
/** Leaving the house: free minutes end this long before it (spec 8.3). */
export const LEAVE_BUFFER_MINUTES = 15;
export const LEAVE_TITLE_RE = /\b(leave|leaving|pick ?up|pickup|drop ?off|drop-off|appointment|appt|practice|doctor|dentist)\b/i;
/** Site updates on an off-hours site go to `quick` with these words (spec 8.5). */
export const AFTER_SIX_WORDS = 'after 6pm';
/** The first day back (spec 8.7). */
export const RETURN_BUSINESS_DAYS = 2;
export const RETURN_NO_BOARD_DAYS = 5;
export const INBOX_MIN_MINUTES = 30;
export const INBOX_MAX_MINUTES = 120;
