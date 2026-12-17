import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubOwnerOrBast } from '@/lib/hub/http';
import { joinThread } from '@/lib/hub/incidents';
import { incidentThreadSchema } from '@/lib/hub/schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * POST /api/incidents/:id/threads  { thread_key: 'thread:<account>:<thread id>' }
 * Join an email thread to an incident, so the mail feed puts its messages on the timeline (dashboard version C step 3, spec
 * 9.1.2). Idempotent. Owner session or bast lane.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubOwnerOrBast(auth);
    const { id } = await params;
    if (!UUID_RE.test(id)) throw new ApiError('Not found', 404, 'not_found');
    const body = incidentThreadSchema.parse(await request.json());
    return NextResponse.json({ thread_keys: await joinThread(prisma, id, body.thread_key) }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
