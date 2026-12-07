import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { toRunDto } from '@/lib/priority/run';
import { deliveryBodySchema, runIdSchema } from '@/lib/priority/schemas';

/**
 * PATCH /api/priority/runs/:id  { message_text, delivered_at, delivery: { path, detail } }
 * The daily message job writes back the text it delivered, once per run (spec 9.4); a second write answers 409
 * already_delivered. Front session and bast lanes only.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['front', 'bast']);
    const { id } = await params;
    if (!runIdSchema.safeParse(id).success) throw new ApiError('Not found', 404, 'not_found');
    const body = deliveryBodySchema.parse(await request.json());
    const run = await prisma.priorityRun.findFirst({ where: { id, owner_user_id: MIKE_USER_ID } });
    if (!run) throw new ApiError('Not found', 404, 'not_found');
    // Only the first write lands, even when two arrive together.
    const res = await prisma.priorityRun.updateMany({
      where: { id, delivered_at: null },
      data: { message_text: body.message_text, delivered_at: new Date(body.delivered_at), delivery: body.delivery },
    });
    if (res.count === 0) throw new ApiError('This run was already delivered', 409, 'already_delivered');
    const updated = await prisma.priorityRun.findUniqueOrThrow({ where: { id } });
    return NextResponse.json({ run: toRunDto(updated) }, { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
