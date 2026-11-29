/**
 * The Quest Board's words (task 95cfe4ed; spec 3.1, 4.5, 6.2). Labels and empty states live here so every version of the
 * screen says the same thing. The writing standard applies: no dashes in UI copy.
 */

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
