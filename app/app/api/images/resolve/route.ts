import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError, handleApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db/prisma';
import { requireImageCaller } from '@/lib/images/access';
import { resolveImages } from '@/lib/images/lookup';

const refSchema = z
  .object({
    site_id: z.string().uuid().nullable().optional(),
    client_id: z.string().uuid().nullable().optional(),
    project_id: z.string().uuid().nullable().optional(),
  })
  .strict();

/**
 * POST /api/images/resolve  { refs: ImageRef[] } (1 to 200, each with at least one id)
 * The picture for many records at once, in the same order (project 976f672f; spec 3.7).
 */
export async function POST(request: NextRequest) {
  try {
    requireImageCaller(await requireAuth());
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      throw new ApiError('Send refs as JSON', 400, 'bad_refs');
    }
    const parsed = z.object({ refs: z.array(refSchema).min(1).max(200) }).safeParse(raw);
    if (!parsed.success || parsed.data.refs.some((r) => !r.site_id && !r.client_id && !r.project_id)) {
      throw new ApiError('Send 1 to 200 refs, each with a site, client or project id', 400, 'bad_refs');
    }
    return NextResponse.json({ images: await resolveImages(prisma, parsed.data.refs) });
  } catch (error) {
    return handleApiError(error);
  }
}
