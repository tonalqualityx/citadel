import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/errors';
import { guardDoxOrderCheck } from '@/lib/dox/guard';
import { listOrderChecks } from '@/lib/order-checks/read';
import { createSchema, listQuerySchema } from '@/lib/order-checks/schemas';
import { createOwedRow } from '@/lib/order-checks/write';

/**
 * Project order checks (project 66a6b50b; spec ~/Documents/projects/project-order-check/work/spec.md, 6.1). A row is one task joining or
 * leaving a project; the trigger on tasks writes them. GET lists rows with their card (read even when deleted). POST adds an owed row Citadel
 * did not write (the gap check's repair). Lanes: lib/auth/lane-scopes.ts; Dox only on a pass of the row's project (lib/dox/guard.ts).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);
    const sp = new URL(request.url).searchParams;
    const q = listQuerySchema.parse(Object.fromEntries(sp.entries()));
    await guardDoxOrderCheck(auth, request.headers, [q.project_id], { write: false });
    const { checks, total } = await listOrderChecks({
      state: q.state,
      project_id: q.project_id,
      task_id: q.task_id,
      owed_before: q.owed_before ? new Date(q.owed_before) : undefined,
      page: q.page,
      limit: q.limit,
    });
    return NextResponse.json({ checks, total, page: q.page, limit: q.limit });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['pm', 'admin']);
    const body = createSchema.parse(await request.json());
    await guardDoxOrderCheck(auth, request.headers, [body.project_id], { write: true });
    const row = await createOwedRow(body);
    return NextResponse.json(row, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
