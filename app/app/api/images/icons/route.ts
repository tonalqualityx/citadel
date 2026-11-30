import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/errors';
import { requireImageCaller } from '@/lib/images/access';
import { ICON_CHOICES } from '@/lib/images/icons';

/** GET /api/images/icons: the icon list (project 976f672f; spec 3.6). The fetcher and the swap control keep no copy. */
export async function GET() {
  try {
    requireImageCaller(await requireAuth());
    return NextResponse.json({ icons: ICON_CHOICES });
  } catch (error) {
    return handleApiError(error);
  }
}
