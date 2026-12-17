/**
 * Civil dates and business days in Mike's zone, for the hub's return times (spec 7.1). Business days are Monday to Friday
 * with no holiday calendar, as `lib/waits/business-days.ts` counts them, but in the zone `resolveUserTimezone` gives.
 * Pure: no clock, no database.
 */
import { getZonedDateString } from '@/lib/utils/time';
import { RETURN_HOUR } from './rules';

export function ymdIn(date: Date, timezone: string): string {
  return getZonedDateString(date, timezone);
}

function parts(ymd: string): [number, number, number] {
  const [y, m, d] = ymd.split('-').map(Number);
  return [y, m, d];
}

function shift(ymd: string, days: number): string {
  const [y, m, d] = parts(ymd);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function weekday(ymd: string): number {
  const [y, m, d] = parts(ymd);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isWeekdayYmd(ymd: string): boolean {
  const w = weekday(ymd);
  return w >= 1 && w <= 5;
}

/** The nth business day after `ymd` (n >= 1). */
export function addBusinessDaysYmd(ymd: string, n: number): string {
  let out = ymd;
  let left = n;
  while (left > 0) {
    out = shift(out, 1);
    if (isWeekdayYmd(out)) left -= 1;
  }
  return out;
}

/** The last business day strictly before `ymd`. */
export function businessDayBeforeYmd(ymd: string): string {
  let out = shift(ymd, -1);
  while (!isWeekdayYmd(out)) out = shift(out, -1);
  return out;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();
function offsetMs(utcMs: number, timezone: string): number {
  let f = offsetFormatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    offsetFormatters.set(timezone, f);
  }
  const map: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(utcMs))) if (p.type !== 'literal') map[p.type] = Number(p.value);
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour === 24 ? 0 : map.hour, map.minute, map.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** The instant the wall clock in `timezone` reads `hour`:00 on `ymd`. */
export function atLocalHour(ymd: string, hour: number, timezone: string): Date {
  const [y, m, d] = parts(ymd);
  const guess = Date.UTC(y, m - 1, d, hour, 0);
  const o1 = offsetMs(guess, timezone);
  let t = guess - o1;
  const o2 = offsetMs(t, timezone);
  if (o2 !== o1) t = guess - o2;
  return new Date(t);
}

/** 05:00 his time, `n` business days after the day `now` falls on. */
export function returnDay(now: Date, n: number, timezone: string): Date {
  return atLocalHour(addBusinessDaysYmd(ymdIn(now, timezone), n), RETURN_HOUR, timezone);
}
