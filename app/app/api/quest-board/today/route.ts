import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { questBoardWriter, requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { setBodySchema } from '@/lib/quest-board/schemas';
import { setBoard } from '@/lib/quest-board/service';

/**
 * PUT /api/quest-board/today  { based_on_version?, items: QuestSetItem[] }
 * Set the whole list the front session showed Mike, in the same order (task 95cfe4ed; spec 3.3). A card Mike changed after
 * based_on_version keeps his state; cards left out are dropped (recorded); rule emergencies and finished cards stay. Answers the
 * whole board. Front session, bast lane, owner session.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const body = setBodySchema.parse(await request.json());
    return NextResponse.json(await setBoard(prisma, questBoardWriter(caller, auth), body, new Date()), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
