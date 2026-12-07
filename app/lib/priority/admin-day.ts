/**
 * The next admin day (spec 7.5) and what the pool holds for it (spec 5, question 23). Pure.
 *
 * `nextAdminDay`: the next calendar event titled "Admin day" within 45 days, else the first business day of next month
 * (Mike's zone). Personal admin with no outside deadline before that day is held off the list and only counted.
 */
import { getZonedDateString } from '@/lib/utils/time';

export const ADMIN_DAY_TITLE_RE = /^\s*admin day\b/i;
export const ADMIN_DAY_LOOKAHEAD_DAYS = 45;

/**
 * Tags that mark a card as personal or business admin. No title guess: a card only counts as admin when someone tagged it,
 * so real work is never held off the list by a word in its title.
 */
export const ADMIN_TAGS: readonly string[] = ['admin', 'personal', 'personal-admin', 'business-admin', 'priority:admin-48h', 'priority:admin-due'];

const DAY_MS = 24 * 60 * 60 * 1000;

function isWeekday(ymd: string): boolean {
  const d = new Date(`${ymd}T12:00:00.000Z`).getUTCDay();
  return d !== 0 && d !== 6;
}

/** YYYY-MM-DD of the next admin day in `timezone`. */
export function nextAdminDay(events: readonly { title: string; starts_at: Date | string }[], now: Date, timezone: string): string {
  const today = getZonedDateString(now, timezone);
  const until = now.getTime() + ADMIN_DAY_LOOKAHEAD_DAYS * DAY_MS;
  const days = events
    .filter((e) => ADMIN_DAY_TITLE_RE.test(e.title))
    .map((e) => new Date(e.starts_at))
    .filter((d) => d.getTime() <= until)
    .map((d) => getZonedDateString(d, timezone))
    .filter((ymd) => ymd >= today)
    .sort();
  if (days.length > 0) return days[0];
  const [y, m] = today.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  for (let day = 1; day <= 7; day++) {
    const ymd = `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (isWeekday(ymd)) return ymd;
  }
  return `${ny}-${String(nm).padStart(2, '0')}-01`;
}

export function isAdminTask(tags: readonly string[]): boolean {
  return tags.some((t) => ADMIN_TAGS.includes(t.toLowerCase()));
}

/** Held for the admin day: admin with no outside deadline before that day (a deadline on or before it keeps it listed). */
export function heldForAdminDay(tags: readonly string[], outsideDue: Date | null, adminDay: string, timezone: string): boolean {
  if (!isAdminTask(tags)) return false;
  if (!outsideDue) return true;
  return getZonedDateString(outsideDue, timezone) > adminDay;
}
