import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, hubChanger, requireHubChangeCaller } from '@/lib/hub/http';
import { wrongSchema } from '@/lib/hub/schemas';
import { wrong } from '@/lib/hub/wrong';

/**
 * POST /api/hub/wrong  { keys, reason, note? }
 * "This shouldn't be here" (spec 5.4, 7.2): hidden at once; an email's open asks close so the classifier learns; anything else
 * but a report goes to Dox. Mike's session, or the front session with his words (task 181b9b49).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireHubChangeCaller(auth);
    const body = wrongSchema.parse(await request.json());
    const who = hubChanger(caller, body.words);
    return NextResponse.json(await wrong(prisma, who, body, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
