import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, hubChanger, requireHubChangeCaller } from '@/lib/hub/http';
import { undoSchema } from '@/lib/hub/schemas';
import { undo } from '@/lib/hub/wrong';

/**
 * POST /api/hub/undo  { event_ids }
 * Puts back what a Not now or a Wrong did (spec 5.4): the state as it was, a handoff voided with a note on its card, closed
 * email asks reopened. Mike's session, or the front session with his words (task 181b9b49).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireHubChangeCaller(auth);
    const body = undoSchema.parse(await request.json());
    const who = hubChanger(caller, body.words);
    return NextResponse.json(await undo(prisma, who, body.event_ids, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
