import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { setPriceOptions } from '@/lib/hub/deals';
import { HUB_NO_STORE, hubError, requireHubBast } from '@/lib/hub/http';
import { dealIdSchema, priceOptionsSchema } from '@/lib/hub/schemas';

/**
 * PUT /api/accords/:id/price-options  { options: [{ kind, amount, reason, basis }] x3 }
 * The deal's three price options, lean, recommended and full, each with its reason and what it was priced from (dashboard
 * version C step 4, spec 9.2.3). Written by Bast; the bast lane only. It writes no price anywhere else and sends nothing.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubBast(auth);
    const { id } = await params;
    if (!dealIdSchema.safeParse(id).success) throw new ApiError('Not found', 404, 'not_found');
    const body = priceOptionsSchema.parse(await request.json());
    const options = await setPriceOptions(prisma, id, body.options, 'bast', new Date());
    return NextResponse.json({ options }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
