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
/** Mike's words on a change made from chat (task 181b9b49). */
export const MAX_WORDS = 2000;
/** The lowest place a card can be put on Today. */
export const MAX_PLACE = 50;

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

/** Step 5 (9.3.1): a QuickBooks invoice is money owed on the hub once it is more than this many days past due. No upper cut. */
export const MONEY_INVOICE_LATE_DAYS = 30;
/** Invoice states that still owe money (the QuickBooks sync writes open, paid, overdue, void). */
export const MONEY_OPEN_INVOICE_STATUSES: readonly string[] = ['open', 'overdue'];
/**
 * QuickBooks invoices Mike waived but that stay open there (the card that would have voided them was abandoned), so the sync
 * keeps writing them as owed. They are never money owed on the hub and never get a reminder draft. Red House Press invoices
 * 3068, 3069, 3338 and 3339 [Mike, October 2026: "back invoices waived by Mike in October", quoted by Dox on card c137f521;
 * task 0709203e]. Keyed by QuickBooks invoice id, which is unique; add a line here when he waives another.
 */
export const MONEY_WAIVED_QBO_INVOICE_IDS: readonly string[] = ['12032', '12033', '14330', '14331'];
/** A task tagged with one of these is money work: its unit belongs on the Money owed card (4.2). */
export const MONEY_TAG = 'billing-alert';
/**
 * The Stripe pilot's alert tasks (task 90f0727a; its spec 5.2): `billing-alert`, `stripe-alert:<stripe id>` (the dedupe key)
 * and `stripe-kind:<failed|overdue|canceled>`, titled "<Client>: hosting payment failed on <date> ($<amount>)", "... overdue
 * since <date> ...", "... canceled on <date> ...". A tag holds at most 50 characters, so the kind is its own tag.
 */
export const STRIPE_ALERT_PREFIX = 'stripe-alert:';
export const STRIPE_KIND_PREFIX = 'stripe-kind:';
export const STRIPE_KINDS: readonly string[] = ['failed', 'overdue', 'canceled'];
export const MONEY_TAG_PREFIX = 'payment-stop:';
/**
 * The payment-stop clock's day 30 task for Mike (task 498a703c) is tagged `payment-stop:day30`, its reminder tasks
 * `payment-stop:reminder`, and the site is the task's own site. A tag holds at most 50 characters, so the spec's
 * `payment-stop:day30:<site id>` cannot be stored; a longer form with a short suffix is read the same way.
 */
export const PAYMENT_STOP_DAY30_TAG = 'payment-stop:day30';
/** The reminder pass skips a client with a payment-stop reminder task this recent. */
export const PAYMENT_STOP_REMINDER_TAG = 'payment-stop:reminder';
export const MONEY_REMINDER_QUIET_DAYS = 14;
/** The option id on the day 30 question that takes the site offline. A label naming offline or down is read the same way. */
export const TAKE_OFFLINE_OPTION_ID = 'take_offline';
export const TAKE_OFFLINE_LABEL_RE = /\boffline\b|\btake (?:it|the site) down\b/i;
