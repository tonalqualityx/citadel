import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { resolveUserTimezone } from '@/lib/services/user-timezone';
import { getZonedDateString } from '@/lib/utils/time';
import { findMorningRun, toRunDto } from '@/lib/priority/run';

/**
 * GET /api/priority/today
 * Today's morning run, the day's one source for the dashboard and the 5am message, or 404 not_built (spec 9.4). Owner
 * session, front session, bast lane.
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const date = getZonedDateString(new Date(), await resolveUserTimezone(MIKE_USER_ID));
    const run = await findMorningRun(prisma, MIKE_USER_ID, date);
    if (!run) throw new ApiError('No morning run has been built today', 404, 'not_built');
    return NextResponse.json({ run: toRunDto(run) }, { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
