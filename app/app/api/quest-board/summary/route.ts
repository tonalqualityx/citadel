import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { loadSummary } from '@/lib/quest-board/summary';

/**
 * GET /api/quest-board/summary
 * The tile numbers (money owed, sales pipeline, project counts by state, Triage), today's calendar with meeting links and
 * Mike's free minutes today, in one read-only call (task 95cfe4ed; spec 3.9). A part that fails is null.
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    return NextResponse.json(await loadSummary(prisma, MIKE_USER_ID, new Date()), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
