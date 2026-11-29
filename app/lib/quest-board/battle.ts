import type { QuestBattle } from './types';

/**
 * The battle bar's shared math (task 95cfe4ed; spec 4.3), pure. The unit is minutes. The work it takes to win scales with
 * Mike's free time that day: a packed day has a small goal, an open day a big one.
 */

export const GOAL_SHARE = 0.6;
export const GOAL_MIN = 30;

export interface BattleItem {
  state: string;
  minutes: number;
}

export function battleFor(items: readonly BattleItem[], freeMinutes: number | null): QuestBattle {
  let done = 0;
  let open = 0;
  for (const i of items) {
    if (i.state === 'finished') done += i.minutes;
    else if (i.state === 'open' || i.state === 'not_today') open += i.minutes;
  }
  const goal = freeMinutes === null
    ? Math.max(GOAL_MIN, done + open)
    : Math.max(GOAL_MIN, Math.round(freeMinutes * GOAL_SHARE));
  return { free_minutes: freeMinutes, goal_minutes: goal, done_minutes: done, open_minutes: open, won: done >= goal };
}
