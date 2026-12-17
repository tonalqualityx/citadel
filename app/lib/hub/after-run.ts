/**
 * After the morning run is published (dashboard version C, spec 9.2.2): the hub's own follow-on work. Called by
 * `POST /api/priority/runs` after `publishMorningRun`. A failure is logged and never fails the run.
 */
import type { PrismaClient } from '@prisma/client';
import type { PriorityRunDto } from '@/lib/priority/run';
import { syncDealsFromRun, type DealSyncResult } from './deals';

export async function afterMorningRun(db: PrismaClient, run: Pick<PriorityRunDto, 'units'>, now = new Date()): Promise<{ deals: DealSyncResult | null }> {
  try {
    return { deals: await syncDealsFromRun(db, run, now) };
  } catch (error) {
    console.error('[hub] after the morning run: deal sync failed', error);
    return { deals: null };
  }
}
