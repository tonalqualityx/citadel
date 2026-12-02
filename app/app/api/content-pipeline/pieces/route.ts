import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/errors';
import { boardCounts, boardFacets, filterBoard, loadBoard, pipelineSummaries } from '@/lib/content-pipeline/board';

/**
 * GET /api/content-pipeline/pieces
 * Every piece in production with its stage, holder and stalled mark (task c68ba92d; spec
 * implementation/plans/content-pipeline-screen.md 6.2). pm or admin only; no lane holds it. Facets and counts are over the
 * unfiltered board, so the filter menus never empty themselves. Read only: nothing here approves or moves a piece.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);
    const sp = request.nextUrl.searchParams;
    const now = new Date();
    const board = await loadBoard(prisma, now);
    const pieces = filterBoard(board, {
      pipeline: sp.get('pipeline'),
      client_id: sp.get('client_id'),
      type: sp.get('type'),
      stage: sp.get('stage'),
      holder: sp.get('holder'),
      stalled: sp.get('stalled') === '1' || sp.get('stalled') === 'true',
    });
    return NextResponse.json(
      {
        generated_at: now.toISOString(),
        pieces,
        pipelines: pipelineSummaries(),
        facets: boardFacets(board),
        counts: boardCounts(board),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
