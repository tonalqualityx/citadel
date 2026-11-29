import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { questBoardWriter, requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { actBodySchema, itemIdSchema } from '@/lib/quest-board/schemas';
import { actOnItem } from '@/lib/quest-board/service';

/**
 * POST /api/quest-board/items/:id/act  { action, outcome?, finisher_id?, celebration_id? }
 * Board state only (task 95cfe4ed; spec 3.6): finish, reopen, not_today, tomorrow, drop, handled, not_emergency,
 * flag_emergency, talk, talked. The work itself goes to its own endpoint first. Mike's session takes every action; a lane key
 * only drop, talked and flag_emergency (403 not_allowed otherwise). Answers { board, item_id, item_state, board_cleared }.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    const caller = requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const { id } = await params;
    if (!itemIdSchema.safeParse(id).success) throw new ApiError('Not found', 404, 'not_found');
    const body = actBodySchema.parse(await request.json());
    return NextResponse.json(await actOnItem(prisma, questBoardWriter(caller, auth), id, body, new Date()), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
