import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { unpin } from '@/lib/hub/chat';
import { HUB_NO_STORE, hubChanger, hubError, requireHubChangeCaller } from '@/lib/hub/http';
import { pinKeysShowingAs } from '@/lib/hub/load';
import { unpinSchema } from '@/lib/hub/schemas';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * POST /api/hub/today/off  { key, words? }
 * Take a card Mike put on Today off it again (task 181b9b49): the key he pinned, or the card it shows as. A card the morning
 * run chose is not pinned (404 not_pinned): put it off with Not now. Mike's session, or the front session with his words.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireHubChangeCaller(auth);
    const body = unpinSchema.parse(await request.json());
    const who = hubChanger(caller, body.words);
    const now = new Date();
    const keys = await pinKeysShowingAs(prisma, who.ownerId, body.key, now);
    return NextResponse.json(await unpin(prisma, who, body.key, keys, now, await resolveUserTimezone(who.ownerId)), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
