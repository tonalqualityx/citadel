import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { listHandoffs } from '@/lib/hub/handoffs';
import { HUB_NO_STORE, hubError, requireHubHandoffCaller } from '@/lib/hub/http';
import { handoffQuerySchema } from '@/lib/hub/schemas';

/**
 * GET /api/hub/handoffs?state=open&project_id=
 * What Dox must look at (spec 5.6, 7.3): each item Mike put off three times or marked as not his, with his reasons and its
 * card. The bast lane and the dox lane.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireHubHandoffCaller(auth);
    const q = handoffQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return NextResponse.json({ handoffs: await listHandoffs(prisma, q) }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
