import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubReader } from '@/lib/hub/http';
import { loadDealFeed } from '@/lib/hub/load';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * GET /api/hub/deals
 * Every open deal, with what the machine's deal pass needs (dashboard version C step 4, spec 9.2.3 and 9.2.6): its stage, its
 * words, whether it has its three options, its threads and tasks, its follow-up clocks, and `on_hub` when it has a card on
 * today's screen. Owner session, front session, bast lane; everyone else 404 not_found.
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    return NextResponse.json(await loadDealFeed(prisma, MIKE_USER_ID, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
