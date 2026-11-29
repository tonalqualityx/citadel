import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { addBodySchema, addEntries, listPool, poolQuerySchema } from '@/lib/quest-board/pool/service';

/**
 * GET /api/quest-board/pool?kind=&scope=&include_inactive=
 * The Quest Board finishers and celebrations pool (task 792d7a14; spec 3.11). Owner session, front session, bast lane.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const sp = request.nextUrl.searchParams;
    const query = poolQuerySchema.parse({
      kind: sp.get('kind') ?? undefined,
      scope: sp.get('scope') ?? undefined,
      include_inactive: sp.get('include_inactive') ?? undefined,
    });
    return NextResponse.json(await listPool(query), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}

/**
 * POST /api/quest-board/pool  { entries: NewFlourish[] } (1 to 100)
 * Adds entries with no deploy (spec 3.13). A repeat or an invalid entry is skipped with a reason, not an error. Owner session, bast lane.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireQuestBoardCaller(auth, ['owner', 'bast']);
    const body = addBodySchema.parse(await request.json());
    return NextResponse.json(await addEntries(auth, caller, body.entries), { status: 201, headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
