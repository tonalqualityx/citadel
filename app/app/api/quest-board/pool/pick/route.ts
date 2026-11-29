import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { pickBodySchema, pickForEvent } from '@/lib/quest-board/pool/service';

/**
 * POST /api/quest-board/pool/pick  { event: 'finish' | 'board_cleared', item_id? }
 * A random finisher and (sometimes) a celebration for a finished card, or the bigger celebration for a cleared board
 * (task 792d7a14; spec 3.12). Owner session only: the screen calls it when Mike's own tap finishes a card.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner']);
    const body = pickBodySchema.parse(await request.json());
    return NextResponse.json(await pickForEvent(body.event), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
