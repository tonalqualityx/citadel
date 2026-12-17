import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubReader } from '@/lib/hub/http';
import { listFeed } from '@/lib/hub/incidents';
import { incidentListSchema } from '@/lib/hub/schemas';

/**
 * GET /api/incidents?scope=feed
 * Open incidents and those closed in the last two days, for the mail feed (dashboard version C step 3, spec 9.1.4). Owner session,
 * front session, bast lane; everyone else 404 not_found.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    incidentListSchema.parse({ scope: request.nextUrl.searchParams.get('scope') ?? undefined });
    return NextResponse.json(await listFeed(prisma, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
