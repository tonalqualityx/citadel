/**
 * The fault sweep: one fix card per system fault (task 536b99b3; spec implementation/plans/content-pipeline-screen.md,
 * sections 5.3, 6.5 and 7.3).
 *
 * Called from POST /api/waits/sweep every 15 minutes. For each piece stalled on a system fault it works out the fault's
 * key, so one stopped worker that stalls four articles on one site is one key and one card. A key with an open
 * `content_faults` row is only touched up. A new key links an existing card (a card already tagged for the fault, or
 * the job-watch card for the same job, or the stalled step card of a monthly chain) or files one, in one transaction
 * with its row. Rows whose key is no longer faulted are cleared, with one comment on a card the sweep filed itself.
 * A person-held stall never files anything. `CONTENT_FAULT_CARDS=off` stops filing and linking; the board still shows
 * the stalls.
 */
import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { BAST_USER_ID, loadBoard } from './board';
import { INDELIBLE_SITE_ID, getPipeline, getStage } from './pipelines';
import { formatDuration } from './stall';
import type { ContentPieceView } from './types';

type Db = PrismaClient;

export const FAULT_TAG = 'content-fault';
/** Task tags are VARCHAR(50). */
const TAG_MAX = 50;
const KEY_MAX = 200;
const shortHash = (s: string, n: number) => createHash('sha256').update(s).digest('hex').slice(0, n);

/**
 * The tag that marks a fault's own card: `content-fault:<key>`, or `content-fault:#<hash of the key>` when the key is
 * too long for a task tag (a Troubador key carries a site uuid). The same key always gives the same tag.
 */
export function faultTag(key: string): string {
  const full = `${FAULT_TAG}:${key}`;
  return full.length <= TAG_MAX ? full : `${FAULT_TAG}:#${shortHash(key, 24)}`;
}
const CLOSED = ['done', 'abandoned'] as const;
const REOPEN_WINDOW_MS = 24 * 60 * 60_000;
const PRIORITY_HIGH = 2;
const PRIORITY_NORMAL = 3;

export const FAULT_WHY =
  'Why it matters: Mike needs one clear picture of what is happening and what needs him, without hunting or being overwhelmed. ' +
  'A stalled piece on the content pipeline screen is either already being fixed or truly needs a person.';

export interface ContentFaultReport {
  open: number;
  filed: { fault_key: string; task_id: string | null }[];
  linked: { fault_key: string; task_id: string }[];
  cleared: { fault_key: string; task_id: string | null }[];
  skipped_off: boolean;
}

/** One fault: the key and the stalled pieces under it. */
export interface FaultGroup {
  key: string;
  pipeline: string;
  stage: string;
  pieces: ContentPieceView[];
  /** a reported failure, else null (a stage that ran past its limit) */
  reported: boolean;
}

export const faultCardsOn = () => (process.env.CONTENT_FAULT_CARDS ?? 'on').toLowerCase() !== 'off';

/**
 * The fault key of a piece stalled on a system fault (spec 7.3): a reported fault groups by its run
 * (`<pipeline>:run:<run_key or piece_key>`), a stage stall by site and stage (`<pipeline>:<site_id or ->:<stage>`).
 * `reportedRun` is the run_key (or piece_key) of a reported piece that carries a fault, else undefined.
 */
export function faultKeyOf(piece: ContentPieceView, reportedRun?: string): string {
  const key = reportedRun ? `${piece.pipeline}:run:${reportedRun}` : `${piece.pipeline}:${piece.site_id ?? '-'}:${piece.stage.key}`;
  // A piece key may run to 200 characters; the key column holds 200.
  return key.length <= KEY_MAX ? key : `${piece.pipeline}:run:#${shortHash(key, 32)}`;
}

/** Group the system-stalled pieces by fault key. `reportedRuns` maps a reported piece's ref to its run, when it carries a fault. */
export function groupFaults(pieces: ContentPieceView[], reportedRuns: Map<string, string>): FaultGroup[] {
  const groups = new Map<string, FaultGroup>();
  for (const p of pieces) {
    if (!p.stalled || p.stalled.kind !== 'system') continue;
    const def = getPipeline(p.pipeline);
    if (!def) continue;
    const run = reportedRuns.get(p.ref);
    const key = faultKeyOf(p, run);
    const g = groups.get(key) ?? { key, pipeline: p.pipeline, stage: p.stage.key, pieces: [], reported: !!run };
    g.pieces.push(p);
    groups.set(key, g);
  }
  return [...groups.values()];
}

function appBase(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://citadel.becomeindelible.com').replace(/\/+$/, '');
}

function dateTime(d: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

/** The fix card's title and description (spec 7.3). */
export function fixCardText(g: FaultGroup, now: Date): { title: string; description: string } {
  const def = getPipeline(g.pipeline)!;
  const stageLabel = getStage(def, g.stage)?.def.label ?? g.stage;
  const title = `Content pipeline fault: ${def.label} stuck at ${stageLabel}`.slice(0, 500);
  const since = new Date(Math.min(...g.pieces.map((p) => new Date(p.stalled!.since).getTime())));
  const reason = g.pieces[0].stalled!.reason;
  const lines = [
    `What: ${g.pieces.length === 1 ? 'one piece is' : `${g.pieces.length} pieces are`} stalled at ${stageLabel} since ${dateTime(since)} (${formatDuration((now.getTime() - since.getTime()) / 60_000)}). Reason: ${reason}`,
    ...g.pieces.map((p) => `- ${p.title} (${p.publication})`),
    `See them: ${appBase()}/content?stalled=1&pipeline=${encodeURIComponent(g.pipeline)}`,
    FAULT_WHY,
    'Done when: every piece under this fault has left the stage or is ended, and the cause is fixed.',
    'Finalized by: nothing; done is done.',
  ];
  return { title, description: lines.join('\n') };
}

/** The step card id a chain piece links (its links.open is /tasks/<id>). */
function chainCardId(p: ContentPieceView): string | null {
  const m = /^\/tasks\/([0-9a-f-]{36})$/i.exec(p.links.open);
  return m ? m[1] : null;
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

export async function sweepContentFaults(
  db: Db,
  now: Date = new Date(),
  opts: { dryRun?: boolean } = {}
): Promise<ContentFaultReport> {
  const dryRun = !!opts.dryRun;
  const report: ContentFaultReport = { open: 0, filed: [], linked: [], cleared: [], skipped_off: false };
  if (!faultCardsOn()) {
    report.skipped_off = true;
    report.open = await db.contentFault.count({ where: { cleared_at: null } });
    return report;
  }

  const pieces = await loadBoard(db, now);

  // Reported pieces that carry a fault group by their run (spec 7.3).
  const reportedStalled = pieces.filter((p) => p.source === 'reported' && p.stalled?.kind === 'system');
  const reportedRuns = new Map<string, string>();
  if (reportedStalled.length) {
    const rows = await db.contentPiece.findMany({
      where: {
        OR: reportedStalled.map((p) => ({ pipeline: p.pipeline, piece_key: p.ref.slice(`reported:${p.pipeline}:`.length) })),
        fault_reason: { not: null },
      },
      select: { pipeline: true, piece_key: true, run_key: true },
    });
    for (const r of rows) reportedRuns.set(`reported:${r.pipeline}:${r.piece_key}`, r.run_key ?? r.piece_key);
  }

  const groups = groupFaults(pieces, reportedRuns);
  const openRows = await db.contentFault.findMany({ where: { cleared_at: null } });
  const openByKey = new Map(openRows.map((r) => [r.fault_key, r]));

  // Indelible's own content files at normal priority; a client's at high.
  const indelible = await db.site.findUnique({ where: { id: INDELIBLE_SITE_ID }, select: { client_id: true } });
  const isClients = (p: ContentPieceView) =>
    !!p.client && p.client.id !== indelible?.client_id && !/^indelible\b/i.test(p.client.name);

  for (const g of groups) {
    const refs = g.pieces.map((p) => p.ref).sort();
    const reason = g.pieces[0].stalled!.reason;
    const open = openByKey.get(g.key);
    if (open) {
      openByKey.delete(g.key);
      if (!dryRun) {
        await db.contentFault.update({ where: { id: open.id }, data: { last_seen_at: now, piece_refs: refs } });
      }
      continue;
    }

    const def = getPipeline(g.pipeline)!;

    // A key cleared under 24 hours ago whose card is still open: reopen that row instead of filing again.
    const recent = await db.contentFault.findFirst({
      where: { fault_key: g.key, cleared_at: { gte: new Date(now.getTime() - REOPEN_WINDOW_MS) }, task_id: { not: null } },
      orderBy: { cleared_at: 'desc' },
    });
    if (recent?.task_id) {
      const card = await db.task.findFirst({
        where: { id: recent.task_id, is_deleted: false, status: { notIn: [...CLOSED] } },
        select: { id: true },
      });
      if (card) {
        if (!dryRun) {
          try {
            await db.contentFault.update({
              where: { id: recent.id },
              data: { cleared_at: null, open_key: g.key, last_seen_at: now, piece_refs: refs, reason },
            });
          } catch (e) {
            if (!isUniqueViolation(e)) throw e;
            continue; // another sweep opened it first
          }
        }
        report.linked.push({ fault_key: g.key, task_id: card.id });
        continue;
      }
    }

    // An existing card: the stalled step card of a monthly chain, a card already tagged for this fault, or the job-watch
    // card for the same job.
    let linkId: string | null = null;
    if (def.source === 'task_chain') {
      linkId = chainCardId(g.pieces[0]);
      if (!linkId) continue;
    } else {
      const tagged = await db.task.findFirst({
        where: { tags: { has: faultTag(g.key) }, is_deleted: false, status: { notIn: [...CLOSED] } },
        orderBy: { created_at: 'desc' },
        select: { id: true },
      });
      linkId = tagged?.id ?? null;
      const watchId = getStage(def, g.stage)?.def.job_watch_id ?? def.job_watch_id;
      if (!linkId && watchId) {
        const watch = await db.task.findFirst({
          where: { tags: { has: `job-watch:${watchId}` }, is_deleted: false, status: { notIn: [...CLOSED] } },
          orderBy: { created_at: 'desc' },
          select: { id: true },
        });
        linkId = watch?.id ?? null;
      }
    }

    const rowData = {
      fault_key: g.key,
      open_key: g.key,
      pipeline: g.pipeline,
      stage: g.stage,
      reason,
      piece_refs: refs,
      first_seen_at: now,
      last_seen_at: now,
    };

    if (linkId) {
      if (!dryRun) {
        try {
          await db.contentFault.create({ data: { ...rowData, task_id: linkId, task_linked: true } });
        } catch (e) {
          if (!isUniqueViolation(e)) throw e;
          continue;
        }
      }
      report.linked.push({ fault_key: g.key, task_id: linkId });
      continue;
    }

    if (!def.fault_repo) continue; // a pipeline that never files (spec 4)
    if (dryRun) {
      report.filed.push({ fault_key: g.key, task_id: null });
      continue;
    }
    const text = fixCardText(g, now);
    const client = g.pieces.find((p) => p.client)?.client ?? null;
    try {
      const taskId = await db.$transaction(async (tx) => {
        const task = await tx.task.create({
          data: {
            title: text.title,
            description: text.description,
            status: 'not_started',
            priority: g.pieces.some(isClients) ? PRIORITY_HIGH : PRIORITY_NORMAL,
            assignee_id: BAST_USER_ID,
            created_by_id: BAST_USER_ID,
            client_id: client?.id ?? null,
            source: 'internal',
            tags: [FAULT_TAG, faultTag(g.key), `repo:${def.fault_repo}`],
          },
          select: { id: true },
        });
        await tx.contentFault.create({ data: { ...rowData, task_id: task.id, task_linked: false } });
        return task.id;
      });
      report.filed.push({ fault_key: g.key, task_id: taskId });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // another sweep filed it first; its card and row stand
    }
  }

  // Open rows whose key is no longer faulted are cleared; a card the sweep filed itself gets one comment.
  for (const row of openByKey.values()) {
    report.cleared.push({ fault_key: row.fault_key, task_id: row.task_id });
    if (dryRun) continue;
    await db.contentFault.update({ where: { id: row.id }, data: { cleared_at: now, open_key: null } });
    if (row.task_id && !row.task_linked) {
      await db.comment.create({
        data: {
          task_id: row.task_id,
          user_id: BAST_USER_ID,
          content: `Cleared ${dateTime(now)}: no piece is stalled under this fault now.`,
          is_internal: true,
        },
      });
    }
  }

  report.open = dryRun
    ? openRows.length - report.cleared.length + report.filed.length + report.linked.length
    : await db.contentFault.count({ where: { cleared_at: null } });
  return report;
}
