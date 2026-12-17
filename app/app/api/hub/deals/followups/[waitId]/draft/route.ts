import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { recordFollowupDraft } from '@/lib/hub/deals';
import { HUB_NO_STORE, hubError, requireHubBast } from '@/lib/hub/http';
import { dealIdSchema, followupDraftSchema } from '@/lib/hub/schemas';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * PUT /api/hub/deals/followups/:waitId/draft  { draft_id, draft_url }
 * The machine drafted a due follow-up in Mike's inbox (dashboard version C step 4, spec 9.2.6). The draft is kept on its clock
 * and its link goes on Mike's task as one internal note. 409 not_due before the clock has made his task. The bast lane only.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ waitId: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubBast(auth);
    const { waitId } = await params;
    if (!dealIdSchema.safeParse(waitId).success) throw new ApiError('Not found', 404, 'not_found');
    const body = followupDraftSchema.parse(await request.json());
    return NextResponse.json({ followup: await recordFollowupDraft(prisma, waitId, body, new Date(), await resolveUserTimezone(MIKE_USER_ID)) }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
