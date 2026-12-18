import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { changeGroup } from '@/lib/hub/chat';
import { HUB_NO_STORE, hubChanger, hubError, requireHubChangeCaller } from '@/lib/hub/http';
import { groupPatchSchema } from '@/lib/hub/schemas';

/**
 * PATCH /api/hub/groups/:id  { title?, add?, remove?, close?, words? }
 * Rename a group made by hand, add items, take items out, or close it so its items go back to their own cards (task 181b9b49).
 * Mike's session, or the front session with his exact words.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth();
    const caller = requireHubChangeCaller(auth);
    const { id } = await params;
    const groupId = z.string().uuid().parse(id);
    const body = groupPatchSchema.parse(await request.json());
    const who = hubChanger(caller, body.words);
    return NextResponse.json(await changeGroup(prisma, who, groupId, body, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
