import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { readBoard } from '@/lib/quest-board/board';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { boardQuerySchema } from '@/lib/quest-board/schemas';

/**
 * GET /api/quest-board?since_version=
 * Mike's board for today, in display order (task 95cfe4ed; spec 3.1). Runs ensureToday first (carry, rule emergencies, source
 * sync). With since_version equal to today's version (and since_date, when sent, equal to today) it answers
 * { unchanged: true, version, date } and nothing else. Owner session,
 * front session, bast lane; everyone else 404 not_found.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const sp = request.nextUrl.searchParams;
    const query = boardQuerySchema.parse({ since_version: sp.get('since_version') ?? undefined, since_date: sp.get('since_date') ?? undefined });
    return NextResponse.json(await readBoard(prisma, MIKE_USER_ID, new Date(), query.since_version, query.since_date), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
