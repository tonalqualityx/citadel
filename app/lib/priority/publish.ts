/**
 * The publish seam (spec ~/Documents/projects/priority-rework/spec.md 4.4 and 8.6). The ranking task (6f6fe575) ships it as a
 * no-op; the dashboard task (67eb8b4b) fills the body so the morning run writes today's Quest Board. Nothing else writes the
 * board from a run.
 */
import type { PrismaClient } from '@prisma/client';
import type { PriorityRunDto } from './run';

export interface PublishResult {
  board: 'written' | 'not_built';
  version?: number;
}

export async function publishMorningRun(_db: PrismaClient, _run: PriorityRunDto): Promise<PublishResult> {
  return { board: 'not_built' };
}
