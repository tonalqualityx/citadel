import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { skipsQuerySchema } from '@/lib/quest-board/schemas';
import { listSkips } from '@/lib/quest-board/service';

/**
 * GET /api/quest-board/skips?days=7
 * What Mike skipped (Not today, Tomorrow, drop, Talk it through) in the last 1 to 14 days, newest first, plus every card still
 * waiting for a talk (task 95cfe4ed; spec 3.8). The next check-in reads it before it composes the list.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const query = skipsQuerySchema.parse({ days: request.nextUrl.searchParams.get('days') ?? undefined });
    return NextResponse.json(await listSkips(prisma, MIKE_USER_ID, query.days ?? 7, new Date()), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
