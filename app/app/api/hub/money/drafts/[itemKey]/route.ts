import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubBast } from '@/lib/hub/http';
import { recordMoneyDraft } from '@/lib/hub/money';
import { moneyDraftSchema, moneyItemKeySchema } from '@/lib/hub/schemas';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { resolveUserTimezone } from '@/lib/services/user-timezone';

/**
 * PUT /api/hub/money/drafts/:item_key  { client_id?, draft_id, draft_url, for_amount }
 * The machine drafted a reminder in Mike's inbox for one money item (dashboard version C step 5, spec 9.3.2). Kept per item; a
 * different amount later needs a new draft. 404 not_found for a key that is not owed today; 409 amount_changed when the
 * amount is not what is owed now; 409 clock_drafts for a payment-stop item. Never a send. The bast lane only.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ itemKey: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubBast(auth);
    const { itemKey } = await params;
    let key = itemKey;
    try {
      key = decodeURIComponent(itemKey);
    } catch {
      throw new ApiError('Not found', 404, 'not_found');
    }
    if (!moneyItemKeySchema.safeParse(key).success) throw new ApiError('Not found', 404, 'not_found');
    const body = moneyDraftSchema.parse(await request.json());
    return NextResponse.json({ draft: await recordMoneyDraft(prisma, key, body, new Date(), await resolveUserTimezone(MIKE_USER_ID)) }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
