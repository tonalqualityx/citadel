import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { buildRanking, toRunDto } from '@/lib/priority/run';
import { outranksRun } from '@/lib/priority/rank';
import { rankQuerySchema } from '@/lib/priority/schemas';

/**
 * GET /api/priority/rank?against_run=<id>
 * A fresh rank, not stored (spec 9.3). With against_run, also `outranks`: units new since that run (not among its group
 * items nor today's board cards) that rank above every unit still open in today's groups. Crisis units are never in it.
 * Owner session, front session, bast lane.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const q = rankQuerySchema.parse({ against_run: new URL(request.url).searchParams.get('against_run') ?? undefined });
    const now = new Date();
    const fresh = await buildRanking(prisma, MIKE_USER_ID, now);
    if (!q.against_run) return NextResponse.json({ built_at: now.toISOString(), units: fresh.ranked }, { headers: QUEST_BOARD_NO_STORE });

    const row = await prisma.priorityRun.findFirst({ where: { id: q.against_run, owner_user_id: MIKE_USER_ID } });
    if (!row) throw new ApiError('Not found', 404, 'not_found');
    const run = toRunDto(row);
    const day = await prisma.questBoardDay.findUnique({
      where: { owner_user_id_date: { owner_user_id: MIKE_USER_ID, date: new Date(`${fresh.date}T00:00:00.000Z`) } },
      select: { items: { select: { ref_key: true, state: true, added_by: true, group_key: true } } },
    });
    const outranks = outranksRun(fresh.ranked, run, day?.items ?? []);
    return NextResponse.json({ built_at: now.toISOString(), units: fresh.ranked, outranks }, { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
