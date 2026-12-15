import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/errors';
import { actorLaneField } from '@/lib/auth/actor-lane';
import { guardDoxOrderCheck } from '@/lib/dox/guard';
import { resultSchema } from '@/lib/order-checks/schemas';
import { projectsOfChecks, recordResult } from '@/lib/order-checks/write';

/**
 * Record one check of a project's order (spec 6.2): the owed rows it answers, the edges it adds and removes, and the reason shown on the card.
 * One transaction; the edges go through the same code as the dependencies route. No comment is posted: the card shows the record.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);
    const body = resultSchema.parse(await request.json());
    const projects = await projectsOfChecks(body.check_ids);
    await guardDoxOrderCheck(auth, request.headers, projects, { write: true });
    const lane = (await actorLaneField()).actor_lane ?? null;
    const out = await recordResult(body, { userId: auth.userId, lane });
    return NextResponse.json(out);
  } catch (error) {
    return handleApiError(error);
  }
}
