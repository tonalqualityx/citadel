/**
 * The hub's constants (spec 10 "Config and secrets"): return days, caps, admin heads. One place, so a change is one line.
 */
import { ADMIN_HEADS } from './copy';

/** The hour a put-off item comes back, in his zone (7.1). */
export const RETURN_HOUR = 5;
/** Business days after the Not now each bump returns on (7.1): bump 1 the next business day, bump 2 three later. */
export const RETURN_BUSINESS_DAYS: Record<1 | 2, number> = { 1: 1, 2: 3 };
/** From this bump on the key goes to Dox (7.3). */
export const HANDOFF_BUMP = 3;
/** The longest a handed off key stays hidden before it comes back on its own (7.3). */
export const HANDOFF_HOLD_BUSINESS_DAYS = 10;
/** A put-off incident comes back this many hours later (7.1). */
export const INCIDENT_RETURN_HOURS = 2;

/** Today's picks (4.3). */
export const TODAY_CAP = 5;
/** The New spot (7.4). */
export const FRESH_CAP = 8;
/** New spot start on first load: that moment less this many days (3.1). */
export const NEW_FROM_DAYS = 2;
/** "Quiet since" shows only past this many days (4.5, 7.5). */
export const QUIET_DAYS = 7;

/** The most keys one tap may carry (5.4). */
export const MAX_KEYS = 50;
export const MAX_NOTE = 500;

/** Rungs that make a unit a deal in step 1 (4.2). */
export const DEAL_RUNGS: readonly string[] = ['fresh_lead', 'client_paid_ask', 'quote_new'];
/** The tag a task carries when the run treats it as a crisis (4.2). */
export const CRISIS_TAG = 'priority:crisis';

/** Report pages live here and nowhere else (5.5). */
export const REPORT_URL_PREFIX = 'https://reports.becomeindelible.com/';

/** Admin heads on the Admin inner screen (6.3), first match wins. */
export const HUB_ADMIN_HEADS: readonly { key: keyof typeof ADMIN_HEADS; title: string; test: (i: { type: string; tags: string[]; email_intent: string | null; triage: boolean; title: string }) => boolean }[] = [
  { key: 'bills', title: ADMIN_HEADS.bills, test: (i) => i.type === 'email' && i.email_intent === 'admin' },
  { key: 'books', title: ADMIN_HEADS.books, test: (i) => i.tags.includes('bookkeeping') },
  { key: 'triage', title: ADMIN_HEADS.triage, test: (i) => i.triage },
  { key: 'system', title: ADMIN_HEADS.system, test: (i) => i.tags.includes('system') || i.tags.includes('machine') },
  { key: 'keys', title: ADMIN_HEADS.keys, test: (i) => i.tags.some((t) => t === 'secret-drop' || t.startsWith('secret:')) || /\b(key|token|password)\b/i.test(i.title) },
  { key: 'other', title: ADMIN_HEADS.other, test: () => true },
];

/**
 * A known single step fix stays one emergency task with no incident (9.1.1): an expired or failing certificate, a plugin or
 * theme to switch off or roll back, a domain to renew. Anything else that says a site is down is an outage of unknown cause.
 */
export const KNOWN_FIX_RE =
  /\b(ssl|tls|certificate|cert)\b[^.]{0,40}\b(expired?|expiring|renew\w*|invalid)\b|\b(expired?|expiring|renew\w*)\b[^.]{0,40}\b(ssl|tls|certificate|cert|domain)\b|\bdomain\b[^.]{0,40}\b(expired?|expiring|lapsed|renew\w*)\b|\b(deactivate|disable|switch off|turn off|roll ?back)\b[^.]{0,40}\b(plugin|theme)\b|\b(plugin|theme)\b[^.]{0,40}\b(deactivate|disable|switch off|turn off|roll ?back)\b/i;

/** The mail feed reads incidents closed this many days ago or less (9.1.4). */
export const INCIDENT_FEED_CLOSED_DAYS = 2;

/**
 * Step 4 (9.2.2): mailboxes a sales item must have come into to be a deal. Anything else (the publications' own inboxes) is
 * publication mail and never a deal.
 */
export const HUB_DEAL_MAILBOX_DOMAINS: readonly string[] = ['becomeindelible.com', 'whoismikedion.com'];
/** Accord statuses that are no longer an open deal (9.2.2). */
export const CLOSED_DEAL_STATUSES: readonly string[] = ['lost', 'signed', 'active'];
/** A follow-up clock runs this many business days from our last message on the deal's thread (9.2.6). */
export const DEAL_FOLLOWUP_BUSINESS_DAYS = 5;
/**
 * A last message older than this many business days starts no follow-up clock: the deal has gone cold, and a clock that would
 * fire at once would only put an old thread in front of Mike.
 */
export const DEAL_FOLLOWUP_MAX_AGE_BUSINESS_DAYS = 10;
