import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubOwnerOrBast, requireHubReader } from '@/lib/hub/http';
import { closeIncident, getIncident } from '@/lib/hub/incidents';
import { incidentPatchSchema } from '@/lib/hub/schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function incidentId(params: Promise<{ id: string }>): Promise<string> {
  const { id } = await params;
  if (!UUID_RE.test(id)) throw new ApiError('Not found', 404, 'not_found');
  return id;
}

/**
 * GET /api/incidents/:id
 * The incident, its timeline in `at` order and its tasks (dashboard version C step 3, spec 9.1.2). A closed incident keeps every
 * line. Owner session, front session, bast lane; everyone else 404 not_found.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    return NextResponse.json(await getIncident(prisma, await incidentId(params)), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}

/**
 * PATCH /api/incidents/:id  { state: 'closed', close_reason, note? }
 * Close the incident: its site down signals close, and every open task inside it is tagged no-client-note, moved to done and
 * given one comment (spec 9.1.2). Owner session or bast lane. Closing a closed incident changes nothing (closed false).
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    const who = requireHubOwnerOrBast(auth);
    const id = await incidentId(params);
    const body = incidentPatchSchema.parse(await request.json());
    const result = await closeIncident(prisma, id, {
      reason: body.close_reason,
      note: body.note ?? null,
      by: who.actor === 'mike' ? 'mike' : 'bast',
      actor: auth,
      claimToken: request.headers.get('x-claim-token'),
    });
    return NextResponse.json({ ...result, ...(await getIncident(prisma, id)) }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
