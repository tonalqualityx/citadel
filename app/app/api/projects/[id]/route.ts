import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError, ApiError } from '@/lib/api/errors';
import { formatProjectResponse } from '@/lib/api/formatters';
import { assertInitiativeLinkable } from '@/lib/initiatives/service';
import { canTransitionProjectStatus } from '@/lib/calculations/status';
import { healBlockedTasks } from '@/lib/services/dependencies';
import { guardDoxProjectPatch, isDoxLane } from '@/lib/dox/guard';
import { actorOf } from '@/lib/tasks/triage-rev';
import { changedDates, recordDateChanges } from '@/lib/tasks/date-changes';
import { PLAN_SOURCE_MESSAGE, planSourceFits, projectDateSourceSchema } from '@/lib/tasks/plan-schema';
import { mayReadDeal } from '@/lib/deals/access';
import { readDeals } from '@/lib/deals/read';
import { resolveImage } from '@/lib/images/lookup';
import { PROJECT_IMAGE_FIELDS, imageFieldsOf } from '@/lib/images/fields';

const updateProjectSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.any().optional().nullable(), // Can be string or BlockNote document (array)
  type: z.enum(['project', 'retainer', 'internal']).optional(),
  billing_type: z.enum(['fixed', 'hourly', 'retainer', 'none']).optional().nullable(),
  client_id: z.string().uuid().optional(),
  site_id: z.string().uuid().optional().nullable(),
  initiative_id: z.string().uuid().optional().nullable(),
  start_date: z.string().datetime().optional().nullable(),
  target_date: z.string().datetime().optional().nullable(),
  completed_date: z.string().datetime().optional().nullable(),
  budget_amount: z.number().min(0).optional().nullable(),
  budget_hours: z.number().min(0).optional().nullable(),
  hourly_rate: z.number().min(0).optional().nullable(),
  is_retainer: z.boolean().optional(),
  workload_completed_mode: z.enum(['low', 'medium', 'high', 'actual']).optional(),
  dependencies_ordering_only: z.boolean().optional(),
  notes: z.string().optional().nullable(),
  portal_visibility: z.enum(['inherit', 'restricted', 'hidden']).optional(),
  /** Where a start or launch date came from; recorded as a change line on the project's setup card. Dox must give it with a date. Kind `plan` (a date
   * replanned from the plan) is accepted on an internal project only. */
  date_source: projectDateSourceSchema.optional(),
  plan_folder: z
    .string()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => (v == null ? v : v.trim() || null)),
});

const lockBudgetSchema = z.object({
  lock_budget: z.literal(true),
  budget_hours: z.number().min(0),
  hourly_rate: z.number().min(0).optional(),
  budget_amount: z.number().min(0).optional(),
});

const updateStatusSchema = z.object({
  status: z.enum([
    'quote',
    'queue',
    'ready',
    'in_progress',
    'review',
    'done',
    'suspended',
    'cancelled',
  ]),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth();
    const { id } = await params;

    const project = await prisma.project.findUnique({
      where: { id, is_deleted: false },
      include: {
        client: { select: { id: true, name: true, status: true } },
        site: { select: { id: true, name: true, url: true } },
        created_by: { select: { id: true, name: true } },
        phases: {
          orderBy: { sort_order: 'asc' },
        },
        tasks: {
          // A triage task is parked for Mike: contractors (tech) never get it in a project's task list.
          where: { is_deleted: false, ...(auth.role === 'tech' ? { status: { not: 'triage' as const } } : {}) },
          include: {
            assignee: { select: { id: true, name: true, email: true, avatar_url: true } },
            function: { select: { id: true, name: true } },
            project_phase: { select: { id: true, name: true, icon: true, sort_order: true } },
            time_entries: {
              where: { is_deleted: false },
              select: { duration: true },
            },
          },
          orderBy: [
            { project_phase: { sort_order: 'asc' } },
            { sort_order: 'asc' },
          ],
        },
        team_assignments: {
          include: {
            user: { select: { id: true, name: true, email: true } },
            function: { select: { id: true, name: true } },
          },
        },
        milestones: {
          orderBy: { sort_order: 'asc' },
        },
        time_entries: {
          where: { is_deleted: false, is_running: false },
          include: {
            user: { select: { id: true, name: true } },
          },
          orderBy: { started_at: 'desc' },
          take: 50, // Limit to recent entries
        },
        _count: { select: { tasks: true, time_entries: true } },
      },
    });

    if (!project) {
      throw new ApiError('Project not found', 404);
    }

    // The signed deal (read-only), for the chat lane and for Dox inside its project binding. Nobody else gets the key.
    const deal = (await mayReadDeal(auth, request.headers, { projectId: id })) ? await readDeals(prisma, { projectId: id }) : undefined;
    // Images (project 976f672f; spec 3.2): the raw icon columns for the swap control and the picture from the one lookup.
    const image = await resolveImage(prisma, { project_id: id });
    const body = { ...formatProjectResponse(project), ...imageFieldsOf(project, PROJECT_IMAGE_FIELDS), image };
    return NextResponse.json(deal ? { ...body, deal } : body);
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
    requireRole(auth, ['pm', 'admin']);
    const { id } = await params;

    const body = await request.json();

    // Dox lane: the dates, ordering-only and a setup status change, on the one project it works on.
    if (isDoxLane(auth)) {
      const row = await prisma.project.findUnique({ where: { id, is_deleted: false }, select: { id: true, status: true, type: true, client: { select: { name: true } } } });
      if (!row) throw new ApiError('Project not found', 404);
      const head = { id: row.id, status: row.status, type: row.type, client_name: row.client?.name ?? null };
      const [open, done, total] = await Promise.all([
        prisma.task.count({ where: { project_id: id, is_deleted: false, status: { notIn: ['done', 'abandoned'] } } }),
        prisma.task.count({ where: { project_id: id, is_deleted: false, status: 'done' } }),
        prisma.task.count({ where: { project_id: id, is_deleted: false } }),
      ]);
      await guardDoxProjectPatch(auth, request.headers, body, { ...head, open_task_count: open, done_task_count: done, total_task_count: total });
    }

    // Check if this is a budget lock operation
    if (body.lock_budget === true) {
      const lockData = lockBudgetSchema.parse(body);

      const existingProject = await prisma.project.findUnique({
        where: { id, is_deleted: false },
        select: { budget_locked: true },
      });

      if (!existingProject) {
        throw new ApiError('Project not found', 404);
      }

      if (existingProject.budget_locked) {
        throw new ApiError('Budget is already locked', 400);
      }

      const project = await prisma.project.update({
        where: { id },
        data: {
          budget_hours: lockData.budget_hours,
          hourly_rate: lockData.hourly_rate,
          budget_amount: lockData.budget_amount,
          budget_locked: true,
          budget_locked_at: new Date(),
          budget_locked_by_id: auth.userId,
        },
        include: {
          client: { select: { id: true, name: true, status: true } },
          site: { select: { id: true, name: true, url: true } },
          created_by: { select: { id: true, name: true } },
          tasks: {
            where: { is_deleted: false },
            select: { estimated_minutes: true, status: true, energy_estimate: true, mystery_factor: true, battery_impact: true },
          },
        },
      });

      return NextResponse.json(formatProjectResponse(project));
    }

    // Check if this is a status-only update
    if (body.status && Object.keys(body).length === 1) {
      const statusData = updateStatusSchema.parse(body);

      const existingProject = await prisma.project.findUnique({
        where: { id, is_deleted: false },
        select: { status: true },
      });

      if (!existingProject) {
        throw new ApiError('Project not found', 404);
      }

      // TODO:QUEUE_WORKFLOW - Re-enable status transition validation when queue workflow is implemented
      // if (!canTransitionProjectStatus(existingProject.status, statusData.status)) {
      //   throw new ApiError(
      //     `Cannot transition from ${existingProject.status} to ${statusData.status}`,
      //     400
      //   );
      // }

      const updateData: any = { status: statusData.status };

      // Set completed_date when transitioning to done
      if (statusData.status === 'done') {
        updateData.completed_date = new Date();
      }
      // Clear completed_date when reopening
      if (existingProject.status === 'done' && statusData.status !== 'done') {
        updateData.completed_date = null;
      }

      const project = await prisma.project.update({
        where: { id },
        data: updateData,
        include: {
          client: { select: { id: true, name: true, status: true } },
          site: { select: { id: true, name: true, url: true } },
          created_by: { select: { id: true, name: true } },
          tasks: {
            where: { is_deleted: false },
            select: { estimated_minutes: true, status: true, energy_estimate: true, mystery_factor: true, battery_impact: true },
          },
        },
      });

      return NextResponse.json(formatProjectResponse(project));
    }

    // Regular update
    const data = updateProjectSchema.parse(body);

    // Validate client exists if changing
    if (data.client_id) {
      const client = await prisma.client.findUnique({
        where: { id: data.client_id, is_deleted: false },
      });
      if (!client) {
        throw new ApiError('Client not found', 404);
      }
    }

    // Validate site exists if changing
    if (data.site_id) {
      const site = await prisma.site.findUnique({
        where: { id: data.site_id, is_deleted: false },
      });
      if (!site) {
        throw new ApiError('Site not found', 404);
      }
    }

    if (data.initiative_id) await assertInitiativeLinkable(data.initiative_id);

    // A date from the plan belongs to an internal project only (type internal, or Indelible's own), whoever sends it, judged on what this PATCH
    // leaves the project as.
    if (data.date_source?.kind === 'plan') {
      const current = await prisma.project.findUnique({ where: { id, is_deleted: false }, select: { type: true, client: { select: { name: true } } } });
      if (!current) throw new ApiError('Project not found', 404);
      const client = data.client_id ? await prisma.client.findUnique({ where: { id: data.client_id }, select: { name: true } }) : current.client;
      if (!planSourceFits(data.date_source, { type: data.type ?? current.type, client_name: client?.name ?? null })) {
        throw new ApiError(PLAN_SOURCE_MESSAGE, 422, 'plan_source_internal_only');
      }
    }

    // Build update data explicitly to avoid Prisma type conflicts with JSON fields
    const updateData: Record<string, any> = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.description !== undefined) {
      updateData.description = data.description ? JSON.stringify(data.description) : null;
    }
    if (data.type !== undefined) updateData.type = data.type;
    if (data.billing_type !== undefined) updateData.billing_type = data.billing_type;
    if (data.client_id !== undefined) updateData.client_id = data.client_id;
    if (data.site_id !== undefined) updateData.site_id = data.site_id;
    if (data.initiative_id !== undefined) updateData.initiative_id = data.initiative_id;
    if (data.start_date !== undefined) updateData.start_date = data.start_date ? new Date(data.start_date) : null;
    if (data.target_date !== undefined) updateData.target_date = data.target_date ? new Date(data.target_date) : null;
    if (data.completed_date !== undefined) updateData.completed_date = data.completed_date ? new Date(data.completed_date) : null;
    if (data.budget_amount !== undefined) updateData.budget_amount = data.budget_amount;
    if (data.budget_hours !== undefined) updateData.budget_hours = data.budget_hours;
    if (data.hourly_rate !== undefined) updateData.hourly_rate = data.hourly_rate;
    if (data.is_retainer !== undefined) updateData.is_retainer = data.is_retainer;
    if (data.workload_completed_mode !== undefined) updateData.workload_completed_mode = data.workload_completed_mode;
    if (data.dependencies_ordering_only !== undefined) updateData.dependencies_ordering_only = data.dependencies_ordering_only;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.plan_folder !== undefined) updateData.plan_folder = data.plan_folder;
    if (data.portal_visibility !== undefined) updateData.portal_visibility = data.portal_visibility;

    const datesAsked = data.start_date !== undefined || data.target_date !== undefined;
    const before = data.date_source && datesAsked ? await prisma.project.findUnique({ where: { id, is_deleted: false }, select: { start_date: true, target_date: true } }) : null;
    const project = await prisma.project.update({
      where: { id },
      data: updateData,
      include: {
        client: { select: { id: true, name: true, status: true } },
        site: { select: { id: true, name: true, url: true } },
        created_by: { select: { id: true, name: true } },
        tasks: {
          where: { is_deleted: false },
          select: { estimated_minutes: true, status: true, energy_estimate: true, mystery_factor: true, battery_impact: true },
        },
      },
    });
    if (data.date_source && before) {
      const toDay = (v: string | null | undefined) => (v === undefined ? undefined : v ? v.slice(0, 10) : null);
      const changes = changedDates(before, { start_date: toDay(data.start_date), target_date: toDay(data.target_date) });
      await recordDateChanges(prisma, id, changes, await actorOf(auth), data.date_source);
    }

    // Flipping a project to ordering-only changes which of its tasks count as satisfied
    // blockers. Re-run the self-healing sweep so dependents that were waiting only on
    // approval unblock immediately instead of staying silently stuck.
    if (data.dependencies_ordering_only === true) {
      await healBlockedTasks();
    }

    return NextResponse.json(formatProjectResponse(project));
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
    await prisma.project.update({
      where: { id },
      data: { is_deleted: true },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error);
  }
}
