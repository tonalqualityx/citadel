import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/middleware';
import { prisma } from '@/lib/db/prisma';
import { setHubHome } from '@/lib/hub/home';
import { HUB_NO_STORE, hubError, requireHubBast } from '@/lib/hub/http';
import { hubHomeSchema } from '@/lib/hub/schemas';

/**
 * PUT /api/hub/home  { on, source }
 * The switch (spec 8.3; task cc3d78d9): on sets Mike's first screen to the hub and records his words and when; off puts the
 * Quest Board back. The bast lane only; Mike changes it himself in Settings.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const who = requireHubBast(auth);
    const body = hubHomeSchema.parse(await request.json());
    return NextResponse.json(await setHubHome(prisma, who.ownerId, body, new Date()), { headers: HUB_NO_STORE });
  } catch (error) {
    return hubError(error);
  }
}
