/**
 * The Quest Board's words (task 95cfe4ed; spec 3.1, 4.5, 6.2). Labels and empty states live here so every version of the
 * screen says the same thing. The writing standard applies: no dashes in UI copy.
 */

import type { AskKind } from './types';

/** Size words for a card's minutes (spec 6.2). */
export function sizeWords(minutes: number): string {
  if (minutes < 8) return 'A few minutes';
  if (minutes < 20) return 'About 15 minutes';
  if (minutes < 45) return 'About half an hour';
  if (minutes < 90) return 'About an hour';
  const halfHours = Math.round(minutes / 30) / 2;
  return `About ${halfHours % 1 === 0 ? halfHours.toFixed(0) : halfHours.toFixed(1)} hours`;
}

export const QUEST_COPY = {
  untitled: 'A card from Bast',
  siteDown: (name: string) => `${name} is down`,
  links: {
    card: 'Open the card',
    site: 'The site',
    preview: 'The preview',
    project: 'The project',
  },
  actions: {
    handled: 'Handled',
    not_emergency: 'Not an emergency',
    answer: 'Answer',
    talk: 'Talk it through',
    accept: 'Accept',
    reject: 'Send it back',
    send: 'Send',
    send_short: 'Send the short one',
    open: 'Open',
    done: 'Done',
    not_today: 'Not today',
    tomorrow: 'Tomorrow',
    reopen: 'Undo',
  },
  empty: {
    board: 'Nothing on the board yet. Bast fills it at the check-in.',
    cleared: 'Board cleared.',
    summaryPart: 'Could not read',
  },
} as const;

/**
 * The screen's own words (task e9886593): what every version of the board says around the cards. Versions theme the look,
 * never these words, except the battle lines each themed bar owns below.
 */
export const QUEST_SCREEN_COPY = {
  /** What a card asks of Mike. A plain to-do carries no label: every card on his board is his (task 3d0e45c7). */
  askKind: {
    decide: 'A call to make',
    answer: 'Needs your words',
    review: 'Look it over',
    send: 'Ready to send',
    do: null,
    read: 'Worth a read',
  } as Record<AskKind, string | null>,
  emergency: 'Emergency',
  finished: 'Finished',
  later: 'Not today',
  talkRequested: 'Talk it through asked',
  due: (date: string) => `Due ${date}`,
  tiles: {
    money: 'Owed to us',
    moneyLine: (count: number) => (count === 1 ? '1 invoice' : `${count} invoices`),
    moneyOldest: (days: number) => `oldest ${days} days`,
    pipeline: 'Sales pipeline',
    pipelineLine: (lead: number, proposal: number, contract: number) => `${lead} lead, ${proposal} proposal, ${contract} contract`,
    projects: 'Projects',
    projectsLine: (queue: number, suspended: number) => `${queue} queued, ${suspended} paused`,
    triage: 'Triage',
    triageLine: 'waiting for your release',
    content: 'Content stalled',
    contentLine: 'pieces in production',
  },
  calendar: {
    title: 'Today',
    none: 'No meetings today',
    allDay: 'All day',
    join: 'Join',
    now: 'Now',
    span: (start: string, end: string) => `${start} to ${end}`,
    free: (minutes: number) => (minutes >= 60 ? `${Math.round((minutes / 60) * 2) / 2} hours free` : `${minutes} minutes free`),
  },
  text: {
    answerTitle: 'Your answer',
    rejectTitle: 'What should change?',
    submitAnswer: 'Send the answer',
    submitReject: 'Send it back',
    cancel: 'Cancel',
    placeholder: 'Type it the way you would say it',
  },
  /** The card's details box (task c7bf76df): the way to dig deeper on any card, and a question's options in plain words. */
  details: {
    open: 'Details',
    close: 'Close',
    whatItIs: 'What this is about',
    options: 'Your options',
    recommended: 'Recommended',
    why: 'Why Bast recommends it',
    pick: 'Choose this',
    leadsTo: 'What happens',
    noConsequence: 'No more detail was written for this option.',
    email: 'The email',
    emailFrom: (from: string, subject: string) => `${from}: ${subject}`,
    noGist: 'No summary was written for this message.',
    bastRead: 'Bast read it as',
    suggested: 'Suggested answer',
    draft: 'The draft Bast wrote in Gmail',
    links: 'Dig deeper',
    noLinks: 'Nothing is linked to this card yet.',
  },
  toast: {
    talk: 'Bast will talk it through with you.',
    notToday: 'Moved to the end for today.',
    tomorrow: 'Off today. It comes back first tomorrow.',
    notEmergency: 'Back in line.',
    failed: 'That did not go through',
    questionChanged: 'That question changed since the board loaded. Read it again, then answer.',
  },
  progress: (done: number, total: number) => `${done} of ${total} down`,
  loadFailed: 'Could not read the board.',
  nav: { board: 'Quest Board', jump: 'Jump to a card', back: 'Back', forward: 'Forward' },
  retry: 'Try again',
  /** The themed battle bars (spec 4.3): the numbers are the shared minutes; only these words change per theme. */
  battle: {
    ring: {
      title: 'The Ring resists',
      progress: (done: number, goal: number) => `${done} of ${goal} minutes toward the fire`,
      left: (m: number) => `${m} minutes of shadow left`,
      won: 'Into the fire. The Ring is unmade today.',
      freeUnknown: 'Calendar unread, so the goal is the whole board',
    },
    arcade: {
      you: 'RESHI',
      foe: 'THE BACKLOG',
      ko: 'K.O.',
      combo: (n: number) => (n === 1 ? '1 HIT' : `${n} HIT COMBO`),
      timer: 'FREE',
      left: (m: number) => `${m} min to win`,
      won: 'YOU WIN',
    },
  },
  versions: {
    a: 'The Deck',
    b: 'The Ring',
    c: 'The Arcade',
    d: 'The Ledger',
  },
  minutes: (n: number) => (n >= 60 ? `${Math.floor(n / 60)}h ${n % 60 ? `${n % 60}m` : ''}`.trim() : `${n}m`),
} as const;

export interface CardNames {
  client?: { name: string } | null;
  project?: { name: string } | null;
  site?: { name: string } | null;
}

function namesOf(card: CardNames): string[] {
  return [card.client?.name, card.project?.name, card.site?.name]
    .filter((n): n is string => typeof n === 'string')
    .map((n) => n.trim())
    .filter((n) => n.length >= 3);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when the text names the client, project or site the card already shows (Mike's card rule, spec 3.1): the writer must
 * not send "This is work on Thermalnetics". A whole-word, case-insensitive match; names under three characters are ignored.
 */
export function restatesCard(text: string | null | undefined, card: CardNames): boolean {
  if (!text) return false;
  return namesOf(card).some((name) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(name)}($|[^\\p{L}\\p{N}])`, 'iu').test(text));
}

/**
 * A title with a leading client, project or site name taken off ("Thermalnetics: homepage review" reads "homepage review"),
 * so a card title never restates what the card already shows. A title that is only the name is left as it is.
 */
export function stripCardPrefix(title: string, card: CardNames): string {
  let out = title.trim();
  for (const name of namesOf(card)) {
    const m = out.match(new RegExp(`^${escapeRe(name)}\\s*(?::|\\||\\s[-\\u2013\\u2014]\\s)\\s*`, 'i'));
    if (m && out.length > m[0].length) out = out.slice(m[0].length).trim();
  }
  return out;
}
