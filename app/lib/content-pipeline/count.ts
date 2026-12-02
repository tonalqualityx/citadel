/**
 * The stalled count (task 9e87ba96; spec implementation/plans/content-pipeline-screen.md 6.3): how many pieces in production
 * are stalled, and the link that opens the content pipeline screen filtered to them. A filter over `loadBoard`, so the count
 * and the screen never disagree. Read in three places (the Quest Board top row, the Home tile strip, the classic Overlook),
 * each of which degrades to no tile on its own failure.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { loadBoard } from './board';
import { STALLED_HREF } from './count-href';

export { STALLED_HREF };

export interface StalledCount {
  stalled: number;
  href: typeof STALLED_HREF;
}

export async function countStalled(db: PrismaClient | Prisma.TransactionClient, now: Date = new Date()): Promise<StalledCount> {
  const board = await loadBoard(db, now);
  return { stalled: board.filter((p) => p.stalled).length, href: STALLED_HREF };
}
