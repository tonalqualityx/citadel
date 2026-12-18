import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { pin } from '@/lib/hub/chat';
import { HUB_NO_STORE, hubChanger, hubError, requireHubChangeCaller, requireHubReader } from '@/lib/hub/http';
import { loadPins } from '@/lib/hub/load';
import { pinSchema } from '@/lib/hub/schemas';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * GET /api/hub/today: the cards Mike put on Today for today (task 181b9b49), each with the card it shows as. Owner session,
 * front session, bast lane.
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    return NextResponse.json(await loadPins(prisma, MIKE_USER_ID, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}

/**
 * POST /api/hub/today  { key, place?, words? }
 * Put a card on Today for today at `place` (1 is the top; none is the end), whatever the morning run ranked (task 181b9b49).
 * An item puts the card that holds it there. A Not now or a Wrong on the key is lifted. Mike's session, or the front session
 * with his exact words; another lane key gets 403, everyone else 404.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireHubChangeCaller(auth);
    const body = pinSchema.parse(await request.json());
    const who = hubChanger(caller, body.words);
    const now = new Date();
    return NextResponse.json(await pin(prisma, who, body, now, await resolveUserTimezone(who.ownerId)), { status: 201, headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
