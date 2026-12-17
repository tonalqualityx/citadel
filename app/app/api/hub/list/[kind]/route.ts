import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubReader } from '@/lib/hub/http';
import { LIST_KEYS, loadList } from '@/lib/hub/load';
import type { HubListKey } from '@/lib/hub/types';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * GET /api/hub/list/:kind
 * Every visible card of one kind, in run order (spec 5.3): deal, clientproject, client, own, emails, admin, money, incident;
 * `projects` is the active projects list; `new` is the whole New spot. Owner session, front session, bast lane.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    const { kind } = await params;
    if (!(LIST_KEYS as readonly string[]).includes(kind)) throw new ApiError('Not a list', 400, 'invalid');
    return NextResponse.json(await loadList(prisma, MIKE_USER_ID, kind as HubListKey, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
