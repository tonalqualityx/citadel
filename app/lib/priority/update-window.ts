/**
 * Update windows (project 76f2a754; spec ~/Documents/projects/priority-rework/spec.md, 3.1 and 4.6). Task aa974f63.
 *
 * Each site says when plugin and core updates may run on it: `off_hours` (the default for every site until someone marks
 * it) or `any_time`. Mike, 2026-12-06: he does not run updates on high business impact sites in the middle of the day,
 * but a low traffic site can take a little blip; "new sites off-hours until marked". Pure: the caller passes the time.
 */

export type UpdateWindow = 'off_hours' | 'any_time';

export const UPDATE_WINDOWS: readonly UpdateWindow[] = ['off_hours', 'any_time'];
export const DEFAULT_UPDATE_WINDOW: UpdateWindow = 'off_hours';

/** Off-hours: before this local hour... */
export const OFF_HOURS_END_HOUR = 8;
/** ...or from this local hour on, or any time on a weekend. */
export const OFF_HOURS_START_HOUR = 18;

export interface UpdateWindowHolder {
  update_window: UpdateWindow | string | null | undefined;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The local weekday (0 Sunday) and hour of `at` in `tz`. */
function localDayHour(at: Date, tz: string): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { day: WEEKDAY_INDEX[get('weekday')] ?? 0, hour: Number(get('hour')) % 24 };
}

/**
 * Whether updates may run on the site at `at` (spec 4.6). `any_time` is always true. `off_hours` (and a missing or
 * unknown value, which reads as the default) is true only before 08:00 or from 18:00 local, or on Saturday and Sunday.
 */
export function updateWindowAllows(site: UpdateWindowHolder, at: Date, tz: string): boolean {
  if (site.update_window === 'any_time') return true;
  const { day, hour } = localDayHour(at, tz);
  if (day === 0 || day === 6) return true;
  return hour < OFF_HOURS_END_HOUR || hour >= OFF_HOURS_START_HOUR;
}

/** The column a PATCH writes beside an update window it sets: marks it reviewed. */
export function updateWindowReviewStamp(
  window: UpdateWindow | undefined,
  now: Date = new Date(),
): { update_window_reviewed_at: Date } | Record<string, never> {
  return window === undefined ? {} : { update_window_reviewed_at: now };
}

/** How a site page names its window. */
export function updateWindowLabel(window: UpdateWindow | string | null | undefined): string {
  return window === 'any_time' ? 'Updates any time' : 'Updates off-hours only';
}
