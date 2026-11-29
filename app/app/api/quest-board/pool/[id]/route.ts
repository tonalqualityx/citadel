import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { patchBodySchema, patchEntry, poolIdSchema } from '@/lib/quest-board/pool/service';

/**
 * PATCH /api/quest-board/pool/:id  { active?, weight? }
 * The only way to retire an entry or change how often it comes up (task 792d7a14; spec 3.14). Entries are never deleted.
 * Owner session, bast lane.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'bast']);
    const { id } = await params;
    const parsedId = poolIdSchema.safeParse(id);
    if (!parsedId.success) return NextResponse.json({ error: 'Not found', code: 'not_found' }, { status: 404, headers: QUEST_BOARD_NO_STORE });
    const body = patchBodySchema.parse(await request.json());
    return NextResponse.json(await patchEntry(parsedId.data, body), { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
