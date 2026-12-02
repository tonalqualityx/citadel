/**
 * The content pipeline intake (task c68ba92d; spec implementation/plans/content-pipeline-screen.md, section 6.1).
 *
 * A machine pipeline (KNT, Indelible daily) reports where each piece is. One report upserts the piece on
 * (pipeline, piece), moves its stage, records a fault or an end, and writes the event history, all in one transaction.
 * A report older than the piece's current stage start changes nothing, so replays and late spooled sends are harmless.
 * A report is data, not a message: no activity log, no notification, no Slack.
 */
import { z } from 'zod';
import type { Prisma, PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { getPipeline, getStage } from './pipelines';
import { reportedView } from './board';
import type { ContentPieceView } from './types';

const PIECE_RE = /^[a-z0-9][a-z0-9._:-]{0,199}$/;
const FUTURE_SLACK_MS = 5 * 60_000;
const DETAIL_MAX_BYTES = 4096;
export const END_REASONS = ['no_news', 'replaced', 'not_published', 'dropped'] as const;

export const reportSchema = z
  .object({
    pipeline: z.string().min(1).max(40),
    piece: z.string().regex(PIECE_RE, 'piece must match ^[a-z0-9][a-z0-9._:-]{0,199}$'),
    title: z.string().trim().min(1).max(500).optional(),
    stage: z.string().min(1).max(40).optional(),
    at: z.string().datetime({ offset: true }).optional(),
    run: z.string().min(1).max(100).optional(),
    fault: z.string().min(1).max(500).optional(),
    end: z.enum(END_REASONS).optional(),
    replaces: z.string().regex(PIECE_RE, 'replaces must match ^[a-z0-9][a-z0-9._:-]{0,199}$').optional(),
    published_url: z
      .string()
      .max(500)
      .regex(/^https?:\/\/\S+$/, 'published_url must be an http or https URL')
      .optional(),
    detail: z
      .record(z.string(), z.unknown())
      .refine((d) => Buffer.byteLength(JSON.stringify(d), 'utf8') <= DETAIL_MAX_BYTES, {
        message: 'detail must be 4 KB of JSON at most',
      })
      .optional(),
  })
  .strict();

export type ReportBody = z.infer<typeof reportSchema>;

/** Parse a report body; unknown keys are refused with 400 unknown_fields, never stripped. */
export function parseReport(body: unknown): ReportBody {
  const result = reportSchema.safeParse(body);
  if (result.success) return result.data;
  const unknownKeys = result.error.issues.flatMap((issue) => (issue.code === 'unrecognized_keys' ? issue.keys : []));
  if (unknownKeys.length > 0) {
    throw new ApiError(`Unknown field${unknownKeys.length > 1 ? 's' : ''}: ${unknownKeys.join(', ')}`, 400, 'unknown_fields', undefined, {
      unknown_fields: unknownKeys,
    });
  }
  throw result.error;
}

export interface ReportResult {
  piece: ContentPieceView | null;
  changed: boolean;
}

export async function applyReport(db: PrismaClient, body: ReportBody, now: Date = new Date()): Promise<ReportResult> {
  const pipeline = getPipeline(body.pipeline);
  if (!pipeline || pipeline.source !== 'reported') {
    throw new ApiError(`Unknown pipeline: ${body.pipeline}`, 400, 'unknown_pipeline');
  }
  const stageDef = body.stage !== undefined ? getStage(pipeline, body.stage) : undefined;
  if (body.stage !== undefined && !stageDef) {
    throw new ApiError(`Unknown stage for ${pipeline.key}: ${body.stage}`, 400, 'unknown_stage');
  }
  if (body.stage === undefined && body.fault === undefined && body.end === undefined) {
    throw new ApiError('Send a stage, a fault or an end', 400, 'unknown_stage');
  }
  const at = body.at ? new Date(body.at) : now;
  if (at.getTime() - now.getTime() > FUTURE_SLACK_MS) {
    throw new ApiError('at is more than 5 minutes in the future', 400, 'bad_time');
  }

  const result = await db.$transaction(async (tx) => {
    const key = { pipeline_piece_key: { pipeline: pipeline.key, piece_key: body.piece } };
    const existing = await tx.contentPiece.findUnique({ where: key });
    let changed = false;
    let row;

    if (!existing) {
      if (!body.title) throw new ApiError('title is required for a new piece', 400, 'title_required');
      const stage = stageDef ?? { def: pipeline.stages[0], index: 0 };
      row = await tx.contentPiece.create({
        data: {
          pipeline: pipeline.key,
          piece_key: body.piece,
          run_key: body.run ?? null,
          title: body.title,
          stage: stage.def.key,
          stage_started_at: at,
          last_report_at: at,
          fault_reason: body.fault ?? null,
          fault_at: body.fault ? at : null,
          ended_at: body.end ? at : null,
          end_reason: body.end ?? null,
          published_url: body.published_url ?? null,
          published_at: stage.def.terminal ? at : null,
          detail: (body.detail as Prisma.InputJsonValue | undefined) ?? undefined,
          events: {
            create: [{ stage: stage.def.key, at, fault_reason: body.fault ?? null, end_reason: body.end ?? null }],
          },
        },
      });
      changed = true;
    } else if (at.getTime() < existing.stage_started_at.getTime()) {
      // A replay or a late spooled send: older than the current stage, so it changes nothing.
      row = existing;
    } else {
      const data: Prisma.ContentPieceUpdateInput = { last_report_at: at };
      const event: { stage: string | null; fault_reason: string | null; end_reason: string | null } = {
        stage: null,
        fault_reason: null,
        end_reason: null,
      };
      if (stageDef && stageDef.def.key !== existing.stage) {
        data.stage = stageDef.def.key;
        data.stage_started_at = at;
        data.fault_reason = null;
        data.fault_at = null;
        if (stageDef.def.terminal) data.published_at = at;
        event.stage = stageDef.def.key;
      }
      if (body.fault !== undefined) {
        data.fault_reason = body.fault;
        data.fault_at = at;
        event.fault_reason = body.fault;
      }
      if (body.end !== undefined && !existing.ended_at) {
        data.ended_at = at;
        data.end_reason = body.end;
        event.end_reason = body.end;
      }
      if (body.title !== undefined && body.title !== existing.title) data.title = body.title;
      if (body.run !== undefined && body.run !== existing.run_key) data.run_key = body.run;
      if (body.published_url !== undefined && body.published_url !== existing.published_url) data.published_url = body.published_url;
      if (body.detail !== undefined) data.detail = body.detail as Prisma.InputJsonValue;

      const moved = event.stage !== null || event.fault_reason !== null || event.end_reason !== null;
      changed = moved || data.title !== undefined || data.run_key !== undefined || data.published_url !== undefined || data.detail !== undefined;
      if (moved) data.events = { create: [{ ...event, at }] };
      row = await tx.contentPiece.update({ where: { id: existing.id }, data });
    }

    if (body.replaces && body.replaces !== body.piece) {
      const old = await tx.contentPiece.findUnique({ where: { pipeline_piece_key: { pipeline: pipeline.key, piece_key: body.replaces } } });
      if (old && !old.ended_at) {
        await tx.contentPiece.update({
          where: { id: old.id },
          data: { ended_at: at, end_reason: 'replaced', last_report_at: at, events: { create: [{ at, end_reason: 'replaced' }] } },
        });
        changed = true;
      }
    }

    return { row, changed };
  });

  const site = pipeline.site_id
    ? await db.site.findUnique({ where: { id: pipeline.site_id }, select: { id: true, name: true, url: true, client: { select: { id: true, name: true } } } })
    : null;
  const ctx = { site: site ? { id: site.id, name: site.name, url: site.url } : null, client: site?.client ?? null };
  return { piece: reportedView(result.row, ctx, now), changed: result.changed };
}
