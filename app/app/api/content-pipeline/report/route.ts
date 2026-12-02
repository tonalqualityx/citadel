import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { ApiError, handleApiError } from '@/lib/api/errors';
import { applyReport, parseReport } from '@/lib/content-pipeline/intake';

/**
 * POST /api/content-pipeline/report
 * The intake for machine content pipelines (task c68ba92d; spec implementation/plans/content-pipeline-screen.md 6.1).
 * A key on lane content-feed (Bast user, always enforced, this route only), or a pm/admin session for tests and a hand fix.
 * Upserts the piece, moves its stage, records a fault or an end. A report is data: no activity log, no notification.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError('Body must be JSON', 400);
    }
    const result = await applyReport(prisma, parseReport(body));
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
