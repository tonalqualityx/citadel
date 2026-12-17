import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubBast } from '@/lib/hub/http';
import { upsertReport } from '@/lib/hub/new-items';
import { newItemSchema } from '@/lib/hub/schemas';

/**
 * POST /api/hub/new  { kind: 'report', slug, title, url, task_id?, mike_task_ids?, question_ids?, sent_at }
 * The report feed (spec 5.5): a report page sent to Mike shows in his New spot. A repeat slug updates the title and url and
 * keeps his state. The bast lane only.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const who = requireHubBast(auth);
    const body = newItemSchema.parse(await request.json());
    return NextResponse.json(await upsertReport(prisma, who.ownerId, body), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
