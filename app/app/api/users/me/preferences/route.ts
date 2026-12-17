import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requireAuth } from '@/lib/auth/middleware';
import { handleApiError, AuthError } from '@/lib/api/errors';
import { z } from 'zod';
import { isQuestBoardOwner } from '@/lib/quest-board/owner';

const updatePreferencesSchema = z.object({
  naming_convention: z.enum(['awesome', 'standard']).optional(),
  theme: z.enum(['light', 'dim', 'dark', 'system']).optional(),
  notification_bundle: z.boolean().optional(),
  // Clarity Phase 7 (P2) — the Today section's list/board lens, persisted cross-device.
  today_view: z.enum(['list', 'board']).optional(),
  // Clarity Phase 3 (Reckoning, spec Q9/G10) — Today's energy filter chip, persisted
  // cross-device same as today_view above.
  energy_filter: z.enum(['all', 'low_energy', 'deep_work']).optional(),
  // Home screen Slice 1: which first screen /dashboard renders. 'home' is admin-only; 'quest' (the Quest Board, task
  // 5a0a0348) and 'hub' (dashboard version C, task cc3d78d9) are the owner's only.
  home_view: z.enum(['overlook', 'home', 'quest', 'hub']).optional(),
  // Automatic time tracking (Mike, 2026-11-26): the designer portal starts this person's timer only while on.
  auto_time_tracking: z.boolean().optional(),
  // Recurring work tab: which groups this person collapsed, kept across devices.
  recurring_collapsed_groups: z.array(z.string().max(120)).max(100).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();

    const preferences = await prisma.userPreference.findUnique({
      where: { user_id: auth.userId },
      select: {
        naming_convention: true,
        theme: true,
        notification_bundle: true,
        today_view: true,
        energy_filter: true,
        home_view: true,
        auto_time_tracking: true,
        recurring_collapsed_groups: true,
      },
    });

    // Only an admin can be on the home screen, and only the owner on the Quest Board or the new dashboard, whatever is stored.
    let stored = preferences;
    if (stored && auth.role !== 'admin') stored = { ...stored, home_view: 'overlook' as const };
    else if ((stored?.home_view === 'quest' || stored?.home_view === 'hub') && !isQuestBoardOwner(auth.userId)) {
      stored = { ...stored, home_view: 'home' as const };
    }

    // Return defaults if no preferences exist
    return NextResponse.json({
      preferences: stored || {
        naming_convention: 'awesome',
        theme: 'system',
        notification_bundle: true,
        today_view: 'list',
        energy_filter: 'all',
        home_view: 'overlook',
        auto_time_tracking: false,
        recurring_collapsed_groups: [] as string[],
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireAuth();
    const body = await request.json();

    const validated = updatePreferencesSchema.parse(body);

    if (validated.home_view === 'home' && auth.role !== 'admin') {
      throw new AuthError('Only an admin can turn on the home screen', 403);
    }
    if (validated.home_view === 'quest' && (auth.role !== 'admin' || !isQuestBoardOwner(auth.userId))) {
      throw new AuthError('The Quest Board is not available for this user', 403);
    }
    if (validated.home_view === 'hub' && (auth.role !== 'admin' || !isQuestBoardOwner(auth.userId))) {
      throw new AuthError('The new dashboard is not available for this user', 403);
    }

    // Upsert preferences
    const preferences = await prisma.userPreference.upsert({
      where: { user_id: auth.userId },
      update: validated,
      create: {
        user_id: auth.userId,
        naming_convention: validated.naming_convention ?? 'awesome',
        theme: validated.theme ?? 'system',
        notification_bundle: validated.notification_bundle ?? true,
        today_view: validated.today_view ?? 'list',
        energy_filter: validated.energy_filter ?? 'all',
        home_view: validated.home_view ?? 'overlook',
        auto_time_tracking: validated.auto_time_tracking ?? false,
        recurring_collapsed_groups: validated.recurring_collapsed_groups ?? [],
      },
      select: {
        naming_convention: true,
        theme: true,
        notification_bundle: true,
        today_view: true,
        energy_filter: true,
        home_view: true,
        auto_time_tracking: true,
        recurring_collapsed_groups: true,
      },
    });

    return NextResponse.json({ preferences });
  } catch (error) {
    return handleApiError(error);
  }
}
