import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubReader } from '@/lib/hub/http';
import { isContainerKey } from '@/lib/hub/keys';
import { loadContainer } from '@/lib/hub/load';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * GET /api/hub/containers/:key
 * One card's inner screen (spec 5.2): its items and sections; for c:project:<id> the my-work view (6.4). The key is URL
 * encoded. Owner session, front session, bast lane; everyone else 404 not_found.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    const { key: raw } = await params;
    let key: string;
    try {
      key = decodeURIComponent(raw);
    } catch {
      throw new ApiError('Not a card key', 400, 'invalid');
    }
    if (!isContainerKey(key)) throw new ApiError('Not a card key', 400, 'invalid');
    return NextResponse.json(await loadContainer(prisma, MIKE_USER_ID, key, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
