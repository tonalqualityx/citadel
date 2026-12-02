import { getZonedDateString } from '@/lib/utils/time';
import { resolveUserTimezone } from '@/lib/services/user-timezone';
import { loadMoneyToCollect } from '@/lib/home/first-list-money';
import { freeMinutes } from '@/lib/home/today';
import { countTriage } from '@/lib/tasks/triage';
import { countStalled } from '@/lib/content-pipeline/count';
import { todaysEvents } from './board';
import type { QuestDb } from './day';
import type { QuestSummary } from './types';

/**
 * GET /api/quest-board/summary (task 95cfe4ed; spec 3.9): the tile numbers, today's calendar with meeting links, and Mike's
 * free time today, in one read-only call. Each part degrades to null on its own failure, so the screen opens without it rather
 * than failing. Every number comes from an existing source; nothing here writes a second rule.
 */

const DAY_MS = 86_400_000;
const PIPELINE_STATUSES = ['lead', 'meeting', 'proposal', 'contract'] as const;
const PROJECT_STATUSES = ['ready', 'in_progress', 'review', 'queue', 'suspended'] as const;
export const TRIAGE_TILE_HREF = '/dashboard?view=home&tile=triage';

function num(v: { toString(): string } | number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v.toString());
  return Number.isFinite(n) ? n : null;
}

async function part<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export async function moneyPart(db: QuestDb, now: Date, timezone: string, today: string): Promise<QuestSummary['money']> {
  const rows = await loadMoneyToCollect(db, now, timezone);
  const total = rows.reduce((a, r) => a + (r.amount ?? 0), 0);
  const dues = rows.map((r) => r.due).filter((d): d is string => !!d).sort();
  const oldest = dues[0] ?? null;
  const oldestDays = oldest ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${oldest}T00:00:00Z`)) / DAY_MS)) : null;
  return { total_owed: Math.round(total * 100) / 100, count: rows.length, oldest_due: oldest, oldest_days: oldestDays, href: '/billing' };
}

export async function pipelinePart(db: QuestDb): Promise<QuestSummary['pipeline']> {
  const rows = await db.accord.findMany({
    where: { is_deleted: false, status: { in: [...PIPELINE_STATUSES] } },
    select: { status: true, total_value: true },
  });
  const by = { lead: 0, meeting: 0, proposal: 0, contract: 0 };
  let value = 0;
  let anyValue = false;
  for (const r of rows) {
    by[r.status as keyof typeof by] += 1;
    const v = num(r.total_value);
    if (v !== null) {
      value += v;
      anyValue = true;
    }
  }
  return { open_count: rows.length, open_value: anyValue ? Math.round(value * 100) / 100 : null, by_status: by, href: '/deals' };
}

export async function projectsPart(db: QuestDb): Promise<QuestSummary['projects']> {
  const rows = await db.project.groupBy({ by: ['status'], where: { is_deleted: false, status: { in: [...PROJECT_STATUSES] } }, _count: { _all: true } });
  const out = { ready: 0, in_progress: 0, review: 0, queue: 0, suspended: 0 };
  for (const r of rows) out[r.status as keyof typeof out] = r._count._all;
  return { ...out, href: '/projects' };
}

export async function loadSummary(db: QuestDb, ownerId: string, now: Date): Promise<QuestSummary> {
  const timezone = await resolveUserTimezone(ownerId);
  const date = getZonedDateString(now, timezone);
  const [money, pipeline, projects, triageCount, events, content] = await Promise.all([
    part(() => moneyPart(db, now, timezone, date)),
    part(() => pipelinePart(db)),
    part(() => projectsPart(db)),
    part(() => countTriage(db)),
    part(() => todaysEvents(db, date, timezone)),
    part(() => countStalled(db, now)),
  ]);
  return {
    date,
    money,
    pipeline,
    projects,
    triage: triageCount === null ? null : { count: triageCount, href: TRIAGE_TILE_HREF },
    content,
    calendar: events === null ? null : events.map((e) => ({
      id: e.event_id,
      title: e.title,
      starts_at: e.starts_at.toISOString(),
      ends_at: e.ends_at.toISOString(),
      all_day: e.all_day,
      meet_url: e.meet_url ?? null,
      location: e.location ?? null,
    })),
    free_minutes: events === null
      ? null
      : freeMinutes(events.map((e) => ({ id: e.event_id, title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, all_day: e.all_day })), now),
  };
}
