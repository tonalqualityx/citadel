import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/errors';
import { requireImageCaller } from '@/lib/images/access';
import { listTargets, targetsQuerySchema } from '@/lib/images/service';

/**
 * GET /api/images/targets?requested=1&type=client|site|project&id=<uuid>
 * What the image fetcher works from (project 976f672f; spec 3.3). Deleted rows are never returned; projects only when
 * type=project is asked for. Staff session or the Bast key.
 */
export async function GET(request: NextRequest) {
  try {
    requireImageCaller(await requireAuth());
    const sp = request.nextUrl.searchParams;
    const query = targetsQuerySchema.parse({
      requested: sp.get('requested') ?? undefined,
      type: sp.get('type') ?? undefined,
      id: sp.get('id') ?? undefined,
    });
    return NextResponse.json(await listTargets(query));
  } catch (error) {
    return handleApiError(error);
  }
}
