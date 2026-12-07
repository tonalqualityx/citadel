/**
 * The words a line shows Mike (spec ~/Documents/projects/priority-rework/spec.md, sections 4.5 and 6.4). Task 74d489ab owns
 * the line words; the ranking task adds the group labels. Writing standard: no dashes, short plain words, no score and no
 * internal word. A fact that could not be read shows as missing, never as a number.
 *
 * Pure.
 */
import type { PriorityLine } from './types';

export interface LineWords {
  title: string;
  move: string;
  minutes: string;
  money: string;
  still: string;
  waits: string;
}

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function minutesWords(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? `${h} hr` : `${h} hr ${rest} min`;
}

export function moneyWords(line: Pick<PriorityLine, 'kind' | 'money'>): string {
  const { amount, basis, at_finish } = line.money;
  if (basis === 'unknown') return 'Money not known';
  if (basis === 'none') return line.kind === 'project' ? 'No fee' : '';
  if (amount === null) return 'Money not known';
  const dollars = USD.format(amount);
  if (basis === 'unpaid_invoice') return `${dollars} owed`;
  return at_finish ? `${dollars} at the finish` : dollars;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function stillWords(line: Pick<PriorityLine, 'still'>): string {
  const { days, basis } = line.still;
  if (days === null) return basis === 'movement' ? 'No movement recorded' : '';
  if (basis === 'movement') return days === 0 ? 'Moved today' : `Still ${plural(days, 'day', 'days')}`;
  if (basis === 'waiting_since') return days === 0 ? 'Waiting since today' : `Waiting ${plural(days, 'day', 'days')}`;
  return days === 0 ? 'New today' : `Open ${plural(days, 'day', 'days')}`;
}

export function waitsWords(line: Pick<PriorityLine, 'waits_on'>): string {
  const { who, name } = line.waits_on;
  switch (who) {
    case 'mike':
      return 'Waits on you';
    case 'client':
      return `Waits on ${name ?? 'the client'}`;
    case 'staff':
      return `Waits on ${name ?? 'the team'}`;
    case 'agent':
      return `Waits on ${name ?? 'Bast'}`;
    default:
      return 'Waits on nobody';
  }
}

/** The line in words, for example "Stronghold", "Look over the staged site", "20 min", "$4,500 at the finish", "Still 12 days", "Waits on you". */
export function lineWords(line: PriorityLine): LineWords {
  return {
    title: line.title,
    move: line.move?.text ?? '',
    minutes: line.move ? minutesWords(line.move.minutes) : '',
    money: moneyWords(line),
    still: stillWords(line),
    waits: waitsWords(line),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Group words (task 6f6fe575; spec 8.1 and 8.7)
// ---------------------------------------------------------------------------------------------------------------------

export type GroupKey = 'now' | 'today' | 'quick' | 'new';

const GROUP_LABELS: Record<GroupKey, string> = {
  now: 'Needs you now',
  today: 'Today',
  quick: 'Quick ones',
  new: 'New since this morning',
};

export function groupLabel(key: GroupKey): string {
  return GROUP_LABELS[key];
}

/** The first day back's inbox item (spec 8.7): "Get through the inbox: 140 emails since Dec 24". */
export function inboxWords(count: number, sinceWords: string): string {
  return `Get through the inbox: ${count} ${count === 1 ? 'email' : 'emails'} since ${sinceWords}`;
}

/**
 * The closing line under the dashboard's groups, from the run's counts (spec 8.1 and 8.6): "Everything else is moving
 * without you (4) or waiting on someone else (6). 2 more are held for the admin day."
 */
export function closingWords(counts: { moving_without_you: number; waiting_on_others: number; held_for_admin_day: number }): string {
  const base = `Everything else is moving without you (${counts.moving_without_you}) or waiting on someone else (${counts.waiting_on_others}).`;
  const held = counts.held_for_admin_day;
  if (held <= 0) return base;
  return `${base} ${held === 1 ? '1 more is' : `${held} more are`} held for the admin day.`;
}
