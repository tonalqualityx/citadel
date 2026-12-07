/**
 * Runs: one stored build of Mike's ranking (spec ~/Documents/projects/priority-rework/spec.md 3.2, 4.1 and 9; task
 * 6f6fe575). pool -> lines -> rank -> day -> PriorityRun. The morning run is the day's one source for the dashboard and the
 * 5am message, so they cannot drift. This file does the reads and the write; every decision is in the pure files.
 */
import type { Prisma, PrismaClient, PriorityRun } from '@prisma/client';
import { isOwnDomain } from '@/lib/home/emergency/rule';
import { resolveUserTimezone } from '@/lib/services/user-timezone';
import { getZonedDateString } from '@/lib/utils/time';
import { hasOpenBlockerWhere } from '@/lib/tasks/ready';
import { loadPool } from './pool';
import { buildLines } from './line';
import { ladderItemOrder, rankUnits } from './rank';
import { buildDay } from './day';
import { LEAD_MEETING_LOOKAHEAD_DAYS, RETURN_NO_BOARD_DAYS, RULESET } from './rules';
import type { DayCalendar, DayEvent, DayFacts, PriorityGroup, PriorityRunCounts, RankClient, RankedUnit, RankFacts, RankSite } from './types';

const DAY_MS = 86_400_000;
const OPEN_PROJECT_STATUSES = ['ready', 'in_progress', 'review'] as const;
const CLOSED_TASK_STATUSES = ['done', 'abandoned', 'triage'];
const INTERNAL_CLIENT_RE = /^indelible\b/i;

export type PriorityRunKind = 'morning' | 'preview';

export interface PriorityRunDto {
  id: string;
  owner_user_id: string;
  date: string;
  kind: PriorityRunKind;
  ruleset: string;
  built_at: string;
  units: RankedUnit[];
  groups: PriorityGroup[];
  day: DayFacts;
  counts: PriorityRunCounts;
  message_text: string | null;
  delivered_at: string | null;
  delivery: { path: 'tmux' | 'fallback'; detail: string } | null;
  created_at: string;
  updated_at: string;
}

export function toRunDto(row: PriorityRun): PriorityRunDto {
  return {
    id: row.id,
    owner_user_id: row.owner_user_id,
    date: row.date.toISOString().slice(0, 10),
    kind: row.kind as PriorityRunKind,
    ruleset: row.ruleset,
    built_at: row.built_at.toISOString(),
    units: row.units as unknown as RankedUnit[],
    groups: row.groups as unknown as PriorityGroup[],
    day: row.day as unknown as DayFacts,
    counts: row.counts as unknown as PriorityRunCounts,
    message_text: row.message_text,
    delivered_at: row.delivered_at ? row.delivered_at.toISOString() : null,
    delivery: (row.delivery as PriorityRunDto['delivery']) ?? null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

interface Attendee {
  email?: string;
  self?: boolean;
}

function attendees(json: unknown): Attendee[] {
  return Array.isArray(json) ? (json as Attendee[]).filter((a) => a && typeof a === 'object') : [];
}

function outsideEmails(json: unknown): string[] {
  return attendees(json)
    .filter((a) => a.email && !a.self)
    .map((a) => a.email!.toLowerCase())
    .filter((e) => !isOwnDomain(e.slice(e.lastIndexOf('@') + 1)));
}

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

/** A fresh rank and day for the owner, built now from live reads. Nothing is stored. */
export async function buildRanking(db: PrismaClient, ownerId: string, now: Date) {
  const timezone = await resolveUserTimezone(ownerId);
  const pool = await loadPool(db, ownerId, now, { timezone });
  const items = Object.fromEntries(pool.items.map((i) => [i.ref, i]));

  const clientIds = new Set<string>();
  const siteIds = new Set<string>();
  for (const i of pool.items) {
    if (i.client_id) clientIds.add(i.client_id);
    if (i.site_id) siteIds.add(i.site_id);
  }
  for (const p of Object.values(pool.projects)) if (p.client_id) clientIds.add(p.client_id);

  const today = getZonedDateString(now, timezone);
  const [sitesRows, events, upcoming, away, boardDays, lastMorning, openAsks, movingWithoutYou, waitingOnOthers] = await Promise.all([
    siteIds.size
      ? db.site.findMany({ where: { id: { in: [...siteIds] } }, select: { id: true, client_id: true, tier: true, tier_reviewed_at: true, update_window: true } })
      : Promise.resolve([]),
    db.calendarEvent.findMany({
      where: { starts_at: { gte: new Date(now.getTime() - DAY_MS), lt: new Date(now.getTime() + 2 * DAY_MS) } },
      select: { event_id: true, title: true, starts_at: true, ends_at: true, all_day: true, attendees: true },
      orderBy: { starts_at: 'asc' },
    }),
    db.calendarEvent.findMany({
      where: { starts_at: { gte: now, lt: new Date(now.getTime() + LEAD_MEETING_LOOKAHEAD_DAYS * DAY_MS) } },
      select: { attendees: true },
    }),
    db.awayWindow.findMany({ where: { user_id: ownerId, ends_at: { gte: new Date(now.getTime() - 14 * DAY_MS) } }, select: { starts_at: true, ends_at: true } }),
    db.questBoardDay.findMany({ where: { owner_user_id: ownerId, date: { gte: new Date(now.getTime() - (RETURN_NO_BOARD_DAYS + 1) * DAY_MS) } }, select: { date: true } }),
    db.priorityRun.findFirst({ where: { owner_user_id: ownerId, kind: 'morning' }, orderBy: { built_at: 'desc' }, select: { built_at: true } }),
    db.emailAsk.findMany({ where: { state: 'open', received_at: { gte: new Date(now.getTime() - 30 * DAY_MS) } }, select: { received_at: true } }),
    // Open projects with no move of his in the run are moving without him (spec 8.1).
    db.project.findMany({
      where: { is_deleted: false, status: { in: [...OPEN_PROJECT_STATUSES] }, id: { notIn: Object.keys(pool.projects) } },
      select: { id: true },
    }),
    // His open cards marked waiting on someone, or blocked by someone else's open work (spec 8.1).
    db.task.count({
      where: {
        assignee_id: ownerId,
        is_deleted: false,
        status: { notIn: CLOSED_TASK_STATUSES as never },
        OR: [{ waiting_since: { not: null }, OR: [{ waiting_follow_up_at: null }, { waiting_follow_up_at: { gt: now } }] }, hasOpenBlockerWhere],
      },
    }),
  ]);
  for (const s of sitesRows) if (s.client_id) clientIds.add(s.client_id);

  const clientRows = clientIds.size
    ? await db.client.findMany({ where: { id: { in: [...clientIds] } }, select: { id: true, name: true, tier: true, tier_reviewed_at: true, parent_agency_id: true } })
    : [];
  const parentIds = clientRows.map((c) => c.parent_agency_id).filter((v): v is string => !!v && !clientIds.has(v));
  const parentRows = parentIds.length
    ? await db.client.findMany({ where: { id: { in: parentIds } }, select: { id: true, name: true, tier: true, tier_reviewed_at: true, parent_agency_id: true } })
    : [];
  const clients: Record<string, RankClient> = {};
  for (const c of [...clientRows, ...parentRows]) {
    clients[c.id] = { name: c.name, tier: c.tier, tier_reviewed_at: iso(c.tier_reviewed_at), parent_agency_id: c.parent_agency_id, internal: INTERNAL_CLIENT_RE.test(c.name) };
  }
  const sites: Record<string, RankSite> = {};
  for (const s of sitesRows) sites[s.id] = { client_id: s.client_id, tier: s.tier, tier_reviewed_at: iso(s.tier_reviewed_at), update_window: s.update_window };

  const facts: RankFacts = {
    timezone,
    items,
    projects: pool.projects,
    clients,
    sites,
    upcoming_meeting_emails: [...new Set(upcoming.flatMap((e) => outsideEmails(e.attendees)))],
  };
  const lines = buildLines(pool, now, { order: ladderItemOrder(facts, now) });
  const ranked = rankUnits(lines, facts, now);

  const contactEmails = new Set(
    (
      await db.clientContact.findMany({
        where: { email: { in: [...new Set(events.flatMap((e) => outsideEmails(e.attendees)))], mode: 'insensitive' }, is_deleted: false },
        select: { email: true },
      })
    ).map((c) => c.email.toLowerCase()),
  );
  const dayEvents: DayEvent[] = events.map((e) => {
    const outside = outsideEmails(e.attendees);
    return { event_id: e.event_id, title: e.title, starts_at: e.starts_at.toISOString(), ends_at: e.ends_at.toISOString(), all_day: e.all_day, external: outside.length > 0, client: outside.some((m) => contactEmails.has(m)) };
  });
  const calendar: DayCalendar = {
    events: dayEvents,
    away_windows: away.map((w) => ({ starts_at: w.starts_at.toISOString(), ends_at: w.ends_at.toISOString() })),
    board_days: boardDays.map((d) => d.date.toISOString().slice(0, 10)),
    last_morning_run_at: iso(lastMorning?.built_at),
    open_asks_received: openAsks.map((a) => a.received_at.toISOString()),
  };
  const day = buildDay(ranked, calendar, now, timezone, { items, sites });
  const counts: PriorityRunCounts = { moving_without_you: movingWithoutYou.length, waiting_on_others: waitingOnOthers, held_for_admin_day: pool.held_for_admin_day };
  return { timezone, date: today, built_at: now, ranked, day, counts };
}

/** Today's morning run for the owner, if one was built. */
export async function findMorningRun(db: PrismaClient, ownerId: string, date: string): Promise<PriorityRun | null> {
  return db.priorityRun.findFirst({ where: { owner_user_id: ownerId, kind: 'morning', date: new Date(`${date}T00:00:00.000Z`) }, orderBy: { built_at: 'desc' } });
}

/** Build a run and store it (spec 9.2). The caller decides about an existing morning run. */
export async function buildRun(db: PrismaClient, ownerId: string, kind: PriorityRunKind, now: Date): Promise<PriorityRun> {
  const r = await buildRanking(db, ownerId, now);
  return db.priorityRun.create({
    data: {
      owner_user_id: ownerId,
      date: new Date(`${r.date}T00:00:00.000Z`),
      kind,
      ruleset: RULESET,
      built_at: r.built_at,
      units: r.day.units as unknown as Prisma.InputJsonValue,
      groups: r.day.groups as unknown as Prisma.InputJsonValue,
      day: r.day.day as unknown as Prisma.InputJsonValue,
      counts: r.counts as unknown as Prisma.InputJsonValue,
    },
  });
}
