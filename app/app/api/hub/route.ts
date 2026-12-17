import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubReader } from '@/lib/hub/http';
import { loadHub } from '@/lib/hub/load';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * GET /api/hub
 * Mike's new dashboard in one read (dashboard version C, spec 5.1): today's stored morning run grouped into cards, the count
 * cards, the counted kinds, the rest line and the New spot. It never ranks. Owner session, front session, bast lane; everyone
 * else 404 not_found.
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    return NextResponse.json(await loadHub(prisma, MIKE_USER_ID, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
