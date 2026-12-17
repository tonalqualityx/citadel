import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { closeHandoff } from '@/lib/hub/handoffs';
import { HUB_NO_STORE, hubError, requireHubHandoffCaller } from '@/lib/hub/http';
import { handoffPatchSchema } from '@/lib/hub/schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * PATCH /api/hub/handoffs/:id  { state: 'done', outcome, outcome_note? }
 * Dox closes a handoff with what he did (spec 5.6). The bast lane and the dox lane.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    const who = requireHubHandoffCaller(auth);
    const { id } = await params;
    if (!UUID_RE.test(id)) throw new ApiError('Handoff not found', 404, 'not_found');
    const body = handoffPatchSchema.parse(await request.json());
    return NextResponse.json({ handoff: await closeHandoff(prisma, id, body, who, new Date()) }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
