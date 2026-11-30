import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/middleware';
import { ApiError, handleApiError } from '@/lib/api/errors';
import { rejectCrossSiteRequest } from '@/lib/api/same-origin-guard';
import { requireImageCaller } from '@/lib/images/access';
import { MAX_IMAGE_BYTES, parseImageType, patchBodySchema, patchImages, uploadImage } from '@/lib/images/service';

type Params = { params: Promise<{ type: string; id: string }> };

const uuid = z.string().uuid();
const UPLOAD_SLACK = 64 * 1024;

function recordId(raw: string): string {
  const parsed = uuid.safeParse(raw);
  if (!parsed.success) throw new ApiError('Record not found', 404, 'not_found');
  return parsed.data;
}

/**
 * POST /api/images/:type/:id  multipart { slot, file, source_url? }
 * Upload a logo, a dark-ground logo or (agent, sites only) a home page thumbnail (project 976f672f; spec 3.4).
 * type is clients or sites. PNG, JPEG or WebP only, at most 2 MB. 201 { fields, image }.
 */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const auth = await requireAuth();
    const caller = requireImageCaller(auth);
    if (auth.via === 'session') {
      const blocked = rejectCrossSiteRequest(request, 'multipart/form-data');
      if (blocked) return blocked;
    }
    const p = await params;
    const type = parseImageType(p.type, ['clients', 'sites']) as 'clients' | 'sites';
    const id = recordId(p.id);
    const declared = Number(request.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES + UPLOAD_SLACK) throw new ApiError('That image is too large. The limit is 2 MB.', 413, 'too_large');
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError('The upload could not be read', 400, 'bad_upload');
    }
    const file = form.get('file') as { name?: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> } | string | null;
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') throw new ApiError('No file provided', 400, 'bad_upload');
    if (file.size > MAX_IMAGE_BYTES + UPLOAD_SLACK) throw new ApiError('That image is too large. The limit is 2 MB.', 413, 'too_large');
    const slot = form.get('slot');
    const sourceUrl = form.get('source_url');
    const out = await uploadImage(auth.userId, caller, {
      type,
      id,
      slot: typeof slot === 'string' ? slot : '',
      name: typeof file.name === 'string' ? file.name : '',
      bytes: Buffer.from(await file.arrayBuffer()),
      sourceUrl: caller === 'agent' && typeof sourceUrl === 'string' && sourceUrl.trim() ? sourceUrl.trim() : null,
    });
    return NextResponse.json(out, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PATCH /api/images/:type/:id  { icon?, clear?, logo_from_site?, request_fetch?, fetch_result? }
 * Pick an icon, clear a picture, copy a site's logo onto its client, ask for a fetch, or record a fetch result
 * (project 976f672f; spec 3.5). type is clients, sites or projects. 200 { fields, image }.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const auth = await requireAuth();
    const caller = requireImageCaller(auth);
    const p = await params;
    const type = parseImageType(p.type, ['clients', 'sites', 'projects']);
    const id = recordId(p.id);
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      throw new ApiError('Request body is not valid JSON', 400, 'invalid_json');
    }
    const body = patchBodySchema.parse(raw);
    return NextResponse.json(await patchImages(auth.userId, caller, type, id, body));
  } catch (error) {
    return handleApiError(error);
  }
}
