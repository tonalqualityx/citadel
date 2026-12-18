import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { HUB_NO_STORE, hubError, requireHubReader } from '@/lib/hub/http';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * GET /api/hub/stamp: when Mike's hub last changed by a hand (a tap, or a change from chat on his word): the newest hub event.
 * His open screen asks every few seconds and reads the whole hub again only when this moves, so a change made from the front
 * session shows at once without a reload or a new morning run (task 181b9b49). Owner session, front session, bast lane.
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    const last = await prisma.hubEvent.findFirst({ where: { user_id: MIKE_USER_ID }, orderBy: { created_at: 'desc' }, select: { id: true, created_at: true } });
    return NextResponse.json({ stamp: last ? `${last.created_at.toISOString()}:${last.id}` : null }, { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
