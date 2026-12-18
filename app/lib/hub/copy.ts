/**
 * Every word the hub shows (spec 4.5, 10 "Words"): no dashes, no score, no streak, no rung, no internal word, no age as
 * shame. Shared by the routes and the screens, so it imports nothing server only. A copy test scans this file.
 */
import type { HubKind, HubListKey, HubStatus, NotNowReason, WrongReason } from './types';

export const HUB_TITLE = 'Citadel';
export const HUB_NAV_LABEL = 'New dashboard';
export const OLD_BOARD_LABEL = 'The old board';

export const NOT_NOW_REASONS: readonly { id: NotNowReason; label: string }[] = [
  { id: 'too_big', label: 'Too big for today' },
  { id: 'waiting_other', label: 'Waiting on something else' },
  { id: 'need_info', label: 'Need more information' },
  { id: 'wrong_day', label: 'Wrong day for it' },
  { id: 'someone_else', label: 'Should go to someone else' },
];

export const WRONG_REASONS: readonly { id: WrongReason; label: string }[] = [
  { id: 'already_done', label: 'Already done' },
  { id: 'duplicate', label: 'Duplicate' },
  { id: 'not_mine', label: 'Not mine' },
  { id: 'out_of_date', label: 'Out of date' },
];

export function notNowReasonLabel(id: string): string {
  return NOT_NOW_REASONS.find((r) => r.id === id)?.label ?? id;
}

export function wrongReasonLabel(id: string): string {
  return WRONG_REASONS.find((r) => r.id === id)?.label ?? id;
}

/** The kind label on a card head. */
export function kindLabel(kind: HubKind, internal: boolean): string {
  if (kind === 'project') return internal ? 'Our project' : 'Project';
  return {
    incident: 'Site down',
    deal: 'Deal',
    client: 'Client',
    person: 'Person',
    item: 'To do',
    admin: 'Admin',
    emails: 'Emails',
    money: 'Money owed',
    group: 'Group',
  }[kind];
}

export const ADMIN_TITLE = 'Admin';
export const EMAILS_TITLE = 'Emails that need you';
export const MONEY_TITLE = 'Money owed to us';

export const STATUS: Record<'down' | 'go' | 'wait' | 'stuck' | 'plain', HubStatus> = {
  down: { word: 'Down', shape: 'down' },
  go: { word: 'Your move', shape: 'go' },
  wait: { word: 'Waiting on client', shape: 'wait' },
  stuck: { word: 'Stuck', shape: 'stuck' },
  plain: { word: 'Moving', shape: 'plain' },
};

export const SECTION = {
  now: 'Needs you now',
  today: 'Today',
  counted: 'Everything else that needs you, counted',
  countedNote: 'Each number is the full count of that kind, including today’s picks. Tap one for the plain list.',
  newSpot: 'New',
  newEmpty: 'Nothing new since the morning list.',
  ready: 'Ready for you',
  questions: 'Open questions',
  emails: 'Emails',
  noProject: 'No project',
};

export const COUNTED_LABEL: Record<Exclude<HubListKey, 'projects' | 'new' | 'incident'>, string> = {
  deal: 'Deals',
  clientproject: 'Client projects',
  client: 'Client requests',
  own: 'Our own projects',
  emails: 'Emails',
  money: 'Money owed',
  admin: 'Admin',
};

export const LIST_TITLE: Record<HubListKey, string> = {
  deal: 'Deals',
  clientproject: 'Client projects',
  client: 'Client requests',
  own: 'Our own projects',
  emails: 'Emails that need you',
  money: 'Money owed to us',
  admin: 'Admin',
  incident: 'Sites down',
  projects: 'Active projects',
  new: 'New',
};

export const NOT_WAITING_ON_YOU = 'Not waiting on you';
export const NO_RUN_YET = 'This morning’s list is not built yet.';
export const NOTHING_HERE = 'Nothing is waiting for you right now.';
export const NOTHING_LEFT = 'Nothing is left here.';
export const COULD_NOT_READ = 'could not read';
export const OPEN_FULL_PROJECT = 'Open the full project';
export const OPEN_THREAD = 'Open the thread';

/** What the screen says when a tap on an answer could not be recorded (task 2fa90cb1): never silence. */
export function answerNotSavedText(why: string | null | undefined): string {
  const reason = (why ?? '').trim();
  return reason && reason !== 'Request failed' ? `Your answer was not saved: ${reason} Try again, or answer it on the card.` : 'Your answer was not saved. Try again, or answer it on the card.';
}
export const BACK = 'Back to the main screen';

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "This morning's list. Built 5:00 am today, Thu Dec 17. Read from Citadel 9:41 am." */
export function trustLine(builtAt: string | null, readAt: string, timezone: string, now = new Date()): string {
  const read = `Read from Citadel ${clock(readAt, timezone)}.`;
  if (!builtAt) return `${NO_RUN_YET} ${read}`;
  const sameDay = dayKey(builtAt, timezone) === dayKey(now.toISOString(), timezone);
  return `This morning’s list. Built ${clock(builtAt, timezone)}${sameDay ? ' today' : ''}, ${weekdayLabel(builtAt, timezone)}. ${read}`;
}

/** "5:00 am" */
export function clock(iso: string, timezone: string): string {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
  return s.replace(/\s*AM$/i, ' am').replace(/\s*PM$/i, ' pm');
}

/** "Thu Dec 17" */
export function weekdayLabel(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso)).replace(',', '');
}

/** "Fri, Dec 18" */
export function returnDayLabel(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso));
}

/** "Dec 12" */
export function shortDate(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'short', day: 'numeric' }).format(new Date(iso));
}

function dayKey(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** "51 waiting on others. 2 moving without you. 3 put off." */
export function restLine(rest: { waiting_on_others: number; moving_without_you: number; held_for_admin_day: number; put_off: number }): string {
  const parts = [`${rest.waiting_on_others} waiting on others.`, `${rest.moving_without_you} moving without you.`];
  if (rest.held_for_admin_day > 0) parts.push(`${rest.held_for_admin_day} held for admin day.`);
  parts.push(`${rest.put_off} put off.`);
  return parts.join(' ');
}

export function todayLine(n: number): string {
  return n === 0 ? 'Nothing else is picked for today.' : `${plural(n, 'thing')} picked for today.`;
}

export function minutesText(m: number | null): string | null {
  return m ? `About ${m} min` : null;
}

export function insideText(inside: { tasks: number; questions: number; emails: number }): string {
  const parts: string[] = [];
  if (inside.tasks) parts.push(plural(inside.tasks, 'task'));
  if (inside.questions) parts.push(plural(inside.questions, 'question'));
  if (inside.emails) parts.push(plural(inside.emails, 'email'));
  return parts.join(', ');
}

export function quietSinceText(label: string): string {
  return `Quiet since ${label}`;
}

export function waitingText(name: string): string {
  return `Waiting on ${name}`;
}

export function newCountText(n: number): string {
  return `${n} new`;
}

export function moreText(n: number): string {
  return `and ${n} more`;
}

export function selectedBar(n: number): string {
  return `${n} selected.`;
}

export const BUTTON = {
  notNow: 'Not now',
  wrong: 'This shouldn’t be here',
  remove: 'Remove',
  cancel: 'Cancel',
  clear: 'Clear',
  undo: 'Undo',
  answer: 'Answer',
  close: 'Close',
};

export const SHEET = {
  notNowTitle: 'Not now',
  notNowLead: 'Why, if you like. Pick any that fit.',
  notNowReturn: 'The system picks the day it comes back.',
  wrongTitle: 'This shouldn’t be here',
  wrongLead: 'Why it does not belong on your screen.',
  noteLabel: 'A note, if you like',
  putOffTwice: 'Put off twice. A third time sends it to Dox.',
};

/** The toast after a Not now (7.1). */
export function notNowToast(result: { return_at: string | null; handed_to_dox: boolean; held_by_date: boolean; new_cleared: boolean }[], timezone: string, now = new Date()): string {
  const n = result.length;
  if (result.some((r) => r.handed_to_dox)) return 'Put off three times. It goes to Dox to split, drop or reassign.';
  if (result.every((r) => r.new_cleared)) return n === 1 ? 'Cleared from New. It stays in its card.' : `Cleared ${n} from New. They stay in their cards.`;
  const back = result.map((r) => r.return_at).filter((v): v is string => !!v).sort()[0] ?? null;
  if (!back || new Date(back).getTime() <= now.getTime()) return 'It has a date coming up, so it stays in front of you.';
  return `Cleared ${n}. Back in front of you ${returnDayLabel(back, timezone)}.`;
}

export const WRONG_TOAST = 'Removed. Dox hears why.';
export const UNDONE_TOAST = 'Put back.';

/** The internal comment a handoff posts on its card (7.3), with Dox mentioned. No mention of Mike. */
export function handoffComment(kind: 'third_not_now' | 'wrong', wrongReason: string | null, reasons: string[], note: string | null): string {
  const head = kind === 'third_not_now' ? 'Mike put this off three times.' : `Mike marked this as not belonging on his screen: ${wrongReasonLabel(wrongReason ?? '')}.`;
  const why = reasons.length ? ` His reasons: ${[...new Set(reasons)].map(notNowReasonLabel).join(', ')}.` : '';
  const said = note ? ` His note: "${note}".` : '';
  return `@Dox ${head}${why}${said} Split it, drop it, reassign it, or close it on proof. ~ Bast`;
}

export const HANDOFF_UNDONE_COMMENT = 'Mike undid this. Nothing to do. ~ Bast';

/** The training note on an email ask closed by "This shouldn't be here" (7.2). */
export function wrongEmailNote(reason: string, note: string | null): string {
  return `Not for Mike: ${wrongReasonLabel(reason)}.${note ? ` ${note}` : ''}`;
}

export const ADMIN_HEADS = {
  bills: 'Bills and paperwork',
  books: 'The books',
  triage: 'Triage',
  system: 'How the system runs',
  keys: 'Keys and switches',
  other: 'Other admin',
};

/** Small words the screens need that the lists above do not hold (added with the screens). */
export const UI = {
  next: 'Next:',
  from: 'From',
  received: 'Received',
  showDetails: 'Show details',
  hideDetails: 'Hide details',
  draftReady: 'Draft ready',
  task: 'Task',
  question: 'Question',
  email: 'Email',
  report: 'Report',
  note: 'Note',
  site: 'Site',
  yourAnswer: 'Your answer',
  answers: 'Answers',
  selectRow: 'Select',
  domain: 'Domain',
  downSince: 'Down since',
  lastChecked: 'Last checked',
  doneLabel: 'Done',
  dateLabel: 'Date',
  waitingLabel: 'Waiting',
  client: 'Client',
  stage: 'Stage',
  status: 'Status',
  myWork: 'My work view',
  fullScreen: 'Full screen',
  openInCitadel: 'Open in Citadel',
  loading: 'Loading',
  couldNotLoad: 'This did not load. Try again in a moment.',
  tryAgain: 'Try again',
  newTag: 'New',
};

export function putOffText(bumps: number): string {
  return bumps === 2 ? 'Put off twice' : `Put off ${bumps} times`;
}

export function doneText(done: number, total: number): string {
  return `${done} of ${total} done`;
}

export function cardNotNowLabel(title: string): string {
  return `${BUTTON.notNow}: ${title}`;
}

// ------------------------------------------------------------------------------------------------ incidents (step 3, 9.1)

/** An incident's title until a person renames it (3.2). */
export function incidentTitle(domain: string): string {
  return `${domain} is down`;
}

/** The timeline lines the system writes itself (9.1.1, 9.1.2). */
export const INCIDENT_LINE = {
  openedWatchdog: (domain: string) => `The watchdog found ${domain} down.`,
  openedMail: (domain: string) => `An alert mail named ${domain}, and a check found it down.`,
  openedOther: (domain: string) => `${domain} was reported down.`,
  alsoWatchdog: 'The watchdog reports it down too.',
  alsoMail: 'An alert mail names it too.',
  checkDown: 'Checked again: still down.',
  checkUp: 'Checked again: it answers.',
  answersAgain: (domain: string) => `${domain} answers again.`,
  mailHandled: 'The alert mail was handled. The last check found it down.',
  taskLinked: (title: string) => `Task: ${title}`,
  closed: {
    fixed: 'Closed as fixed.',
    false_alarm: 'Closed as a false alarm.',
    mike: 'Closed by Mike.',
    watchdog_closed: 'Closed: the site answers again.',
  } as Record<string, string>,
  taskNotClosed: (title: string) => `Not closed with the incident: ${title}. Another run holds it, or it cannot move to done.`,
};

/** The comment each task inside gets when the incident closes (9.1.2). */
export const CLOSED_WITH_INCIDENT_COMMENT = 'Closed with the incident. ~ Bast';

/** The screen's words for the timeline (9.1.3). */
export const INCIDENT_UI = {
  timeline: 'What happened',
  noEvents: 'Nothing is on the timeline yet.',
  openLink: 'Open',
  openDraft: 'Open the draft',
  draftNote: (client: string | null) => `A note to ${client ?? 'the client'} is drafted in your inbox`,
  draftOnly: 'A draft for you. Nothing was sent.',
  closeButton: 'Close the incident',
  closeConfirm: 'Close it, and the tasks inside it, as fixed?',
  closeYes: 'Close it',
  closedToast: 'Incident closed.',
  closedState: 'Closed',
  closedOn: 'Closed',
  by: (who: string) => `by ${who}`,
};

export const STATUS_CLOSED: HubStatus = { word: 'Closed', shape: 'plain' };

/** Step 4 (9.2): the eight stages of a deal, in order (9.2.1). */
export const DEAL_STEPS: readonly string[] = ['Reach out', 'Conversation', 'Scoping', 'The number', 'Proposal', 'Waiting', 'Yes or no', 'Signed'];

/** The deal screen's words (9.2, 6.3). */
export const DEAL_UI = {
  whereItIs: 'Where it is',
  now: 'Now',
  facts: 'The facts',
  client: 'Client',
  workType: 'Type of work',
  ask: 'The ask',
  range: 'Price range',
  price: 'Price',
  priceNotSet: 'Not set yet',
  priceChosen: 'chosen from the options',
  stage: 'Stage',
  daysInStage: 'Days in this stage',
  next: 'Next step',
  options: 'Three price options',
  optionsNone: 'The three price options are not written yet. Bast writes them the morning after the deal shows up.',
  optionsHint: 'Tap one, then use it.',
  useThis: 'Use this price',
  unpick: 'Clear the price',
  optionNames: { lean: 'Lean', recommended: 'Recommended', full: 'Full' } as Record<string, string>,
  basis: 'Priced from',
  noQuote: 'This sets the price on the deal for you. Nothing is sent to the client.',
  followups: 'Follow-ups',
  followupScheduled: (day: string) => `Follow-up on ${day}`,
  followupDrafted: (day: string) => `Follow-up on ${day}, drafted for you`,
  followupDue: (day: string) => `Follow-up due ${day}. The draft is being written.`,
  openDraft: 'Open the draft',
  draftOnly: 'A draft for you. Nothing was sent.',
  inside: 'Inside this deal',
  openFull: 'Open the full deal',
  stepOf: (n: number, total: number, label: string) => `Step ${n} of ${total}: ${label}`,
  days: (n: number) => (n === 1 ? '1 day' : `${n} days`),
  whoseMike: 'you',
  whoseClient: 'the client',
  pickedToast: (price: string) => `Price set to ${price}. Nothing was sent.`,
  unpickedToast: 'Price cleared. Nothing was sent.',
};

/** "$4,500" (whole dollars when there are no cents). */
export function money(amount: number): string {
  const cents = Math.round(amount * 100) % 100 !== 0;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 }).format(amount);
}

/** "$3,000 to $6,500" */
export function moneyRange(low: number | null, high: number | null): string | null {
  if (low === null && high === null) return null;
  if (low === null || high === null || low === high) return money((low ?? high)!);
  return `${money(low)} to ${money(high)}`;
}

/** Step 5 (9.3): the Money owed words. Plain, the amount and nothing else about price; no dashes. */
export const MONEY_UI = {
  amountNotRead: 'amount not read',
  dateNotRead: 'date not read',
  since: (day: string) => `since ${day}`,
  days: (n: number) => (n === 1 ? '1 day' : `${n} days`),
  invoice: (doc: string | null) => (doc ? `Invoice ${doc}` : 'An invoice'),
  stripe: { failed: 'Hosting payment failed', overdue: 'Hosting payment overdue', canceled: 'Hosting payment canceled' } as Record<string, string>,
  paymentStop: 'Hosting payment stopped',
  stopped30: 'Payment stopped 30 days ago',
  total: 'Owed in all',
  count: (n: number) => (n === 1 ? '1 thing owed' : `${n} things owed`),
  cardLine: (n: number, total: string | null) => (total ? `${n === 1 ? '1 thing owed' : `${n} things owed`}, ${total} in all` : n === 1 ? '1 thing owed' : `${n} things owed`),
  who: 'Who',
  howMuch: 'How much',
  howLong: 'How long',
  reminder: 'Reminder',
  openDraft: 'Open the drafted reminder',
  draftOnly: 'A draft in your inbox. Nothing was sent.',
  noDraftYet: 'The reminder is drafted the next morning.',
  draftOldAmount: 'The drafted reminder names an older amount. A new one is drafted the next morning.',
  noDraftNeeded: 'The day 3 and day 14 reminders were drafted for you.',
  day30: 'Day 30',
  takeOffline: 'Take the site offline',
  takeOfflineConfirm: (who: string) => `Take ${who}’s site offline? This answers the day 30 question, and Bast takes the site down after your tap.`,
  takeOfflineYes: 'Yes, take it offline',
  takeOfflineNo: 'Not yet',
  takeOfflineToast: 'Answered. Bast takes the site offline next.',
  takeOfflineNoQuestion: 'The day 30 question is not open, so there is nothing to tap.',
  openTask: 'Open the task',
  couldNotRead: (what: string) => `${what} could not be read just now.`,
  sourceInvoices: 'QuickBooks invoices',
  sourceStripe: 'Stripe alerts',
  sourceStops: 'Stopped hosting payments',
  sourceDrafts: 'Drafted reminders',
  nothing: 'Nothing is owed to us right now.',
};

/** "Nov 13" for a civil date (YYYY-MM-DD), read as that day wherever the screen is. */
export function ymdLabel(ymd: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${ymd}T00:00:00.000Z`));
}
