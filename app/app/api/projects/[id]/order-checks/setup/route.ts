import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/errors';
import { actorLaneField } from '@/lib/auth/actor-lane';
import { guardDoxOrderCheck } from '@/lib/dox/guard';
import { setupSchema } from '@/lib/order-checks/schemas';
import { settleSetup } from '@/lib/order-checks/write';

/**
 * Settle the order checks of the tasks a project was set up with (spec 6.3): every owed joined row becomes checked with outcome setup. Refused
 * with 409 order_check_not_setup once work other than the setup card has started.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);
    const { id } = await params;
    const body = setupSchema.parse(await request.json());
    await guardDoxOrderCheck(auth, request.headers, [id], { write: true });
    const lane = (await actorLaneField()).actor_lane ?? null;
    return NextResponse.json(await settleSetup(id, body.reason, { userId: auth.userId, lane }));
  } catch (error) {
    return handleApiError(error);
  }
}
