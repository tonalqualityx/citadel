/**
 * Real dates only (spec 7.5): a card shows a date only when someone outside gave it. A task's date is its `hard_due_at`
 * (named by `hard_due_source`); `due_date` alone never shows. A project shows `target_date` only when the recorded source of
 * that date is a deal, a SOW, a client email or Mike's own words; never `plan`, never a missing source. No age is shown.
 */
import type { HubDate } from './types';

export const REAL_PROJECT_DATE_KINDS: readonly string[] = ['deal', 'sow', 'client_email', 'mike'];

const LABEL_ZONE = 'America/New_York';

function label(d: Date, timezone: string = LABEL_ZONE): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'short', day: 'numeric' }).format(d);
}

/**
 * A task's real date: `hard_due_at` with the source that names who outside gave it. A `hard_due_at` with no source is not shown
 * (step 2, task 066d4fd5: a date on screen must say where it came from; the task PATCH already refuses one without a source, so
 * only an older row can lack it). `due_date` is never read here.
 */
export function taskRealDate(t: { hard_due_at: Date | null; hard_due_source: string | null }, timezone?: string): HubDate | null {
  const source = (t.hard_due_source ?? '').trim();
  if (!t.hard_due_at || !source) return null;
  return { at: t.hard_due_at.toISOString(), label: label(t.hard_due_at, timezone), source };
}

/**
 * A project's real date: `target` only when `source` is one of the four outside kinds. A date-only target is read as that
 * calendar day (labelled in UTC, so Jan 19 stays Jan 19 in every zone).
 */
export function projectRealDate(target: Date | null, source: { kind: string; label: string } | null): HubDate | null {
  if (!target || !source || !REAL_PROJECT_DATE_KINDS.includes(source.kind)) return null;
  return { at: target.toISOString(), label: label(target, 'UTC'), source: source.label };
}

/** The earliest of several real dates, or null. */
export function earliestDate(dates: (HubDate | null | undefined)[]): HubDate | null {
  let best: HubDate | null = null;
  for (const d of dates) if (d && (!best || d.at < best.at)) best = d;
  return best;
}
