import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, hubChanger, requireHubChangeCaller } from '@/lib/hub/http';
import { containerRealDates } from '@/lib/hub/load';
import { notNow } from '@/lib/hub/not-now';
import { notNowSchema } from '@/lib/hub/schemas';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * POST /api/hub/not-now  { keys, scope?, reasons?, note? }
 * Mike's put-off (spec 5.4, 7.1): the system picks the return; a third on one key goes to Dox. `scope: 'new'` only takes a
 * row out of the New spot. Mike's session, or the front session with his words (task 181b9b49); another lane key gets 403, everyone else 404.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireHubChangeCaller(auth);
    const body = notNowSchema.parse(await request.json());
    const who = hubChanger(caller, body.words);
    const now = new Date();
    // A whole card is capped by the date it shows (7.1, 7.5); a New-spot clear changes no return, so it skips the read.
    const cardDates = body.scope === 'new' ? {} : await containerRealDates(prisma, who.ownerId, body.keys, now);
    const out = await notNow(prisma, who, body, now, await resolveUserTimezone(who.ownerId), cardDates);
    return NextResponse.json(out, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
