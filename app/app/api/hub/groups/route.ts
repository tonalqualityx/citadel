import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { makeGroup } from '@/lib/hub/chat';
import { HUB_NO_STORE, hubChanger, hubError, requireHubChangeCaller, requireHubReader } from '@/lib/hub/http';
import { groupCreateSchema } from '@/lib/hub/schemas';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/** GET /api/hub/groups: the open groups made by hand (task 181b9b49). Owner session, front session, bast lane. */
export async function GET() {
  try {
    const auth = await requireAuth();
    requireHubReader(auth);
    const rows = await prisma.hubGroup.findMany({ where: { user_id: MIKE_USER_ID, closed_at: null }, orderBy: { created_at: 'asc' } });
    return NextResponse.json(
      { groups: rows.map((g) => ({ id: g.id, key: `c:group:${g.id}`, title: g.title, refs: g.refs, words: g.words, by: g.lane ?? g.actor, at: g.created_at.toISOString() })) },
      { headers: HUB_NO_STORE },
    );
  } catch (error) {
    return hubError(error);
  }
}

/**
 * POST /api/hub/groups  { title, refs, words? }
 * Make a group: the items named leave the cards they would join and show inside one card with this title (task 181b9b49). An
 * item already in another group moves here. Mike's session, or the front session with his exact words.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const caller = requireHubChangeCaller(auth);
    const body = groupCreateSchema.parse(await request.json());
    const who = hubChanger(caller, body.words);
    return NextResponse.json(await makeGroup(prisma, who, body), { status: 201, headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
