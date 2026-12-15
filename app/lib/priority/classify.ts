/**
 * Which rung an item stands on (spec ~/Documents/projects/priority-rework/spec.md 7.2; task 6f6fe575). First match wins:
 * a `priority:<kind>` tag set by Bast, Dox or Mike when the data cannot show the fact, then the signals below in ladder
 * order. The rules and their numbers live in `rules.ts`; the scenario fixtures (`__tests__/fixtures/scenarios.ts`) tune them.
 *
 * Pure: takes `now`, never reads the clock or the database.
 */
import { emergencyReasons, SECURITY_TAGS, SITE_DOWN_TAGS } from '@/lib/quest-board/rules';
import { isVenture } from '@/lib/home/rules';
import { businessDaysLate } from '@/lib/waits/business-days';
import { isAdminTask } from './admin-day';
import {
  ACTIVE_COMPROMISE_RE,
  ACTIVE_COMPROMISE_TAGS,
  ADMIN_URGENT_HOURS,
  AT_FINISH_MAX_OPEN_TASKS,
  FINISH_STEP_RE,
  UPKEEP_RE,
  FINISH_STEP_TAGS,
  CLUTTER_DAYS,
  CLIENT_RAISED_TAG,
  MONEY_OWED_LIFT_DAYS,
  AUTOPAY_RE,
  CRISIS_TITLE_FRESH_DAYS,
  FOLLOW_UP_RE,
  EASY_ABUSE_SERVICES_RE,
  FAILED_AGENT_TAGS,
  FINISH_NUDGE_MAX_MINUTES,
  INCOME_LOSS_RE,
  isRungId,
  KEY_EXPOSED_RE,
  MAINTENANCE_RE,
  MONEY_CHASE_RE,
  NUDGE_RE,
  PAY_PEOPLE_RE,
  QUOTE_RE,
  REPORT_DUE_BUSINESS_DAYS,
  REPORT_RE,
  RISK_CUT_MAX_MINUTES,
  SEND_INVOICE_RE,
  SITE_UPDATE_RE,
} from './rules';
import type { PoolItem, PoolProject, RungId } from './types';

const DAY_MS = 86_400_000;
const MIKE_PREFIX_RE = /^mike,\s*/i;
const PRIORITY_TAG_PREFIX = 'priority:';

export interface ClassifyContext {
  now: Date;
  /** The item's project, when it has one. */
  project: PoolProject | null;
  /** Lowercased attendee emails of calendar events in the next 14 days. */
  upcoming_meeting_emails: ReadonlySet<string>;
}

export interface Classification {
  rung: RungId;
  /** Internal reason, never shown to Mike. */
  reason: string;
}

function title(item: PoolItem): string {
  return item.title.trim().replace(MIKE_PREFIX_RE, '');
}

function fact(item: PoolItem, key: string): string | number | boolean | null {
  return item.facts[key] ?? null;
}

function tagSet(item: PoolItem): Set<string> {
  return new Set(item.tags.map((t) => t.toLowerCase()));
}

/** The `priority:<kind>` override on a task (kind = a RungId with `_` written as `-`), if any. */
export function overrideRung(tags: readonly string[]): RungId | null {
  for (const t of tags) {
    const lower = t.toLowerCase();
    if (!lower.startsWith(PRIORITY_TAG_PREFIX)) continue;
    const kind = lower.slice(PRIORITY_TAG_PREFIX.length).replace(/-/g, '_');
    if (isRungId(kind)) return kind;
  }
  return null;
}

/** Internal or personal work: Indelible's own (an internal project or client Indelible), or nobody outside is involved. */
export function isInternalItem(item: PoolItem): boolean {
  if (fact(item, 'internal') === true) return true;
  if (item.client_id || item.site_id) return false;
  if (item.person && (item.person.type === 'contact' || item.person.type === 'lead')) return false;
  if (fact(item, 'lead') === true) return false;
  if (item.source === 'meeting' && fact(item, 'client_meeting') !== true && fact(item, 'external') !== false) {
    // A meeting prep item exists only for a meeting with someone outside (spec 5): a prospect, not internal.
    return false;
  }
  return true;
}

export function isVentureItem(item: PoolItem, project: PoolProject | null): boolean {
  if (overrideRung(item.tags) === 'long_bet') return true;
  const clientName = typeof item.facts.client_name === 'string' ? item.facts.client_name : null;
  const projectName = project?.name ?? (typeof item.facts.project_name === 'string' ? item.facts.project_name : null);
  return isVenture({ client_name: clientName, project_name: projectName });
}

/**
 * A crisis (spec 7.2, rung 1): an open site incident, a client site down, an active compromise on a client site, or a
 * client's store or payment path erroring. Exported for the board's rule emergencies (spec 8.6), so the board and the ladder
 * call the same things critical. An exposed key is not a crisis (it is a risk cut, rung 2), and a key on an internal tool is
 * internal work (fix 2), so "Rotate the admin Citadel token" is never flagged.
 */
export function isCrisis(item: {
  title: string;
  tags: readonly string[];
  source?: PoolItem['source'];
  facts?: PoolItem['facts'];
  internal?: boolean;
  /** How old the item is; a crisis read only from its title counts while it is fresh (an old card's words are not a live crisis). */
  age_days?: number;
}): boolean {
  if (item.source === 'site_incident' || item.facts?.incident === true) return true;
  if (item.internal) return false;
  const tags = new Set(item.tags.map((t) => t.toLowerCase()));
  if (SITE_DOWN_TAGS.some((t) => tags.has(t)) || ACTIVE_COMPROMISE_TAGS.some((t) => tags.has(t))) return true;
  if (item.age_days !== undefined && item.age_days > CRISIS_TITLE_FRESH_DAYS) return false;
  if (emergencyReasons({ title: item.title, tags: [] }).includes('site_down')) return true;
  return ACTIVE_COMPROMISE_RE.test(item.title) || INCOME_LOSS_RE.test(item.title);
}

function isSecurity(item: PoolItem): boolean {
  const tags = tagSet(item);
  return SECURITY_TAGS.some((t) => tags.has(t)) || emergencyReasons({ title: item.title, tags: item.tags }).includes('security') || /\b(flaw|vulnerab\w*)\b/i.test(item.title);
}

/** An exposed key on a service that is easy to abuse, or one that sends as a client (fix 2). */
function isKeyRisk(item: PoolItem, internal: boolean): boolean {
  if (!KEY_EXPOSED_RE.test(item.title)) return false;
  return EASY_ABUSE_SERVICES_RE.test(item.title) || !internal;
}

/** A site update (spec 8.5): plugin, core or theme updates, or a card tagged as one. */
export function isSiteUpdate(item: PoolItem): boolean {
  const tags = tagSet(item);
  return tags.has('site-update') || tags.has('plugin-updates') || SITE_UPDATE_RE.test(item.title);
}

/** A client approval or a launch step: the work left when a project is at its finish (spec 7.6). */
export function isFinishStep(title: string | null | undefined, tags: readonly string[] | null | undefined): boolean {
  if ((tags ?? []).some((t) => FINISH_STEP_TAGS.includes(t.toLowerCase()))) return true;
  return FINISH_STEP_RE.test(title ?? '');
}

/** "At its finish": the project's open work is a client approval, a launch step, or 2 open tasks or fewer (spec 7.6). */
export function atFinish(project: PoolProject | null): boolean {
  return !!project && (project.open_task_count <= AT_FINISH_MAX_OPEN_TASKS || project.only_finish_left === true);
}

export function hasMoney(project: PoolProject | null): boolean {
  if (!project) return false;
  const { basis, amount } = project.money;
  if (basis === 'none' || basis === 'unknown') return false;
  return amount === null || amount > 0;
}

function isLeadAsk(item: PoolItem): boolean {
  if (!item.person) return false;
  return item.person.type === 'lead' || fact(item, 'lead') === true;
}

function leadHasMeeting(item: PoolItem, emails: ReadonlySet<string>): boolean {
  if (fact(item, 'meeting_booked') === true) return true;
  const email = typeof item.facts.from_email === 'string' ? item.facts.from_email.toLowerCase() : item.person?.key.startsWith('email:') ? item.person.key.slice(6) : null;
  return !!email && emails.has(email);
}

/**
 * Site upkeep that an alert email turned into a task (WPMU DEV, Wordfence: "re-enable the disabled updates"), with no
 * contact asking. The pool names the client as the person on any email task; nobody at the client waits on this one.
 */
function isUpkeepAlert(item: PoolItem): boolean {
  if (item.source !== 'task' || fact(item, 'task_source') !== 'email' || fact(item, 'requested_by_contact') === true) return false;
  return isSiteUpdate(item) || MAINTENANCE_RE.test(item.title) || UPKEEP_RE.test(item.title);
}

function isClientAsked(item: PoolItem): boolean {
  if (item.source === 'thread' && item.person && item.person.type === 'contact') return true;
  if (isUpkeepAlert(item)) return false;
  const src = fact(item, 'task_source');
  if (src === 'email' || src === 'portal') return true;
  if (fact(item, 'requested_by_contact') === true) return true;
  return !!item.person && item.person.type === 'contact';
}

/** Proactive work the client has now raised (spec 7.2, client_raised): it climbs "a bit", never up to client_waiting. */
function isClientRaised(item: PoolItem): boolean {
  return tagSet(item).has(CLIENT_RAISED_TAG);
}

/** Calendar days a sum has been owed: from the `owed_since` fact, else from when the item was made (spec 7.2, money_owed). */
export function owedDays(item: PoolItem, now: Date): number {
  const owed = typeof item.facts.owed_since === 'string' ? Date.parse(item.facts.owed_since) : NaN;
  const since = Number.isFinite(owed) ? owed : Date.parse(item.created_at);
  return Number.isFinite(since) ? Math.max(0, Math.floor((now.getTime() - since) / DAY_MS)) : 0;
}

/** A failed autopay whose own retries still run (spec 7.2, money_owed): fact `autopay: true`, or a title naming an autopay. */
function isAutopay(item: PoolItem): boolean {
  return fact(item, 'autopay') === true || AUTOPAY_RE.test(item.title);
}

/** A failed autopay (spec 7.4): under 14 days unpaid it is `money_owed`; at 14 days or more it ranks at `proactive_paid`. */
function moneyOwed(item: PoolItem, now: Date, via: string): Classification {
  const days = owedDays(item, now);
  if (days >= MONEY_OWED_LIFT_DAYS) return { rung: 'proactive_paid', reason: `money owed ${days} days (${via})` };
  return { rung: 'money_owed', reason: `money owed under ${MONEY_OWED_LIFT_DAYS} days (${via})` };
}

/** Spec 7.2: a staff member or client contact's open task is blocked by this item, or their question waits on him. */
function isPersonBlocked(item: PoolItem): boolean {
  if (fact(item, 'blocking_staff') === true || fact(item, 'blocking_contact') === true) return true;
  return item.source === 'question' && item.person?.type === 'staff';
}

function isAgentBlocked(item: PoolItem): boolean {
  return fact(item, 'asked_by_agent') === true || fact(item, 'blocking_agent') === true || item.person?.type === 'agent';
}

function hoursUntil(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (t - now.getTime()) / 3_600_000 : null;
}

function dueWithinBusinessDays(item: PoolItem, now: Date, days: number): boolean {
  const at = item.due?.at ?? (typeof item.facts.report_due_at === 'string' ? item.facts.report_due_at : null);
  if (!at) return false;
  const due = new Date(at);
  if (!Number.isFinite(due.getTime())) return false;
  if (due.getTime() <= now.getTime()) return true;
  return businessDaysLate(now, due) <= days;
}

function itemAgeDays(item: PoolItem, now: Date): number {
  const made = Date.parse(item.created_at);
  return Number.isFinite(made) ? Math.max(0, Math.floor((now.getTime() - made) / DAY_MS)) : 0;
}

/** Calendar days the item has been still: since the person started waiting, else since it was made. */
export function itemStillDays(item: PoolItem, now: Date): number {
  const since = Date.parse(item.waiting_since ?? item.created_at);
  return Number.isFinite(since) ? Math.max(0, Math.floor((now.getTime() - since) / DAY_MS)) : 0;
}

/**
 * The rung an item stands on before tier and age moves (spec 7.2). Ventures (`isVenture`) stay below client work: only a
 * crisis, a risk cut, or a person or agent blocked on him lifts one above `long_bet`.
 */
export function classifyItem(item: PoolItem, ctx: ClassifyContext): Classification {
  const override = overrideRung(item.tags);
  if (override === 'money_owed') return moneyOwed(item, ctx.now, 'tag priority:money-owed');
  if (override) return { rung: override, reason: `tag priority:${override.replace(/_/g, '-')}` };

  const internal = isInternalItem(item);
  const t = title(item);
  const project = ctx.project;

  if (isCrisis({ title: t, tags: item.tags, source: item.source, facts: item.facts, internal, age_days: itemAgeDays(item, ctx.now) })) return { rung: 'crisis', reason: 'site down, compromise or income stopping' };
  if (item.minutes <= RISK_CUT_MAX_MINUTES && isKeyRisk(item, internal)) return { rung: 'risk_cut', reason: 'exposed key that is easy to abuse' };

  if (isVentureItem(item, project)) {
    if (isPersonBlocked(item)) return { rung: 'person_blocked', reason: 'a person blocked on him (venture)' };
    if (isAgentBlocked(item)) return { rung: 'agent_blocked', reason: 'agents blocked on him (venture)' };
    return { rung: 'long_bet', reason: 'a venture' };
  }

  // A pitch to us is never a lead; one that is not about a venture is proactive work with no money (Mike, 2026-12-15).
  if (fact(item, 'pitch') === true) return { rung: 'proactive_free', reason: 'a pitch to us, not a lead' };

  // Admin first: a tagged admin card that pays something (a tax payment) is admin, not paying people.
  if (isAdminTask(item.tags) || fact(item, 'admin') === true) {
    const hours = item.due?.outside ? hoursUntil(item.due.at, ctx.now) : null;
    if (hours !== null && hours <= ADMIN_URGENT_HOURS) return { rung: 'admin_48h', reason: 'admin inside 48 hours of its deadline' };
    return { rung: 'admin_due', reason: 'admin with a deadline before the next admin day' };
  }
  if (PAY_PEOPLE_RE.test(t)) return { rung: 'pay_people', reason: 'paying people' };

  const finishing = atFinish(project) && hasMoney(project);
  if (finishing && project!.waits_on.who === 'client' && item.minutes <= FINISH_NUDGE_MAX_MINUTES && !internal && (NUDGE_RE.test(t) || item.source === 'thread')) {
    return { rung: 'finish_nudge', reason: 'a short nudge to the client a finishing project waits on' };
  }

  // An existing client's ask for new paid work sits just under fresh_lead (Mike, front session, 2026-12-15: "An existing client
  // asking to spend money should maybe be #6?" ... "Yeah"), meeting or not: they are already ours to answer.
  if (isLeadAsk(item) && fact(item, 'existing_client') === true) return { rung: 'client_paid_ask', reason: 'an existing client asking to spend money on new work' };
  if (isLeadAsk(item) && !leadHasMeeting(item, ctx.upcoming_meeting_emails)) return { rung: 'fresh_lead', reason: 'a lead waiting, no meeting booked' };
  if (isPersonBlocked(item)) return { rung: 'person_blocked', reason: 'a person blocked on him' };

  // The finishing step is Mike's own step: not an agent's question, and not a follow-up while the project waits on him.
  if (finishing && !isAgentBlocked(item) && !(FOLLOW_UP_RE.test(t) && project!.waits_on.who !== 'client')) {
    return { rung: 'finish_step', reason: 'the step that finishes a project with money' };
  }
  if (fact(item, 'invoice_ready') === true || fact(item, 'milestone_triggered') === true || SEND_INVOICE_RE.test(t)) {
    return { rung: 'finish_step', reason: 'an invoice to send' };
  }

  if (isAgentBlocked(item)) return { rung: 'agent_blocked', reason: 'agents blocked on him' };

  if (item.source === 'meeting') {
    if (fact(item, 'client_meeting') === true) return { rung: 'client_waiting', reason: 'prep for a client meeting' };
    if (!internal) return { rung: 'quote_new', reason: 'prep for a prospect meeting' };
  }

  // A quote ask is new paid work even when the client wrote it (spec 7.2, quote_new); any other ask of theirs waits on an answer.
  if ((!internal || isLeadAsk(item)) && (QUOTE_RE.test(t) || isLeadAsk(item))) return { rung: 'quote_new', reason: 'new paid work to quote' };
  if (!internal && isClientRaised(item)) return { rung: 'client_raised', reason: 'proactive work the client has now raised' };
  if (!internal && isClientAsked(item)) return { rung: 'client_waiting', reason: 'a client or partner waiting' };

  if (atFinish(project) && project!.money.basis === 'none' && !internal) return { rung: 'finish_free', reason: 'a project step with no money at the finish' };
  if (internal && (fact(item, 'blocking_client') === true || fact(item, 'clears_client') === true)) {
    return { rung: 'internal_clears', reason: 'internal work that clears a client project' };
  }
  if (!internal && REPORT_RE.test(t) && dueWithinBusinessDays(item, ctx.now, REPORT_DUE_BUSINESS_DAYS)) return { rung: 'reports_due', reason: 'a client report that is due' };

  const tags = tagSet(item);
  if (FAILED_AGENT_TAGS.some((f) => tags.has(f))) return { rung: 'failed_agent', reason: 'a failed agent run' };

  // Money owed (spec 7.2 and 7.4): a failed autopay's own retries run, so it waits at money_owed for 14 days; money a person
  // must chase (a declined renewal, unpaid hosting, a recovery email) ranks at proactive_paid from day one.
  if (isAutopay(item)) return moneyOwed(item, ctx.now, 'a failed autopay');
  if (MONEY_CHASE_RE.test(t) || fact(item, 'owed_since') !== null) return { rung: 'proactive_paid', reason: 'money a person must chase' };

  let rung: RungId;
  let reason: string;
  if (!internal && (isSiteUpdate(item) || isSecurity(item) || MAINTENANCE_RE.test(t) || UPKEEP_RE.test(t))) {
    rung = 'maintenance';
    reason = 'updates or non-urgent security on a client site';
  } else if (!internal && (hasMoney(project) || fact(item, 'brings_money') === true)) {
    rung = 'proactive_paid';
    reason = 'proactive work that brings in money';
  } else if (internal && (fact(item, 'triage') === true || fact(item, 'project_status') === 'in_progress')) {
    rung = 'internal_now';
    reason = 'internal work that pays back now';
  } else if (!internal) {
    rung = 'proactive_free';
    reason = 'proactive work with no money';
  } else {
    rung = 'internal_other';
    reason = 'other internal work';
  }

  if ((rung === 'proactive_free' || rung === 'internal_other') && itemStillDays(item, ctx.now) >= CLUTTER_DAYS) {
    return { rung: 'clutter', reason: `still ${CLUTTER_DAYS} days or more` };
  }
  return { rung, reason };
}

export { isSecurity as isSecurityItem };
