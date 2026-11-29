import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { questBoardWriter, requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { addBodySchema } from '@/lib/quest-board/schemas';
import { addItem } from '@/lib/quest-board/service';

/**
 * POST /api/quest-board/items  { ...QuestSetItem, position? }
 * Add one card to today's board (task 95cfe4ed; spec 3.4), at `position` among the open cards (default the end). A card already
 * on the board is moved, and put back on if it was dropped or moved to tomorrow (never if finished). Answers the whole board.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const body = addBodySchema.parse(await request.json());
    return NextResponse.json(await addItem(prisma, questBoardWriter(caller, auth), body, new Date()), { status: 201, headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
