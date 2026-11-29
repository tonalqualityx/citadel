import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { questBoardWriter, requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { editBodySchema, itemIdSchema } from '@/lib/quest-board/schemas';
import { editItem } from '@/lib/quest-board/service';

/**
 * PATCH /api/quest-board/items/:id
 * Edit what the writer said about a card on today's board: label, reason, kind of ask, size, snapshot fields, links (task
 * 95cfe4ed; spec 3.7). Same checks as a set. Answers the whole board.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    const caller = requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const { id } = await params;
    if (!itemIdSchema.safeParse(id).success) throw new ApiError('Not found', 404, 'not_found');
    const body = editBodySchema.parse(await request.json());
    return NextResponse.json(await editItem(prisma, questBoardWriter(caller, auth), id, body, new Date()), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
