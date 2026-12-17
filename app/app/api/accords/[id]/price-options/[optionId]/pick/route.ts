import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { pickOption } from '@/lib/hub/deals';
import { HUB_NO_STORE, hubError, requireHubOwner } from '@/lib/hub/http';
import { dealIdSchema, pickSchema } from '@/lib/hub/schemas';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * POST /api/accords/:id/price-options/:optionId/pick  { unpick?: boolean }
 * Mike's tap, "Use this price" (dashboard version C step 4, spec 9.2.4): picks one option, clears the others and sets the
 * deal's price to it; `unpick` clears the pick and the price. His session only: a lane key gets 403. Nothing quotes a client.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; optionId: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubOwner(auth);
    const { id, optionId } = await params;
    if (!dealIdSchema.safeParse(id).success || !dealIdSchema.safeParse(optionId).success) throw new ApiError('Not found', 404, 'not_found');
    const text = await request.text();
    const body = pickSchema.parse(text.trim() ? JSON.parse(text) : {});
    return NextResponse.json(await pickOption(prisma, id, optionId, !!body.unpick, MIKE_USER_ID, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
