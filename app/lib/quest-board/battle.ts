import type { QuestBattle } from './types';

/**
 * The battle bar's shared math (task 95cfe4ed; spec 4.3; goal rule task 178bda3e), pure. The unit is minutes. The goal is the
 * day Mike chose: the minutes of every card on today's board, open and finished, each card at its own estimate (a card with
 * none counts at the board's default size, minutesFor in board.ts). The battle is won when every card on the board is
 * finished. A card dropped or moved to tomorrow leaves the board, so its minutes leave the goal. Free calendar time rides
 * along for the screen to show; it never sets the goal (Mike, 2026-12-02: "let's make sure the battle numbers reflect getting
 * those things done, not some arbitrary number").
 */

export interface BattleItem {
  state: string;
  minutes: number;
}

export function battleFor(items: readonly BattleItem[], freeMinutes: number | null): QuestBattle {
  let done = 0;
  let open = 0;
  let unfinished = 0;
  let counted = 0;
  for (const i of items) {
    if (i.state === 'finished') {
      done += i.minutes;
      counted += 1;
    } else if (i.state === 'open' || i.state === 'not_today') {
      open += i.minutes;
      unfinished += 1;
      counted += 1;
    }
  }
  return {
    free_minutes: freeMinutes,
    goal_minutes: done + open,
    done_minutes: done,
    open_minutes: open,
    won: counted > 0 && unfinished === 0,
  };
}
