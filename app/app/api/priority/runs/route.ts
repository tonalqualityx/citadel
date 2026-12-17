import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { resolveUserTimezone } from '@/lib/services/user-timezone';
import { getZonedDateString } from '@/lib/utils/time';
import { buildRun, findMorningRun, toRunDto } from '@/lib/priority/run';
import { publishMorningRun } from '@/lib/priority/publish';
import { afterMorningRun } from '@/lib/hub/after-run';
import { runBodySchema, runsQuerySchema } from '@/lib/priority/schemas';

/**
 * POST /api/priority/runs  { kind: 'morning' | 'preview', force? }
 * Build Mike's ranking now (pool, lines, rank, day), store it, and for a morning run publish it to the board (spec
 * ~/Documents/projects/priority-rework/spec.md 9.2; task 6f6fe575). A second morning call on the same date answers the
 * existing run with 200 unless force (then a new run is built and published; the old row stays). Front session and bast
 * lanes only; everyone else 404 not_found.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['front', 'bast']);
    const body = runBodySchema.parse(await request.json());
    const now = new Date();
    if (body.kind === 'morning' && !body.force) {
      const date = getZonedDateString(now, await resolveUserTimezone(MIKE_USER_ID));
      const existing = await findMorningRun(prisma, MIKE_USER_ID, date);
      if (existing) return NextResponse.json({ run: toRunDto(existing), board: null, existing: true }, { status: 200, headers: QUEST_BOARD_NO_STORE });
    }
    const run = toRunDto(await buildRun(prisma, MIKE_USER_ID, body.kind, now));
    const board = body.kind === 'morning' ? await publishMorningRun(prisma, run) : null;
    // Dashboard version C step 4 (spec 9.2.2): deals from the run's sales units. Never fails the run.
    if (body.kind === 'morning') await afterMorningRun(prisma, run, now);
    return NextResponse.json({ run, board }, { status: 201, headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}

/**
 * GET /api/priority/runs?from=&to=&kind=
 * Runs between two of Mike's local dates (inclusive), newest first (spec 9.4). Owner session, front session, bast lane.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const sp = new URL(request.url).searchParams;
    const q = runsQuerySchema.parse({ from: sp.get('from') ?? undefined, to: sp.get('to') ?? undefined, kind: sp.get('kind') ?? undefined });
    const date: { gte?: Date; lte?: Date } = {};
    if (q.from) date.gte = new Date(`${q.from}T00:00:00.000Z`);
    if (q.to) date.lte = new Date(`${q.to}T00:00:00.000Z`);
    const rows = await prisma.priorityRun.findMany({
      where: { owner_user_id: MIKE_USER_ID, ...(q.kind ? { kind: q.kind } : {}), ...(q.from || q.to ? { date } : {}) },
      orderBy: [{ date: 'desc' }, { built_at: 'desc' }],
      take: 200,
    });
    return NextResponse.json({ runs: rows.map(toRunDto) }, { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
