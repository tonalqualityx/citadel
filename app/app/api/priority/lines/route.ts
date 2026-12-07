import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NO_STORE, questBoardError } from '@/lib/quest-board/http';
import { requireQuestBoardCaller } from '@/lib/quest-board/owner';
import { loadPool } from '@/lib/priority/pool';
import { buildLines } from '@/lib/priority/line';

const querySchema = z.object({
  project_id: z.string().uuid().optional(),
  unit_key: z.string().min(1).max(300).optional(),
});

/**
 * GET /api/priority/lines?project_id=&unit_key=
 * Mike's lines, built now from live reads (spec ~/Documents/projects/priority-rework/spec.md 9.1; task 74d489ab): one per
 * project, person or single item with a move of his. With project_id or unit_key, only that unit, also when he has no
 * move in it (move null), so the re-cut check can read a project's line. Owner session, front session lane, bast lane;
 * everyone else 404 not_found. No-store.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
    const sp = new URL(request.url).searchParams;
    const q = querySchema.parse({ project_id: sp.get('project_id') ?? undefined, unit_key: sp.get('unit_key') ?? undefined });
    const fromKey = q.unit_key?.startsWith('project:') ? q.unit_key.slice('project:'.length) : null;
    if (fromKey !== null && !z.string().uuid().safeParse(fromKey).success) {
      return questBoardError(new z.ZodError([{ code: 'custom', path: ['unit_key'], message: 'A project unit key names a project id' }]));
    }
    const projectId = q.project_id ?? fromKey ?? null;
    const wanted = q.unit_key ?? (projectId ? `project:${projectId}` : null);

    const now = new Date();
    const pool = await loadPool(prisma, MIKE_USER_ID, now, { projectIds: projectId ? [projectId] : [] });
    const all = buildLines(pool, now);
    const lines = wanted ? all.filter((l) => l.unit_key === wanted) : all.filter((l) => l.move !== null);
    return NextResponse.json({ built_at: pool.checked_at, lines }, { headers: QUEST_BOARD_NO_STORE });
  } catch (error) {
    return questBoardError(error);
  }
}
