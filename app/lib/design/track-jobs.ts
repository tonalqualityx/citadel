/**
 * Designer Portal v2: job claim, lease, report and park (SPEC 6.1a).
 *
 * - A claim takes the oldest queued job whose `not_before` is null or past (a `brief` job is claimable earlier once
 *   every reference of its track has settled; a `home_build` or `rest_build` job waits while its track still has a queued,
 *   not set aside Figma frame coming in), in ONE statement with `FOR UPDATE SKIP LOCKED`, so two concurrent
 *   claims give one winner. It sets claimed, `claimed_by`, `lease_until = now + 10 minutes`, `attempts + 1`.
 * - At claim time every job whose lease expired goes back to queued; a job that already used its second attempt
 *   fails for good instead.
 * - A job that fails with attempts left is queued again with its error kept (the runner injects it as context);
 *   at the second attempt it stays failed: the task gets the tag `needs-mike` and a comment with the error tail,
 *   and `busy_job_id` is cleared if it pointed at the job.
 * - A page build (`home_build`, `rest_build`) whose failure is a red gate has no attempt limit: it is queued again while
 *   each attempt fixes something the last one's gate report named, and parked only when an attempt fixes nothing or
 *   repeats an earlier failure (`buildRoundFixedSomething`; Verification item 3 in ~/.claude/CLAUDE.md, Mike 2026-12-01:
 *   "We've gotta stop stopping when something fails and we know how to fix it."). Each attempt keeps its own budget in
 *   the runner. Every other failure, and every other kind, keeps the two attempts.
 * - Claiming a job with a task sets the task in_progress and assigns the key's user (Bast) when it has no assignee.
 */
import { Prisma } from '@prisma/client';
import type { DesignJob, DesignJobKind } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import {
  ACTIVE_JOB_STATUSES, ADOPT_KINDS, BRIEF_DELAY_MINUTES, BUILD_KINDS, JOB_ATTEMPT_LIMIT, JOB_LEASE_SECONDS, NEEDS_MIKE_TAG,
  addInternalComment, addTaskTag, clearBusy, completeStageTask, errorTail, loadTrack, lockTrack, queueJob, removeTaskTag, trackTx, type TrackScope,
} from './track-core';
import { queueNextBuild, refreshBuildPayloadAtClaim } from './track-stage';

// Columns are `timestamp without time zone` holding UTC, so compare against UTC now (lib/tasks/claims.ts precedent).
const NOW = Prisma.sql`(now() AT TIME ZONE 'UTC')`;

export const MAX_JOB_RESULT_BYTES = 256 * 1024;
export const MAX_JOB_ERROR_BYTES = 8 * 1024;

const size = (v: unknown) => Buffer.byteLength(JSON.stringify(v ?? null), 'utf8');

export function jobView(j: DesignJob) {
  return {
    id: j.id, track_id: j.track_id, kind: j.kind, status: j.status, task_id: j.task_id, payload: j.payload, result: j.result,
    error: j.error, attempts: j.attempts, not_before: j.not_before, claimed_by: j.claimed_by, lease_until: j.lease_until,
    command_id: j.command_id, cost_usd: j.cost_usd === null ? null : Number(j.cost_usd.toString()), log_asset_id: j.log_asset_id,
    started_at: j.started_at, finished_at: j.finished_at, created_at: j.created_at,
  };
}

/**
 * Park a job that failed for good: status failed, the `needs-mike` tag and an error-tail comment on its task, busy
 * cleared when it pointed at this job. The job row itself is already failed (the caller's compare and set).
 */
async function park(scope: TrackScope, job: DesignJob, error: string, actorId: string, why?: string): Promise<void> {
  const { tx } = scope;
  await clearBusy(tx, job.track_id, job.id);
  if (BUILD_KINDS.includes(job.kind)) {
    scope.freed?.add(job.track_id);
    // An "Infer the rest" held for this build is dropped with it: her button opens again and she taps it afresh.
    await tx.designTrack.updateMany({ where: { id: job.track_id, infer_requested_at: { not: null } }, data: { infer_requested_at: null } });
  }
  if (!job.task_id) return;
  await addTaskTag(tx, job.task_id, NEEDS_MIKE_TAG);
  await addInternalComment(tx, job.task_id, actorId, `The ${job.kind.replace(/_/g, ' ')} job failed after ${job.attempts} attempts and needs Mike.${why ? ` ${why}` : ''}\n\n${errorTail(error)}`);
}

/** A page build's failure that is a red gate: the runner reports it as `gate_<name>: ...` (portal_build.py run_gates). */
export function isBuildGateFailure(kind: DesignJobKind, error: string): boolean {
  return BUILD_KINDS.includes(kind) && /^gate_[a-z0-9_]+:/.test(error);
}

/**
 * The lines of a gate report with commit ids, paths and numbers taken out, so two runs of the same failure compare
 * equal. The same normalisation as the runner's own build loop (design-track model_job.py `_report_lines`).
 */
export function reportLines(report: string): string[] {
  const out: string[] = [];
  for (const raw of (report ?? '').split(/\r?\n/)) {
    let line = raw.replace(/\b[0-9a-f]{7,40}\b/g, '<sha>');
    line = line.replace(/\/tmp\/\S+|\/home\/\S+|attempt-\d+/g, '<path>');
    line = line.replace(/\d+(\.\d+)?/g, '#').split(/\s+/).filter(Boolean).join(' ');
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

/** Two gate reports name the same failure (the same lines once normalised). */
function sameFailure(a: string, b: string): boolean {
  const la = new Set(reportLines(a));
  const lb = reportLines(b);
  return la.size === lb.length && lb.every((x) => la.has(x));
}

/**
 * Whether a build attempt fixed something: a line of the previous failure is gone from the new one (a later gate
 * reached counts, since the earlier gate's lines are gone). A failure equal to any earlier one fixed nothing, which stops
 * a loop that swaps one failure for another. Mirrors model_job.py `round_fixed_something`.
 */
export function buildRoundFixedSomething(prev: string, next: string, earlier: readonly string[] = []): boolean {
  if (earlier.some((e) => sameFailure(e, next))) return false;
  const now = new Set(reportLines(next));
  return reportLines(prev).some((x) => !now.has(x));
}

/**
 * Whether a failed job goes back in the queue. A page build failing a red gate after a red gate goes back while the
 * attempt fixed something; anything else goes back only with attempts left. `why` explains a build loop that stopped.
 */
function requeueDecision(job: DesignJob, error: string): { requeue: boolean; why?: string } {
  const history = job.failed_errors ?? [];
  const prev = history.length > 0 ? history[history.length - 1] : null;
  if (prev !== null && isBuildGateFailure(job.kind, error) && isBuildGateFailure(job.kind, prev)) {
    const earlier = history.slice(0, -1);
    if (buildRoundFixedSomething(prev, error, earlier)) return { requeue: true };
    return {
      requeue: false,
      why: earlier.some((e) => sameFailure(e, error))
        ? 'The last attempt repeated an earlier failure.'
        : 'The last attempt fixed nothing the previous attempt\'s checks named.',
    };
  }
  return { requeue: job.attempts < JOB_ATTEMPT_LIMIT };
}

/**
 * Move a job that is claimed or running to its next state after a failure, as a compare and set on its status: back
 * to queued with attempts left (or, for a page build failing a red gate, while each attempt fixes something), failed for
 * good (and parked) otherwise. Every failure is added to `failed_errors`. Returns the outcome, or null when another
 * caller already moved it.
 */
export async function failOrRequeue(
  scope: TrackScope, job: DesignJob, error: string, actorId: string, extra: { cost_usd?: number | null; log_asset_id?: string | null } = {},
): Promise<'requeued' | 'failed' | 'done' | null> {
  const { tx } = scope;
  if (isNothingToBuild(job, error)) return closeNothingToBuild(scope, job, error, extra);
  const decision = requeueDecision(job, error);
  const forGood = !decision.requeue;
  const kept = error.slice(0, MAX_JOB_ERROR_BYTES);
  const data: Prisma.DesignJobUncheckedUpdateManyInput = {
    error: kept,
    failed_errors: { push: kept },
    claimed_by: null,
    lease_until: null,
    ...(extra.cost_usd != null ? { cost_usd: extra.cost_usd } : {}),
    ...(extra.log_asset_id ? { log_asset_id: extra.log_asset_id } : {}),
    ...(forGood ? { status: 'failed', finished_at: new Date() } : { status: 'queued' }),
  };
  const res = await tx.designJob.updateMany({ where: { id: job.id, status: { in: ['claimed', 'running'] }, attempts: job.attempts }, data });
  if (res.count !== 1) return null;
  if (!forGood) return 'requeued';
  await park(scope, job, error, actorId, decision.why);
  await failCaptureReference(tx, job);
  return 'failed';
}

/**
 * The build of the other pages drawn in the files she signed with (an own-design rest_build carrying `signed_with`, queued
 * when an own-design home build is adopted, track-stage.ts `queueAddedDesigns`) answers `no_pages` when those files draw
 * only the home page, which the home build already built. That is not a failure.
 */
function isNothingToBuild(job: DesignJob, error: string): boolean {
  const p = job.payload;
  const o = p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  return job.kind === 'rest_build' && o.start === 'own_design' && o.signed_with === true && /^no_pages\b/.test(error);
}

/**
 * Close a signed-with build that found nothing to build: done with no pages (so nothing joins built_pages or the reviews),
 * busy cleared, and the next build queued as after an adopt (designs added meanwhile, then a held "Infer the rest").
 */
async function closeNothingToBuild(
  scope: TrackScope, job: DesignJob, error: string, extra: { cost_usd?: number | null; log_asset_id?: string | null },
): Promise<'done' | null> {
  const { tx } = scope;
  await lockTrack(tx, job.track_id);
  const res = await tx.designJob.updateMany({
    where: { id: job.id, status: { in: ['claimed', 'running'] }, attempts: job.attempts },
    data: {
      status: 'done', finished_at: new Date(), claimed_by: null, lease_until: null, error: null,
      result: { pages: [], nothing_to_build: error.slice(0, 500) },
      ...(extra.cost_usd != null ? { cost_usd: extra.cost_usd } : {}),
      ...(extra.log_asset_id ? { log_asset_id: extra.log_asset_id } : {}),
    },
  });
  if (res.count !== 1) return null;
  await clearBusy(tx, job.track_id, job.id);
  scope.freed?.add(job.track_id);
  await queueNextBuild(scope, job.track_id);
  return 'done';
}

/**
 * A capture job that failed for good leaves its reference failed, so the card does not wait forever. Only a reference
 * of the job's own track that is still queued is touched (one the runner already settled is left alone). The payload
 * is JSON of unknown shape, so it is read defensively.
 */
async function failCaptureReference(tx: TrackScope['tx'], job: DesignJob): Promise<void> {
  if (job.kind !== 'capture') return;
  const p = job.payload;
  const referenceId = p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>).reference_id : undefined;
  if (typeof referenceId !== 'string') return;
  await tx.designReference.updateMany({ where: { id: referenceId, track_id: job.track_id, capture_status: 'queued' }, data: { capture_status: 'failed' } });
}

/** Return every job whose lease expired to queued (or fail it for good at its second attempt). */
export async function expireLeases(scope: TrackScope, actorId: string): Promise<number> {
  const { tx } = scope;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM design_jobs WHERE status IN ('claimed', 'running') AND lease_until < ${NOW} ORDER BY created_at FOR UPDATE SKIP LOCKED`;
  let n = 0;
  for (const r of rows) {
    const job = await tx.designJob.findUnique({ where: { id: r.id } });
    if (job && (await failOrRequeue(scope, job, 'lease_expired: the runner stopped renewing this job', actorId))) n++;
  }
  return n;
}

/**
 * Claim the oldest claimable job. `runnerId` is recorded on the job. Returns null when nothing is claimable (204).
 * Everything happens in one transaction: a lost race returns null, never a half-claimed job.
 */
export async function claimJob(input: { userId: string; runnerId: string; kinds?: DesignJobKind[] }): Promise<DesignJob | null> {
  return trackTx(async (scope) => {
    const { tx } = scope;
    await expireLeases(scope, input.userId);
    const kindFilter = input.kinds && input.kinds.length > 0 ? Prisma.sql`AND j.kind::text = ANY(${input.kinds as string[]}::text[])` : Prisma.empty;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      UPDATE design_jobs SET
        status = 'claimed',
        claimed_by = ${input.runnerId},
        lease_until = ${NOW} + make_interval(secs => ${JOB_LEASE_SECONDS}::int),
        attempts = attempts + 1,
        started_at = COALESCE(started_at, ${NOW}),
        updated_at = ${NOW}
      WHERE id = (
        SELECT j.id FROM design_jobs j
        WHERE j.status = 'queued' ${kindFilter}
          AND (
            j.not_before IS NULL OR j.not_before <= ${NOW}
            OR (j.kind = 'brief' AND NOT EXISTS (
              SELECT 1 FROM design_references r
              WHERE r.track_id = j.track_id AND (r.capture_status = 'queued' OR (r.capture_status = 'none' AND r.url IS NOT NULL))))
          )
          AND NOT (j.kind IN ('home_build', 'rest_build') AND EXISTS (
            SELECT 1 FROM design_references r
            WHERE r.track_id = j.track_id AND r.source = 'designer_figma' AND r.capture_status = 'queued' AND r.decision <> 'no'))
        ORDER BY j.created_at, j.id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    if (rows.length === 0) return null;
    let job = await tx.designJob.findUniqueOrThrow({ where: { id: rows[0].id } });
    // A build's lists are brought up to now as the runner takes it (track-stage.ts refreshBuildPayloadAtClaim).
    const refreshed = await refreshBuildPayloadAtClaim(tx, job);
    if (refreshed) job = await tx.designJob.update({ where: { id: job.id }, data: { payload: refreshed } });
    if (job.task_id) {
      await tx.task.updateMany({ where: { id: job.task_id, status: 'not_started', is_deleted: false }, data: { status: 'in_progress', started_at: new Date() } });
      await tx.task.updateMany({ where: { id: job.task_id, assignee_id: null, is_deleted: false }, data: { assignee_id: input.userId } });
    }
    return job;
  });
}

export type JobAction =
  | { action: 'renew' }
  | { action: 'done'; result?: Prisma.InputJsonValue; cost_usd?: number; log_asset_id?: string }
  | { action: 'failed'; error?: string; cost_usd?: number; log_asset_id?: string };

/** A log asset must be a track asset of the job's own track. */
async function checkLogAsset(tx: TrackScope['tx'], trackId: string, assetId: string | undefined): Promise<void> {
  if (!assetId) return;
  const a = await tx.designTrackAsset.findFirst({ where: { id: assetId, track_id: trackId }, select: { id: true } });
  if (!a) throw new ApiError('log_asset_id is not an asset of this track', 400, 'bad_log_asset');
}

/**
 * The runner's report (PATCH jobs/:id). 404 for an unknown job; 409 `job_not_active` when the job is not claimed or
 * running (a lease that expired and was handed on, a job already finished); a runner `done` for an adopting kind is
 * 409 `adopt_pending` (the job closes when its adopt command completes). `runner_id`, when sent, must match the claim.
 */
export async function reportJob(jobId: string, input: JobAction & { runner_id?: string }, actorId: string): Promise<DesignJob> {
  const out = await trackTx(async (scope) => {
    const { tx } = scope;
    const job = await tx.designJob.findUnique({ where: { id: jobId } });
    if (!job) throw new ApiError('Job not found', 404, 'not_found');
    if (job.status !== 'claimed' && job.status !== 'running') throw new ApiError(`Job is ${job.status}`, 409, 'job_not_active');
    if (input.runner_id && job.claimed_by && input.runner_id !== job.claimed_by) throw new ApiError('Job is claimed by another runner', 409, 'job_not_active');

    if (input.action === 'renew') {
      const res = await tx.designJob.updateMany({
        where: { id: jobId, status: { in: ['claimed', 'running'] } },
        data: { status: 'running', lease_until: new Date(Date.now() + JOB_LEASE_SECONDS * 1000) },
      });
      if (res.count !== 1) throw new ApiError('Job is no longer active', 409, 'job_not_active');
      return tx.designJob.findUniqueOrThrow({ where: { id: jobId } });
    }

    await checkLogAsset(tx, job.track_id, input.log_asset_id);

    if (input.action === 'failed') {
      const outcome = await failOrRequeue(scope, job, input.error ?? 'failed', actorId, { cost_usd: input.cost_usd, log_asset_id: input.log_asset_id });
      if (!outcome) throw new ApiError('Job is no longer active', 409, 'job_not_active');
      return tx.designJob.findUniqueOrThrow({ where: { id: jobId } });
    }

    // done
    if (ADOPT_KINDS.includes(job.kind)) throw new ApiError('This job closes when its branch is adopted', 409, 'adopt_pending');
    if (input.result !== undefined && size(input.result) > MAX_JOB_RESULT_BYTES) throw new ApiError('Job result is over 256 KB', 413, 'result_too_large');
    const res = await tx.designJob.updateMany({
      where: { id: jobId, status: { in: ['claimed', 'running'] } },
      data: {
        status: 'done', finished_at: new Date(), lease_until: null, error: null,
        ...(input.result !== undefined ? { result: input.result } : {}),
        ...(input.cost_usd != null ? { cost_usd: input.cost_usd } : {}),
        ...(input.log_asset_id ? { log_asset_id: input.log_asset_id } : {}),
      },
    });
    if (res.count !== 1) throw new ApiError('Job is no longer active', 409, 'job_not_active');
    await onJobDone(scope, job, actorId);
    return tx.designJob.findUniqueOrThrow({ where: { id: jobId } });
  });
  return out;
}

/** Follow-ons and task effects of a job the runner reported done (not an adopting kind). */
async function onJobDone(scope: TrackScope, job: DesignJob, actorId: string): Promise<void> {
  const { tx } = scope;
  const track = await loadTrack(tx, job.track_id);
  switch (job.kind) {
    case 'provision':
      await queueJob(tx, track, 'wireframe', { payload: {}, once: true });
      break;
    case 'research':
      await queueJob(tx, track, 'brief', { payload: {}, taskId: null, once: true, notBefore: new Date(Date.now() + BRIEF_DELAY_MINUTES * 60_000) });
      break;
    case 'launch_readiness':
      await queueJob(tx, track, 'client_review_email', { payload: {}, taskId: null, once: true });
      break;
    default:
      break;
  }
  // "Design research and brief" closes when the brief is published and the outline adopted (SPEC 2.5): the stage
  // machine completes it then, not when the research job alone is done.
  if (job.task_id && job.kind !== 'research') await completeStageTask(job.task_id, actorId, scope);
}

/**
 * An admin puts a job that failed for good back in the queue once the cause is fixed. One transaction, serialised on
 * the track: the job must be failed, the track still running, and no other job of the same kind active. Attempts
 * restart at 0; the error text stays (the runner injects it as context). The task loses `needs-mike` and gets a note.
 */
export async function retryFailedJob(jobId: string, actor: { userId: string }): Promise<DesignJob> {
  const found = await trackTx(async (scope) => {
    const { tx } = scope;
    const first = await tx.designJob.findUnique({ where: { id: jobId } });
    if (!first) throw new ApiError('Job not found', 404, 'not_found');
    await lockTrack(tx, first.track_id);
    const job = await tx.designJob.findUnique({ where: { id: jobId } });
    if (!job) throw new ApiError('Job not found', 404, 'not_found');
    if (job.status !== 'failed') throw new ApiError('Only a failed job can be put back in the queue', 409, 'not_failed');
    const track = await loadTrack(tx, job.track_id);
    if (track.stage === 'done' || track.stage === 'cancelled') throw new ApiError('This track is finished', 409, 'track_finished');
    const active = await tx.designJob.findFirst({ where: { track_id: job.track_id, kind: job.kind, id: { not: job.id }, status: { in: [...ACTIVE_JOB_STATUSES] } }, select: { id: true } });
    if (active) throw new ApiError('Another job of this kind is already waiting or running on this track', 409, 'already_active');
    const res = await tx.designJob.updateMany({
      where: { id: job.id, status: 'failed' },
      data: { status: 'queued', attempts: 0, failed_errors: [], claimed_by: null, lease_until: null, finished_at: null, not_before: null },
    });
    if (res.count !== 1) throw new ApiError('Only a failed job can be put back in the queue', 409, 'not_failed');
    if (job.task_id) {
      const user = await tx.user.findUnique({ where: { id: actor.userId }, select: { name: true } });
      await removeTaskTag(tx, job.task_id, NEEDS_MIKE_TAG);
      await addInternalComment(tx, job.task_id, actor.userId, `The ${job.kind.replace(/_/g, ' ')} job was put back in the queue by ${user?.name ?? 'an admin'} after the cause was fixed.`);
    }
    return tx.designJob.findUniqueOrThrow({ where: { id: job.id } });
  });
  return found;
}
