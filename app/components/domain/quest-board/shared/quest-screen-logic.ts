/**
 * Pure helpers every Quest Board version shares (task e9886593; spec 3.1, 3.9, 3.12, 3.17, 4.3,
 * ~/Documents/projects/quest-board/architecture.md). The versions differ in layout and feel only: which buttons a card
 * shows, which finisher a finished card wears, how the tiles and the calendar read and how far the battle has gone are
 * worked out here once, so no version can drift from another.
 */

import { finisherFor } from '@/lib/quest-board/pool/pick';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import type { QuestAction, QuestBattle, QuestBoardResponse, QuestCard, QuestSummary } from '@/lib/quest-board/types';

/** The version slugs the preview route serves (spec 3.18). */
export const QUEST_VERSIONS = ['a', 'b', 'c', 'd'] as const;
export type QuestVersionSlug = (typeof QUEST_VERSIONS)[number];

export function isQuestVersion(v: string): v is QuestVersionSlug {
  return (QUEST_VERSIONS as readonly string[]).includes(v);
}

export interface SplitActions {
  /** Handled and Not an emergency, on an open emergency only. */
  emergency: QuestAction[];
  /** The card's own work buttons: answer options, accept, send, done, open. */
  primary: QuestAction[];
  /** Talk it through, Not today and Tomorrow: always one tap, drawn quieter. */
  quiet: QuestAction[];
  /** Undo, for ten minutes after his own finish. */
  undo: QuestAction | null;
}

const EMERGENCY_IDS = new Set(['handled', 'not_emergency']);
const QUIET_IDS = new Set(['talk', 'not_today', 'tomorrow']);

/** The server's buttons (spec 3.17), split into the rows every version draws. Order inside each row is the server's. */
export function splitActions(actions: readonly QuestAction[]): SplitActions {
  const out: SplitActions = { emergency: [], primary: [], quiet: [], undo: null };
  for (const a of actions) {
    if (a.id === 'reopen') out.undo = a;
    else if (EMERGENCY_IDS.has(a.id)) out.emergency.push(a);
    else if (QUIET_IDS.has(a.id)) out.quiet.push(a);
    else out.primary.push(a);
  }
  return out;
}

/** The finisher a finished card wears: the one stored with his tap, else the stable pick for a card finished elsewhere. */
export function finisherEntryFor(card: Pick<QuestCard, 'id' | 'finished'>, finishers: readonly QuestFlourishEntry[]): QuestFlourishEntry | null {
  if (!card.finished) return null;
  const stored = card.finished.finisher_id ? finishers.find((f) => f.id === card.finished?.finisher_id) : undefined;
  if (stored) return stored;
  return finisherFor(card.id, finishers.filter((f) => f.kind === 'finisher'));
}

/** True for an external address, which opens in a new tab; in-app paths stay in the app. */
export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/** "$8,901" (whole dollars; the tile is a glance, not a ledger). */
export function formatMoney(amount: number | null | undefined): string {
  const n = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

/** "$8.9k" for a tight tile. */
export function formatMoneyShort(amount: number | null | undefined): string {
  const n = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  if (Math.abs(n) >= 1000) return `$${(n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return formatMoney(n);
}

/** "2:30 PM" in the board's zone. */
export function formatClock(iso: string, timezone: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timezone });
  } catch {
    return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
}

/** "Dec 3" for a due date (YYYY-MM-DD, already in the owner's zone). */
export function formatDue(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export type CalendarEvent = NonNullable<QuestSummary['calendar']>[number];

export interface CalendarLine {
  event: CalendarEvent;
  when: 'past' | 'now' | 'next' | 'later';
}

/** Today's meetings in time order, each marked past, now, next (the first one still ahead) or later. All day ones first. */
export function calendarLines(events: readonly CalendarEvent[] | null | undefined, now: Date): CalendarLine[] {
  if (!events) return [];
  const t = now.getTime();
  const sorted = [...events].sort((a, b) => {
    if (a.all_day !== b.all_day) return a.all_day ? -1 : 1;
    return new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime();
  });
  let nextTaken = false;
  return sorted.map((event) => {
    if (event.all_day) return { event, when: 'now' as const };
    const s = new Date(event.starts_at).getTime();
    const e = new Date(event.ends_at).getTime();
    if (e <= t) return { event, when: 'past' as const };
    if (s <= t) return { event, when: 'now' as const };
    if (!nextTaken) {
      nextTaken = true;
      return { event, when: 'next' as const };
    }
    return { event, when: 'later' as const };
  });
}

/** How far the battle has gone, 0 to 1, from the shared minutes (spec 4.3). Versions theme it; the numbers never change. */
export function battleShare(battle: Pick<QuestBattle, 'done_minutes' | 'goal_minutes'> | null | undefined): number {
  if (!battle || battle.goal_minutes <= 0) return 0;
  return Math.max(0, Math.min(1, battle.done_minutes / battle.goal_minutes));
}

/** Minutes still to win today, never below zero. */
export function battleLeft(battle: Pick<QuestBattle, 'done_minutes' | 'goal_minutes'> | null | undefined): number {
  if (!battle) return 0;
  return Math.max(0, battle.goal_minutes - battle.done_minutes);
}

/** Cards on today's board that count toward "N of M down": every card shown (emergencies, open, later, finished). */
export function boardTally(board: Pick<QuestBoardResponse, 'counts'> | null | undefined): { done: number; total: number } {
  if (!board) return { done: 0, total: 0 };
  const c = board.counts;
  return { done: c.finished, total: c.open + c.not_today + c.finished };
}

/** The card's names, in the order every version shows them: client, project, site. Empty parts are left out. */
export function cardNames(card: Pick<QuestCard, 'client' | 'project' | 'site'>): string[] {
  return [card.client?.name, card.project?.name, card.site?.name].filter((n): n is string => !!n && !!n.trim());
}
