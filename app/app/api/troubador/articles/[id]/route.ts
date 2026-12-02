import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { articleStatusData } from '@/lib/troubador/stage-clock';
import { requireAuth, requireRole } from '@/lib/auth/middleware';
import { handleApiError, ApiError } from '@/lib/api/errors';
import { formatArticleResponse } from '@/lib/api/troubador-formatters';
import { isTroubadorBot, utcDayKey } from '@/lib/troubador/helpers';
import { logStatusChange } from '@/lib/services/activity';
import { notifyArticleNeedsReview } from '@/lib/services/troubador-notifications';
import { recomputeProductionStage } from '@/lib/troubador/run-stage';

const articleDetailInclude = {
  client: { select: { id: true, name: true } },
  site: { select: { id: true, name: true, url: true, site_type: true } },
  approved_by: { select: { id: true, name: true, email: true } },
  comments: {
    where: { is_deleted: false },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { created_at: 'desc' as const },
  },
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth();
    const { id } = await params;

    const article = await prisma.article.findFirst({
      where: { id, is_deleted: false },
      include: articleDetailInclude,
    });
    if (!article) throw new ApiError('Article not found', 404);

    return NextResponse.json(formatArticleResponse(article));
  } catch (error) {
    return handleApiError(error);
  }
}

const articleStatusEnum = z.enum([
  'pending_research',
  'researched',
  'drafting',
  'in_review',
  'needs_revision',
  'approved',
  'scheduled',
  'published',
  'postponed',
  'dropped',
]);

const checkStateEnum = z.enum(['pending', 'passed', 'check_failed', 'compliance_hold']);

// `status` values a caller may write directly on this route. Everything else in
// the enum is gated behind `action` (which carries the role check, the lock, and
// the run-stage recompute) — sending one of those as a raw `status` used to
// return 200 having changed nothing, which is how a dated article could get
// stranded with no way back (the publish deadlock).
const DIRECTLY_SETTABLE_STATUSES = [
  'researched',
  'drafting',
  'in_review',
  'scheduled',
  'published',
];

const STATUS_ROUTE_HINT: Record<string, string> = {
  approved: "use action: 'approve' — approval is pm/admin-gated and locks the copy",
  dropped: "use action: 'drop'",
  postponed: "use action: 'postpone'",
  needs_revision: "set by client/editor feedback, or action: 'reactivate' on a postponed article",
  pending_research: 'is the initial status and is not a valid manual transition',
};

// YYYY-MM-DD, optionally followed by an ISO time, naming a day that exists:
// `new Date('2026-02-30')` rolls over to March 2 instead of failing, so the
// calendar part is checked on its own.
function isIsoCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value);
  if (!match) return false;
  const day = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return false;
  return !Number.isNaN(new Date(value).getTime());
}

const patchArticleSchema = z.object({
  research_summary: z.string().optional(),
  body: z.string().optional(),
  social_copy: z.string().optional(),
  check_state: checkStateEnum.optional(),
  check_report: z.any().optional(),
  status: articleStatusEnum.optional(),
  title: z.string().optional(),
  scheduled_date: z.string().nullable().optional(),
  // The worker's proposed publish date, set on the in_review handoff. Advisory only:
  // scheduling still goes through scheduled_date / action 'schedule'.
  suggested_date: z
    .string()
    .refine(isIsoCalendarDate, {
      message: 'suggested_date must be a real ISO-8601 date (YYYY-MM-DD, optionally with a time)',
    })
    .nullable()
    .optional(),
  published_url: z.string().optional(),
  action: z.enum(['approve', 'drop', 'postpone', 'reactivate', 'schedule', 'publish']).optional(),
}).strict();

// Unknown keys are refused, never stripped: a stripped key returns 200 having
// changed nothing, which is how suggested_date went missing for months.
function parsePatchBody(body: unknown) {
  const result = patchArticleSchema.safeParse(body);
  if (result.success) return result.data;
  const unknownKeys = result.error.issues.flatMap((issue) =>
    issue.code === 'unrecognized_keys' ? issue.keys : []
  );
  if (unknownKeys.length > 0) {
    throw new ApiError(
      `Unknown field${unknownKeys.length > 1 ? 's' : ''}: ${unknownKeys.join(', ')}. This route does not accept ${
        unknownKeys.length > 1 ? 'them' : 'it'
      }.`,
      400,
      'unknown_fields',
      undefined,
      { unknown_fields: unknownKeys }
    );
  }
  throw result.error;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth();
    const { id } = await params;

    const article = await prisma.article.findFirst({
      where: { id, is_deleted: false },
      include: { run: true },
    });
    if (!article) throw new ApiError('Article not found', 404);

    const bot = isTroubadorBot(auth);
    const data = parsePatchBody(await request.json());

    // Worker cannot EDIT locked (approved) copy — but it may publish/schedule it.
    if (bot && article.locked) {
      const touchesContent =
        data.research_summary !== undefined ||
        data.body !== undefined ||
        data.social_copy !== undefined ||
        data.title !== undefined ||
        data.suggested_date !== undefined ||
        data.check_state !== undefined ||
        data.check_report !== undefined;
      const nonPublishAction =
        data.action !== undefined && !['publish', 'schedule'].includes(data.action);
      const badStatus =
        data.status !== undefined && !['scheduled', 'published'].includes(data.status);
      if (touchesContent || nonPublishAction || badStatus) {
        throw new ApiError(
          'Article is approved and locked — worker may only publish/schedule it',
          409
        );
      }
    }

    const update: Record<string, unknown> = {};
    let statusChange: { from: string; to: string } | null = null;
    let advanceRun = false;
    let notifyReview = false;

    const setStatus = (to: string) => {
      Object.assign(update, articleStatusData(article.status, to));
      statusChange = { from: article.status, to };
    };

    // Action-driven transitions
    if (data.action === 'approve') {
      if (bot) throw new ApiError('Worker cannot approve articles', 403);
      requireRole(auth, ['pm', 'admin']);
      setStatus('approved');
      update.approved_at = new Date();
      update.approved_by_id = auth.userId;
      update.locked = true;
      advanceRun = true;
    } else if (data.action === 'drop') {
      setStatus('dropped');
      advanceRun = true;
    } else if (data.action === 'postpone') {
      setStatus('postponed');
      advanceRun = true;
    } else if (data.action === 'reactivate') {
      if (article.status === 'postponed') {
        setStatus('needs_revision');
      }
    }

    // Publishing — worker (or human) marks the approved copy live.
    if (data.action === 'publish' || data.status === 'published') {
      setStatus('published');
      advanceRun = true;
    }
    if (data.published_url !== undefined) {
      update.published_url = data.published_url;
    }

    // Scheduling (action 'schedule' or scheduled_date provided)
    const wantsSchedule = data.action === 'schedule' || data.scheduled_date !== undefined;
    if (wantsSchedule && data.scheduled_date) {
      const newDate = new Date(data.scheduled_date);
      const others = await prisma.article.findMany({
        where: {
          site_id: article.site_id,
          is_deleted: false,
          id: { not: article.id },
          scheduled_date: { not: null },
          status: { not: 'dropped' },
        },
        select: { scheduled_date: true },
      });
      const key = utcDayKey(newDate);
      if (others.some((o) => o.scheduled_date && utcDayKey(o.scheduled_date) === key)) {
        throw new ApiError('Another article is already scheduled for that day on this site', 409);
      }
      update.scheduled_date = newDate;
      if (article.status === 'approved') {
        setStatus('scheduled');
      }
      // Scheduling can complete a run's writing phase just like approve does.
      advanceRun = true;
    } else if (data.scheduled_date === null) {
      update.scheduled_date = null;
      // Un-scheduling must walk the status back too. `scheduled` is only ever
      // reached from `approved` (just above), and the publish work-queue only
      // surfaces a `scheduled` article once its date has ARRIVED — so a
      // `scheduled` article with a null date is invisible to the worker
      // forever. Restoring `approved` puts it back on the publish-now path.
      if (article.status === 'scheduled') {
        setStatus('approved');
        advanceRun = true;
      }
    }

    // Worker draft-field status transitions
    if (
      data.status !== undefined &&
      ['researched', 'drafting', 'in_review'].includes(data.status)
    ) {
      setStatus(data.status);
      if (data.status === 'in_review' && article.run?.assignee_id) {
        notifyReview = true;
      }
    } else if (data.status === 'scheduled') {
      // Honour an explicit `scheduled` only when the article will actually have a
      // date to wait for — otherwise it lands in the invisible state described
      // above. (The locked-worker guard already permits this status; until now
      // the handler ignored it.)
      const willHaveDate =
        update.scheduled_date instanceof Date ||
        (data.scheduled_date === undefined && article.scheduled_date != null);
      if (!willHaveDate) {
        throw new ApiError(
          "status 'scheduled' requires a scheduled_date — send scheduled_date alongside it",
          400
        );
      }
      setStatus('scheduled');
    } else if (
      data.status !== undefined &&
      update.status !== data.status &&
      !DIRECTLY_SETTABLE_STATUSES.includes(data.status)
    ) {
      // Never accept a status we are not going to write: a silent 200 leaves the
      // caller believing the transition stuck.
      throw new ApiError(
        `status '${data.status}' cannot be set directly — ${
          STATUS_ROUTE_HINT[data.status] ?? 'it is not a valid manual transition'
        }`,
        400
      );
    }

    // Content fields
    if (data.research_summary !== undefined) update.research_summary = data.research_summary;
    if (data.check_state !== undefined) update.check_state = data.check_state;
    if (data.check_report !== undefined) update.check_report = data.check_report;
    // body/social_copy/title editable by humans even if locked; bot blocked above on locked.
    if (data.body !== undefined) update.body = data.body;
    if (data.social_copy !== undefined) update.social_copy = data.social_copy;
    if (data.title !== undefined) update.title = data.title;
    if (data.suggested_date !== undefined) {
      update.suggested_date = data.suggested_date === null ? null : new Date(data.suggested_date);
    }

    await prisma.article.update({ where: { id }, data: update });

    // A rewrite that returns the article to review resolves its outstanding feedback.
    if (article.status === 'needs_revision' && update.status === 'in_review') {
      await prisma.articleComment.updateMany({
        where: { article_id: id, is_feedback: true, resolved: false },
        data: { resolved: true },
      });
    }

    if (statusChange) {
      const sc = statusChange as { from: string; to: string };
      logStatusChange(auth.userId, 'article', id, article.title, sc.from, sc.to);
    }
    if (advanceRun) {
      await recomputeProductionStage(article.run_id);
    }
    if (notifyReview) {
      notifyArticleNeedsReview(article.id).catch(() => {});
    }

    const updated = await prisma.article.findUnique({
      where: { id },
      include: articleDetailInclude,
    });

    return NextResponse.json(formatArticleResponse(updated));
  } catch (error) {
    return handleApiError(error);
  }
}
