'use client';

import { useEffect, useState } from 'react';
import { useQuestBoard, useQuestPool, useQuestSummary } from '@/lib/hooks/use-quest-board';
import type { QuestCard } from '@/lib/quest-board/types';
import { Celebration } from './Celebration';
import { QuestCardDetails } from './QuestCardDetails';
import { QuestTextAsk } from './QuestTextAsk';
import { useQuestController, type QuestController } from './use-quest-controller';

/**
 * Everything a version reads, in one call (task e9886593; spec 3.18): the board (polled every 20 seconds), the tiles and
 * calendar, the active finishers for the stable pick, the tap controller and a clock that ticks each minute for the
 * calendar. Versions only draw.
 */
export function useQuestScreen() {
  const board = useQuestBoard();
  const summary = useQuestSummary();
  const pool = useQuestPool({ kind: 'finisher' });
  const ctl = useQuestController();
  const now = useNow(60_000);
  return { board, summary, finishers: pool.data?.entries ?? [], ctl, now };
}

export function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** The words box, the card's details box and the celebration, the same on every version. */
export function QuestOverlays({ ctl, items = [] }: { ctl: QuestController; items?: readonly QuestCard[] }) {
  // The details box reads the card from the board as it is now, so a poll that finished or changed it is shown, and a card
  // gone from the board closes the box.
  const details = ctl.detailsId ? items.find((c) => c.id === ctl.detailsId) ?? null : null;
  return (
    <>
      <QuestCardDetails
        card={details}
        busy={!!details && ctl.busyId === details.id}
        onPick={(card, action) => {
          ctl.closeDetails();
          void ctl.run(card, action);
        }}
        onClose={ctl.closeDetails}
      />
      <QuestTextAsk ask={ctl.textAsk} onSubmit={(t) => void ctl.submitText(t)} onCancel={ctl.cancelText} />
      {ctl.celebration ? (
        <Celebration key={ctl.celebration.key} entry={ctl.celebration.entry} big={ctl.celebration.big} onDone={ctl.clearCelebration} />
      ) : null}
    </>
  );
}
