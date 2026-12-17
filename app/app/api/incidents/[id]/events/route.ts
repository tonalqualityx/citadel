import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubBast } from '@/lib/hub/http';
import { addEvents, isThreadKey, updateSummary } from '@/lib/hub/incidents';
import { incidentEventsSchema } from '@/lib/hub/schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * POST /api/incidents/:id/events  { events: [{ kind, at, text, by, ref, thread_key?, url?, task_id? }], summary?, checked_at?, up? }
 * Add lines to an incident's timeline (dashboard version C step 3, spec 9.1.2): what was tried, checks, results, notes, client
 * emails both ways and the drafted note. Idempotent on kind and ref. `summary`, `checked_at` and `up` update the incident's one
 * line in place. No email address in any line. The bast lane only.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    requireHubBast(auth);
    const { id } = await params;
    if (!UUID_RE.test(id)) throw new ApiError('Not found', 404, 'not_found');
    const body = incidentEventsSchema.parse(await request.json());
    for (const e of body.events) if (e.thread_key !== undefined && !isThreadKey(e.thread_key)) throw new ApiError('Not a thread key', 400, 'invalid');
    const exists = await prisma.incident.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new ApiError('Not found', 404, 'not_found');
    const added = await addEvents(
      prisma,
      id,
      body.events.map((e) => ({ kind: e.kind, at: new Date(e.at), text: e.text, by: e.by, ref: e.ref, thread_key: e.thread_key ?? null, url: e.url ?? null, task_id: e.task_id ?? null })),
    );
    if (body.summary !== undefined || body.checked_at !== undefined || body.up !== undefined) {
      await updateSummary(prisma, id, { summary: body.summary, checked_at: body.checked_at ? new Date(body.checked_at) : null, up: body.up ?? null });
    }
    return NextResponse.json({ added }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
