import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubOwner } from '@/lib/hub/http';
import { notNow } from '@/lib/hub/not-now';
import { notNowSchema } from '@/lib/hub/schemas';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * POST /api/hub/not-now  { keys, scope?, reasons?, note? }
 * Mike's put-off (spec 5.4, 7.1): the system picks the return; a third on one key goes to Dox. `scope: 'new'` only takes a
 * row out of the New spot. Mike's session only: a lane key gets 403, everyone else 404.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const who = requireHubOwner(auth);
    const body = notNowSchema.parse(await request.json());
    const out = await notNow(prisma, who, body, new Date(), await resolveUserTimezone(who.ownerId));
    return NextResponse.json(out, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
