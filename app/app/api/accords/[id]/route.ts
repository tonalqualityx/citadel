import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError, ApiError } from '@/lib/api/errors';
import { formatAccordResponse } from '@/lib/api/formatters';
import { questBoardCaller } from '@/lib/quest-board/owner';
import { dealStepPatch } from '@/lib/hub/deals';
import { DEAL_FIELD_KEYS, dealFieldsSchema } from '@/lib/hub/schemas';

const updateAccordSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  client_id: z.string().uuid().optional().nullable(),
  owner_id: z.string().uuid().optional(),
  lead_name: z.string().max(255).optional().nullable(),
  lead_business_name: z.string().max(255).optional().nullable(),
  lead_email: z.string().email().optional().nullable().or(z.literal('')),
  lead_phone: z.string().max(50).optional().nullable(),
  lead_notes: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  rejection_reason: z.string().optional().nullable(),
  payment_confirmed: z.boolean().optional(),
  // project-record-citadel-changes.md section 2.1 (ruling 33) — must ship together with the
  // formatAccordResponse additions or feature-detection in project_record.py never flips to
  // true (see that doc's 2.2 note): without this, a PATCH carrying these keys is silently
  // accepted and silently dropped (zod strips unknown keys by default).
  pipeline_stage: z.string().max(50).optional().nullable(),
  pipeline_stage_at: z.string().datetime().optional().nullable(),
  record_dir: z.string().max(1000).optional().nullable(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth();
    const { id } = await params;

    const accord = await prisma.accord.findUnique({
      where: { id, is_deleted: false },
      include: {
        client: {
          select: { id: true, name: true, status: true },
        },
        owner: {
          select: { id: true, name: true, email: true, avatar_url: true },
        },
        charter_items: {
          where: { is_deleted: false },
          include: {
            ware: { select: { id: true, name: true, type: true } },
          },
          orderBy: { sort_order: 'asc' },
        },
        commission_items: {
          where: { is_deleted: false },
          include: {
            ware: { select: { id: true, name: true, type: true } },
            project: { select: { id: true, name: true, budget_amount: true } },
          },
          orderBy: { sort_order: 'asc' },
        },
        keep_items: {
          where: { is_deleted: false },
          include: {
            site: { select: { id: true, name: true, url: true } },
            hosting_plan: { select: { id: true, name: true, rate: true } },
            maintenance_plan: { select: { id: true, name: true, rate: true } },
          },
          orderBy: { sort_order: 'asc' },
        },
      },
    });

    if (!accord) {
      throw new ApiError('Accord not found', 404);
    }

    return NextResponse.json(formatAccordResponse(accord));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth();
    const { id } = await params;

    const body = await request.json();
    // Dashboard version C step 4 (spec 9.2.1): the deal's stage, words and price range. Mike's session or the bast lane only;
    // the other fields keep their own rule (pm or admin).
    const hasDealFields = !!body && typeof body === 'object' && DEAL_FIELD_KEYS.some((k) => k in body);
    const hasOtherFields = !!body && typeof body === 'object' && Object.keys(body).some((k) => !(DEAL_FIELD_KEYS as readonly string[]).includes(k));
    if (hasDealFields) {
      const caller = questBoardCaller(auth);
      if (caller !== 'owner' && caller !== 'bast') throw new ApiError('Only Mike or the bast lane sets a deal’s stage, words or price range.', 403, 'owner_or_bast');
    }
    if (hasOtherFields || !hasDealFields) requireRole(auth, ['pm', 'admin']);
    const data = updateAccordSchema.parse(body);
    const deal = dealFieldsSchema.parse(body);
    if (deal.price_low != null && deal.price_high != null && deal.price_low > deal.price_high) throw new ApiError('price_low must not be above price_high.', 400, 'price_range');
    const dealData = hasDealFields
      ? {
          ...(await dealStepPatch(prisma, id, deal.deal_step, new Date())),
          ...(deal.work_type !== undefined ? { work_type: deal.work_type || null } : {}),
          ...(deal.ask_summary !== undefined ? { ask_summary: deal.ask_summary || null } : {}),
          ...(deal.price_low !== undefined ? { price_low: deal.price_low } : {}),
          ...(deal.price_high !== undefined ? { price_high: deal.price_high } : {}),
        }
      : {};

    const accord = await prisma.accord.update({
      where: { id },
      data: {
        ...dealData,
        ...data,
        lead_email: data.lead_email === '' ? null : data.lead_email,
        pipeline_stage_at:
          data.pipeline_stage_at !== undefined
            ? data.pipeline_stage_at
              ? new Date(data.pipeline_stage_at)
              : null
            : undefined,
      },
      include: {
        client: {
          select: { id: true, name: true, status: true },
        },
        owner: {
          select: { id: true, name: true, email: true, avatar_url: true },
        },
        charter_items: {
          where: { is_deleted: false },
          include: {
            ware: { select: { id: true, name: true, type: true } },
          },
          orderBy: { sort_order: 'asc' },
        },
        commission_items: {
          where: { is_deleted: false },
          include: {
            ware: { select: { id: true, name: true, type: true } },
            project: { select: { id: true, name: true, budget_amount: true } },
          },
          orderBy: { sort_order: 'asc' },
        },
        keep_items: {
          where: { is_deleted: false },
          include: {
            site: { select: { id: true, name: true, url: true } },
            hosting_plan: { select: { id: true, name: true, rate: true } },
            maintenance_plan: { select: { id: true, name: true, rate: true } },
          },
          orderBy: { sort_order: 'asc' },
        },
      },
    });

    return NextResponse.json(formatAccordResponse(accord));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth();
    requireRole(auth, ['admin']);
    const { id } = await params;

    // Soft delete
    await prisma.accord.update({
      where: { id },
      data: { is_deleted: true },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error);
  }
}
