import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubOwner } from '@/lib/hub/http';
import { wrongSchema } from '@/lib/hub/schemas';
import { wrong } from '@/lib/hub/wrong';

/**
 * POST /api/hub/wrong  { keys, reason, note? }
 * "This shouldn't be here" (spec 5.4, 7.2): hidden at once; an email's open asks close so the classifier learns; anything else
 * but a report goes to Dox. Mike's session only.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const who = requireHubOwner(auth);
    const body = wrongSchema.parse(await request.json());
    return NextResponse.json(await wrong(prisma, who, body, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
