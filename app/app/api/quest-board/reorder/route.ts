import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { questBoardWriter, requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { reorderBodySchema } from '@/lib/quest-board/schemas';
import { reorderBoard } from '@/lib/quest-board/service';

/**
 * POST /api/quest-board/reorder  { ids: string[] } | { refs: string[] }
 * The open cards in their new order (task 95cfe4ed; spec 3.5). Cards left out keep their order after the named ones.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const body = reorderBodySchema.parse(await request.json());
    return NextResponse.json(await reorderBoard(prisma, questBoardWriter(caller, auth), body, new Date()), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
