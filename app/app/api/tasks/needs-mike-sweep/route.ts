import { NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/errors';
import { sweepNeedsMike } from '@/lib/tasks/needs-mike-lift';

/**
 * POST /api/tasks/needs-mike-sweep: the daily backstop (task 8572d041). Every active card still tagged needs-mike, unchanged for an hour,
 * with no open question, no open task of Mike's, no key request and no worker failure flag behind it, loses the tag and gets one
 * internal note saying why, so the worker picks it up again. Idempotent. Run daily by ~/.local/bin/citadel-needs-mike-sweep.sh.
 */
export async function POST() {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);
    const out = await sweepNeedsMike();
    return NextResponse.json({ checked: out.checked, lifted: out.lifted.length, ids: out.lifted });
  } catch (error) {
    return handleApiError(error);
  }
}
