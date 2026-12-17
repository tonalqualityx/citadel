import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { recordFollowup } from '@/lib/hub/deals';
import { HUB_NO_STORE, hubError, requireHubBast } from '@/lib/hub/http';
import { dealIdSchema, followupSchema } from '@/lib/hub/schemas';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * POST /api/hub/deals/:id/followups  { thread_key, last_message_at, last_message_ref, last_from: 'us' | 'them' }
 * The newest message on a deal's thread, as the machine read it (dashboard version C step 4, spec 9.2.6). When we wrote last,
 * one follow-up clock runs five business days from it, idempotent on that message; when they wrote last, open clocks stop.
 * The clock opens a task for Mike holding a drafted follow-up. Nothing is ever sent. The bast lane only.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubBast(auth);
    const { id } = await params;
    if (!dealIdSchema.safeParse(id).success) throw new ApiError('Not found', 404, 'not_found');
    const body = followupSchema.parse(await request.json());
    const followup = await recordFollowup(
      prisma,
      id,
      { thread_key: body.thread_key, last_message_at: new Date(body.last_message_at), last_message_ref: body.last_message_ref, last_from: body.last_from },
      new Date(),
      await resolveUserTimezone(MIKE_USER_ID),
    );
    return NextResponse.json({ followup }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
