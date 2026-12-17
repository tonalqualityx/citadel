import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubReader } from '@/lib/hub/http';
import { moneyFeed } from '@/lib/hub/money';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * GET /api/hub/money
 * Every money item owed to Indelible today, for the machine's reminder pass (dashboard version C step 5, spec 9.3.2): who, what,
 * how much, since when, its drafted reminder, and `needs_draft`. Names and amounts only, never an email address. 503
 * money_read_failed when a source could not be read, so the pass drafts nothing on half a picture. Owner session, front
 * session, bast lane; everyone else 404 not_found.
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    return NextResponse.json(await moneyFeed(prisma, new Date(), await resolveUserTimezone(MIKE_USER_ID)), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
