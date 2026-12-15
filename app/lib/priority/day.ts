/**
 * The day and its groups (spec ~/Documents/projects/priority-rework/spec.md 8; task 6f6fe575). The ranking says what
 * matters most; the day says when: what needs him now, the few things for today in the order the day runs, the quick
 * ones, and what is only counted. Groups last one day: each morning run builds them fresh.
 *
 * The shape of the day (model version 2, "THE SHAPE OF THE DAY", and scenarios 5 to 7, 9 and 10):
 * - Early hours are for deep work: on a start before 09:00 the deep block goes first, and replies wait until 08:30.
 * - The workday opens with the replies people are waiting on: from 09:00 they go before the deep block.
 * - After a deep block that ran into the workday comes something light.
 * - Prep for a meeting with someone outside goes in with time to spare before it.
 * - A site update on a site whose window is closed in the daytime waits until after 6pm (spec 8.5).
 * - The first day back from time away opens with the inbox (spec 8.7).
 *
 * Pure: takes `now`, never reads the clock or the database.
 */
import { getZonedDateString } from '@/lib/utils/time';
import { businessDaysLate } from '@/lib/waits/business-days';
import { QUICK_MAX_MINUTES } from '@/lib/home/rules';
import { updateWindowAllows } from './update-window';
import { isSiteUpdate } from './classify';
import { groupLabel, inboxWords } from './copy';
import { noteRef } from './ids';
import {
  AFTER_SIX_WORDS,
  DEEP_DEADLINE_BUSINESS_DAYS,
  DEEP_MIN_MINUTES,
  DEEP_WORK_TAG,
  EARLY_REPLIES_FROM_MINUTES,
  EXTERNAL_PREP_LEAD_MINUTES,
  FREE_MINUTES_CAP,
  FREE_MINUTES_FLOOR,
  INBOX_MAX_MINUTES,
  INBOX_MIN_MINUTES,
  LEAVE_BUFFER_MINUTES,
  LEAVE_TITLE_RE,
  MEETING_RECOVERY_MINUTES,
  NOW_RUNGS,
  QUICK_MAX_UNITS,
  RETURN_BUSINESS_DAYS,
  RETURN_NO_BOARD_DAYS,
  TODAY_MAX_UNITS,
  WORKDAY_END_HOUR,
  WORKDAY_START_HOUR,
} from './rules';
import type { DayCalendar, DayEvent, DayMeeting, DayResult, PoolItem, PriorityGroup, RankedUnit, RankSite, RungId } from './types';

const MINUTE = 60_000;
const DAY_MS = 86_400_000;
const REPLY_RUNGS: readonly RungId[] = ['client_waiting', 'client_paid_ask', 'person_blocked'];

// ---------------------------------------------------------------------------------------------------------------------
// Local time
// ---------------------------------------------------------------------------------------------------------------------

interface Local {
  ymd: string;
  minutes: number; // minutes since local midnight
  weekday: number; // 0 Sunday
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localOf(at: Date, tz: string): Local {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
    weekday: WEEKDAY[get('weekday')] ?? 0,
  };
}

/** The instant of a local wall-clock time on a local date in `tz`. */
export function localToUtc(ymd: string, minutes: number, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  // Two passes settle the zone offset, including on a daylight saving change.
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const l = localOf(new Date(t), tz);
    const [ly, lm, ld] = l.ymd.split('-').map(Number);
    const seen = Date.UTC(ly, lm - 1, ld, Math.floor(l.minutes / 60), l.minutes % 60);
    t += guess - seen;
  }
  return new Date(t);
}

function minutesOfDay(iso: string, ymd: string, tz: string): number {
  const l = localOf(new Date(iso), tz);
  if (l.ymd === ymd) return l.minutes;
  return l.ymd < ymd ? -1 : 24 * 60 + 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// The first day back (spec 8.7)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * True when an away window of Mike's ended within the last 2 business days and no morning run has been built since it
 * ended, or when no Quest Board day of his exists for the last 5 calendar days.
 */
export function returningToday(calendar: Pick<DayCalendar, 'away_windows' | 'board_days' | 'last_morning_run_at'>, now: Date, tz: string): { returning: boolean; since: string | null } {
  const ended = calendar.away_windows
    .map((w) => ({ w, end: Date.parse(w.ends_at) }))
    .filter(({ end }) => Number.isFinite(end) && end <= now.getTime())
    .sort((a, b) => b.end - a.end)[0];
  if (ended && businessDaysLate(new Date(ended.end), now) <= RETURN_BUSINESS_DAYS) {
    const lastRun = calendar.last_morning_run_at ? Date.parse(calendar.last_morning_run_at) : NaN;
    if (!Number.isFinite(lastRun) || lastRun < ended.end) return { returning: true, since: ended.w.starts_at };
  }
  const today = getZonedDateString(now, tz);
  const recent = new Set<string>();
  for (let i = 1; i <= RETURN_NO_BOARD_DAYS; i++) recent.add(getZonedDateString(new Date(now.getTime() - i * DAY_MS), tz));
  if (!calendar.board_days.some((d) => recent.has(d) && d !== today)) {
    return { returning: true, since: new Date(now.getTime() - RETURN_NO_BOARD_DAYS * DAY_MS).toISOString() };
  }
  return { returning: false, since: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Free time (spec 8.2, 8.3)
// ---------------------------------------------------------------------------------------------------------------------

function timedToday(events: readonly DayEvent[], ymd: string, tz: string): (DayEvent & { start: number; end: number })[] {
  return events
    .filter((e) => !e.all_day)
    .map((e) => ({ ...e, start: minutesOfDay(e.starts_at, ymd, tz), end: minutesOfDay(e.ends_at, ymd, tz) }))
    .filter((e) => e.start >= 0 && e.start <= 24 * 60)
    .sort((a, b) => a.start - b.start);
}

export function leaveAt(events: readonly DayEvent[], now: Date, tz: string): string | null {
  const ymd = localOf(now, tz).ymd;
  const leave = timedToday(events, ymd, tz).find((e) => !e.external && LEAVE_TITLE_RE.test(e.title) && Date.parse(e.starts_at) > now.getTime());
  return leave ? new Date(Date.parse(leave.starts_at) - LEAVE_BUFFER_MINUTES * MINUTE).toISOString() : null;
}

/** Free minutes between 09:00 and 17:00 local from now, less timed meetings and 30 min after each; capped 60 to 300. */
export function freeMinutes(events: readonly DayEvent[], now: Date, tz: string, leave: string | null): number {
  const here = localOf(now, tz);
  let start = Math.max(here.minutes, WORKDAY_START_HOUR * 60);
  let end = WORKDAY_END_HOUR * 60;
  if (leave) end = Math.min(end, minutesOfDay(leave, here.ymd, tz));
  if (end <= start) return FREE_MINUTES_FLOOR;
  let free = end - start;
  for (const e of timedToday(events, here.ymd, tz)) {
    if (leave && e.start >= end) continue;
    const busyFrom = Math.max(e.start, start);
    const busyTo = Math.min(e.end + MEETING_RECOVERY_MINUTES, end);
    if (busyTo > busyFrom) free -= busyTo - busyFrom;
    start = Math.max(start, Math.min(busyTo, end));
    if (start >= end) break;
  }
  return Math.min(FREE_MINUTES_CAP, Math.max(FREE_MINUTES_FLOOR, free));
}

// ---------------------------------------------------------------------------------------------------------------------
// The day
// ---------------------------------------------------------------------------------------------------------------------

export interface DayInput {
  /** Pool items by ref (the move items' tags, dues and meeting links). */
  items: Record<string, PoolItem>;
  /** Sites by id (the update window, spec 8.5). */
  sites: Record<string, Pick<RankSite, 'update_window'>>;
  /** Personal admin held for the admin day, counted (spec 5, question 23). */
  held_for_admin_day?: number;
  /** Open project units with no move of Mike's (spec 8.1). */
  moving_without_you?: number;
  /** Mike's items waiting on someone else (spec 8.1). */
  waiting_on_others?: number;
}

function moveItem(u: RankedUnit, input: DayInput): PoolItem | null {
  return u.line.move ? (input.items[u.line.move.ref] ?? null) : null;
}

function isReply(u: RankedUnit): boolean {
  return REPLY_RUNGS.includes(u.rung);
}

function minutesOf(u: RankedUnit): number {
  return u.line.move?.minutes ?? 0;
}

/** A site update on a site whose window is closed from 09:00 to 17:00 today (spec 8.5). A site update with no site reads as off-hours, the default. */
export function heldToAfterSix(u: RankedUnit, input: DayInput, ymd: string, tz: string): boolean {
  const item = moveItem(u, input);
  if (!item || !isSiteUpdate(item)) return false;
  const siteId = u.line.site_id ?? item.site_id;
  const site = siteId ? (input.sites[siteId] ?? { update_window: null }) : { update_window: null };
  const daytime = [WORKDAY_START_HOUR * 60, 12 * 60, WORKDAY_END_HOUR * 60 - 1].map((m) => localToUtc(ymd, m, tz));
  return daytime.every((at) => !updateWindowAllows(site, at, tz));
}

function isDeep(u: RankedUnit, input: DayInput): boolean {
  const item = moveItem(u, input);
  return minutesOf(u) >= DEEP_MIN_MINUTES || !!item?.tags.some((t) => t.toLowerCase() === DEEP_WORK_TAG);
}

function deepDeadlineClose(u: RankedUnit, input: DayInput, now: Date): boolean {
  const due = moveItem(u, input)?.due;
  if (!due) return false;
  const at = new Date(due.at);
  return Number.isFinite(at.getTime()) && (at <= now || businessDaysLate(now, at) <= DEEP_DEADLINE_BUSINESS_DAYS);
}

function inboxUnit(count: number, since: string, ymd: string, sinceWords: string): RankedUnit {
  const ref = noteRef(`inbox:${ymd}`);
  const minutes = Math.min(INBOX_MAX_MINUTES, Math.max(INBOX_MIN_MINUTES, count));
  const text = inboxWords(count, sinceWords);
  return {
    line: {
      unit_key: `item:${ref}`,
      kind: 'item',
      title: text,
      client_id: null,
      project_id: null,
      site_id: null,
      money: { amount: null, basis: 'none', at_finish: false },
      still: { since, days: null, basis: 'created' },
      waits_on: { who: 'mike', name: null, since },
      move: { ref, text, ask_kind: 'read', minutes, minutes_basis: 'default', real_action: true },
      members: [ref],
      checked_at: new Date(Date.parse(since)).toISOString(),
    },
    rung: 'client_waiting',
    tier: null,
    shifted_index: -1,
    sort_key: [-1],
    position: -1,
    why: ['first day back: the inbox first'],
  };
}

/**
 * Build the day from the ranked units (spec 8). `ranked` is in rank order. Returns the groups, the day facts, and the
 * order of the whole day (now, today, quick, then everything else by rank).
 */
export function buildDay(ranked: readonly RankedUnit[], calendar: DayCalendar, now: Date, tz: string, input: DayInput): DayResult {
  const here = localOf(now, tz);
  const ymd = here.ymd;
  const events = calendar.events;
  const leave = leaveAt(events, now, tz);
  const free = freeMinutes(events, now, tz, leave);
  const timed = timedToday(events, ymd, tz).filter((e) => e.end > here.minutes);
  const early = here.minutes < WORKDAY_START_HOUR * 60;
  // Room for today: the free workday minutes, plus the early hours on a start before the workday.
  const capacity = free + (early ? WORKDAY_START_HOUR * 60 - here.minutes : 0);

  // Meeting prep units (spec 8.4): the pool makes one per meeting today with someone outside.
  const prepByEvent = new Map<string, RankedUnit>();
  for (const u of ranked) {
    const ev = moveItem(u, input)?.facts.event_id;
    if (typeof ev === 'string') prepByEvent.set(ev, u);
  }
  const meetings: DayMeeting[] = timed
    .filter((e) => e.external)
    .map((e) => ({ event_id: e.event_id, title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, external: true, prep_unit_key: prepByEvent.get(e.event_id)?.line.unit_key ?? null }));
  const prepKeys = new Set(meetings.map((m) => m.prep_unit_key).filter((k): k is string => !!k));

  const nowUnits = ranked.filter((u) => NOW_RUNGS.includes(u.rung));
  const nowKeys = new Set(nowUnits.map((u) => u.line.unit_key));
  // Spec 8.5 keeps a site update out of `today`; a crisis or risk cut in `now` is an emergency on its own path (a live site
  // down, an active compromise) and is never held to the evening.
  const afterSix = ranked.filter((u) => !nowKeys.has(u.line.unit_key) && heldToAfterSix(u, input, ymd, tz));
  const afterSixKeys = new Set(afterSix.map((u) => u.line.unit_key));
  const candidates = ranked.filter((u) => !nowKeys.has(u.line.unit_key) && !prepKeys.has(u.line.unit_key) && !afterSixKeys.has(u.line.unit_key));

  // The first day back opens with the inbox (spec 8.7).
  const extra: RankedUnit[] = [];
  const back = returningToday(calendar, now, tz);
  if (back.returning && back.since) {
    const since = back.since;
    const count = calendar.open_asks_received.filter((r) => Date.parse(r) >= Date.parse(since)).length;
    const sinceWords = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' }).format(new Date(since));
    extra.push(inboxUnit(count, since, ymd, sinceWords));
  }

  // Deep work (spec 8.4): the best unit with a long move, when it fits the day by rank, by an early start, or by a close deadline.
  const deepAt = candidates.findIndex((u) => isDeep(u, input));
  const deepCandidate = deepAt >= 0 ? candidates[deepAt] : null;
  const deep = deepCandidate && (deepAt < TODAY_MAX_UNITS || early || deepDeadlineClose(deepCandidate, input, now)) ? deepCandidate : null;
  const repliesFirst = !!deep && !early;
  // After a deep block that runs into the workday comes something light (model version 2; scenario 6).
  const deepEnds = deep ? (early ? here.minutes : Math.max(here.minutes, WORKDAY_START_HOUR * 60)) + minutesOf(deep) : 0;
  const light =
    deep && deepEnds > WORKDAY_START_HOUR * 60
      ? (candidates.find((u) => u !== deep && minutesOf(u) <= QUICK_MAX_MINUTES && !(repliesFirst && isReply(u))) ?? null)
      : null;

  // Pick today's units: the forced ones, then by rank while they fit.
  const chosen = new Set<RankedUnit>();
  let used = 0;
  for (const u of [deep, light]) {
    if (u) {
      chosen.add(u);
      used += minutesOf(u);
    }
  }
  for (const u of candidates) {
    if (chosen.size >= TODAY_MAX_UNITS) break;
    if (chosen.has(u)) continue;
    if (chosen.size > 0 && used + minutesOf(u) > capacity) continue;
    chosen.add(u);
    used += minutesOf(u);
  }
  const todayRanked = candidates.filter((u) => chosen.has(u));

  // Order today.
  let sequence: RankedUnit[] = [];
  if (!deep) {
    sequence = todayRanked;
  } else if (repliesFirst) {
    const replies = todayRanked.filter((u) => isReply(u) && u !== light);
    const rest = todayRanked.filter((u) => !isReply(u) && u !== deep && u !== light);
    sequence = [...replies, deep, ...(light ? [light] : []), ...rest];
  } else {
    sequence = [deep, ...(light ? [light] : [])];
    let clock = here.minutes + minutesOf(deep) + (light ? minutesOf(light) : 0);
    const left = todayRanked.filter((u) => u !== deep && u !== light);
    while (left.length > 0) {
      let pick: RankedUnit;
      if (clock < EARLY_REPLIES_FROM_MINUTES) pick = left.find((u) => !isReply(u)) ?? left[0];
      else pick = left.find((u) => isReply(u)) ?? left[0];
      left.splice(left.indexOf(pick), 1);
      sequence.push(pick);
      clock += minutesOf(pick);
    }
  }

  // Meeting prep goes in with time to spare (spec 8.4): before the first unit that would end later than the lead before the meeting.
  const preps = meetings
    .map((m) => ({ m, unit: m.prep_unit_key ? ranked.find((u) => u.line.unit_key === m.prep_unit_key) ?? null : null }))
    .filter((p): p is { m: DayMeeting; unit: RankedUnit } => !!p.unit)
    .sort((a, b) => {
      const ca = moveItem(a.unit, input)?.facts.client_meeting === true ? 0 : 1;
      const cb = moveItem(b.unit, input)?.facts.client_meeting === true ? 0 : 1;
      return Date.parse(a.m.starts_at) - Date.parse(b.m.starts_at) || ca - cb;
    });
  for (const { m, unit } of preps) {
    const deadline = minutesOfDay(m.starts_at, ymd, tz) - EXTERNAL_PREP_LEAD_MINUTES;
    let clock = here.minutes;
    let at = sequence.length;
    for (let i = 0; i < sequence.length; i++) {
      clock = skipMeetings(clock, timed);
      const end = clock + minutesOf(sequence[i]);
      if (end > deadline) {
        at = i;
        break;
      }
      clock = end;
    }
    sequence.splice(at, 0, unit);
  }
  sequence = [...extra, ...sequence];

  // Quick ones (spec 8.1): up to 5 more units of 10 minutes or less, then site updates held to after 6pm.
  const placed = new Set([...nowUnits, ...sequence].map((u) => u.line.unit_key));
  const quick = candidates.filter((u) => !placed.has(u.line.unit_key) && minutesOf(u) <= QUICK_MAX_MINUTES).slice(0, QUICK_MAX_UNITS);
  const quickAll = [...quick, ...afterSix];
  for (const u of quickAll) placed.add(u.line.unit_key);

  const groups: PriorityGroup[] = [];
  if (nowUnits.length > 0) groups.push({ key: 'now', label: groupLabel('now'), unit_keys: nowUnits.map((u) => u.line.unit_key) });
  groups.push({ key: 'today', label: groupLabel('today'), unit_keys: sequence.map((u) => u.line.unit_key) });
  if (quickAll.length > 0) groups.push({ key: 'quick', label: groupLabel('quick'), unit_keys: quickAll.map((u) => u.line.unit_key) });

  return {
    groups,
    day: { date: ymd, timezone: tz, free_minutes: free, leave_at: leave, meetings, deep_unit_key: deep?.line.unit_key ?? null },
    extra_units: extra,
    order: [...nowUnits.map((u) => u.line.unit_key), ...sequence.map((u) => u.line.unit_key), ...ranked.filter((u) => !nowKeys.has(u.line.unit_key) && !sequence.includes(u)).map((u) => u.line.unit_key)],
    after_six: afterSix.map((u) => u.line.unit_key),
    units: [...extra, ...ranked.map((u) => (afterSixKeys.has(u.line.unit_key) ? withAfterSix(u) : u))],
  };
}

function skipMeetings(clock: number, timed: readonly { start: number; end: number }[]): number {
  let c = clock;
  for (const e of timed) if (c >= e.start && c < e.end + MEETING_RECOVERY_MINUTES) c = e.end + MEETING_RECOVERY_MINUTES;
  return c;
}

/** The unit with "after 6pm" in its move's words (spec 8.5). */
export function withAfterSix(u: RankedUnit): RankedUnit {
  if (!u.line.move || u.line.move.text.includes(AFTER_SIX_WORDS)) return u;
  return { ...u, line: { ...u.line, move: { ...u.line.move, text: `${u.line.move.text}, ${AFTER_SIX_WORDS}` } }, why: [...u.why, 'site window closed in the daytime'] };
}
