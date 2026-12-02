/**
 * The content pipeline board (task c68ba92d; spec implementation/plans/content-pipeline-screen.md, sections 2, 3, 6.2, 7).
 *
 * `loadBoard(db, now)` builds every piece in production, whatever its source, into one `ContentPieceView`:
 *   - Troubador articles and early runs, read live from Citadel's own rows (3.1);
 *   - the monthly rules post, read from its chain of Citadel cards (3.2);
 *   - pieces machine pipelines report through the intake into `content_pieces` (3.3).
 * The row-to-view builders are pure so the derivation tables are tested row by row without a database.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { isLeaseActive } from '@/lib/troubador/helpers';
import {
  PIPELINES,
  PUBLISHED_VISIBLE_DAYS,
  TROUBADOR_INTERVIEW_WAIT_DAYS,
  getPipeline,
  getStage,
  hasReviewStage,
  type PipelineDef,
  type StageDef,
} from './pipelines';
import { computeStall } from './stall';
import type { ContentPieceView, HolderKind } from './types';

type Db = PrismaClient | Prisma.TransactionClient;

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
export const MIKE_USER_ID = '3ecfb7be-20bb-43cb-9b4d-31c44337dc81';
export const BAST_USER_ID = 'ca5335e7-a374-4eff-92dc-fd67ceef2297';

/** An open fault row's fix card, joined to every piece stalled under it (spec 5.3, 7.3). */
export interface OpenFaultLink {
  id: string;
  task_id: string | null;
  task_url: string | null;
  task_title: string | null;
  task_status: string | null;
}
/** Open fault links by piece ref. */
export type FaultIndex = Map<string, OpenFaultLink>;

/** The fix card a piece shows: only while the piece is stalled on a system fault. */
function faultOf(ref: string, stalled: ContentPieceView['stalled'], faults?: FaultIndex): ContentPieceView['fault'] {
  if (!stalled || stalled.kind !== 'system') return null;
  return faults?.get(ref) ?? null;
}

interface Named {
  id: string;
  name: string;
}
interface SiteRow {
  id: string;
  name: string;
  url: string | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Troubador (3.1)
// ---------------------------------------------------------------------------------------------------------------------

export interface TroubadorRunRow {
  id: string;
  title: string;
  stage: string;
  stage_changed_at: Date;
  claimed_at: Date | null;
  updated_at: Date;
  site: SiteRow;
  client: Named;
  assignee: Named | null;
  interview: { created_at: Date; updated_at: Date } | null;
}

export interface TroubadorArticleRow {
  id: string;
  title: string;
  status: string;
  check_state: string;
  status_changed_at: Date;
  scheduled_date: Date | null;
  published_url: string | null;
  claimed_at: Date | null;
  updated_at: Date;
  run: TroubadorRunRow;
}

const TROUBADOR = getPipeline('troubador') as PipelineDef;

/** The board stage of a Troubador article, read with its run's stage (the 3.1 table). */
export function troubadorArticleStage(status: string, runStage: string, hasScheduledDate: boolean): string {
  switch (status) {
    case 'researched':
      if (runStage === 'ready_for_interview') return 'ready_for_interview';
      if (runStage === 'in_production') return 'drafting';
      return 'researched';
    case 'scheduled':
      return hasScheduledDate ? 'scheduled' : 'approved';
    default:
      return status;
  }
}

/** Stages derived from the run's stage start when the later of the two clocks moved. */
const RUN_DERIVED = new Set(['researched', 'ready_for_interview', 'drafting']);

function laterOf(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}

function editorName(run: TroubadorRunRow): string {
  return run.assignee?.name ?? 'No editor assigned';
}

interface Holding {
  holder: ContentPieceView['holder'];
  holder_kind: HolderKind;
  limit_minutes: number | null;
  override_reason: string | null;
}

function troubadorHolding(def: StageDef, run: TroubadorRunRow, complianceHold: boolean): Holding {
  const person = { kind: 'person' as const, name: editorName(run), user_id: run.assignee?.id ?? null };
  if (complianceHold && !def.terminal) {
    return {
      holder: { ...person, approver: null },
      holder_kind: 'person',
      limit_minutes: def.holder === 'clock' ? 7 * 24 * 60 : def.limit_minutes,
      override_reason: 'Held by the compliance check',
    };
  }
  if (def.holder === 'person') {
    const approver = def.review ? `Editor ${run.assignee?.name ?? '(none assigned)'}, or the client on the portal` : null;
    return { holder: { ...person, approver }, holder_kind: 'person', limit_minutes: def.limit_minutes, override_reason: null };
  }
  return {
    holder: { kind: def.holder, name: def.holder_name ?? 'System', user_id: null, approver: null },
    holder_kind: def.holder,
    limit_minutes: def.limit_minutes,
    override_reason: null,
  };
}

function stageOf(pipeline: PipelineDef, key: string): { def: StageDef; index: number } {
  const s = getStage(pipeline, key);
  if (!s) throw new Error(`content-pipeline: stage ${key} is not in the ${pipeline.key} registry`);
  return s;
}

function stageView(s: { def: StageDef; index: number }): ContentPieceView['stage'] {
  return { key: s.def.key, label: s.def.label, phase: s.def.phase, index: s.index };
}

export function troubadorArticleView(a: TroubadorArticleRow, now: Date, faults?: FaultIndex): ContentPieceView {
  const ref = `troubador:article:${a.id}`;
  const key = troubadorArticleStage(a.status, a.run.stage, a.scheduled_date != null);
  const s = stageOf(TROUBADOR, key);
  const started = RUN_DERIVED.has(key) && a.status === 'researched' ? laterOf(a.status_changed_at, a.run.stage_changed_at) : a.status_changed_at;

  let due: Date | null = null;
  if (key === 'ready_for_interview') {
    const anchor = a.run.interview?.updated_at ?? a.run.interview?.created_at ?? a.run.stage_changed_at;
    due = new Date(anchor.getTime() + TROUBADOR_INTERVIEW_WAIT_DAYS * DAY_MS);
  } else if (key === 'scheduled') {
    due = a.scheduled_date;
  }

  const h = troubadorHolding(s.def, a.run, a.check_state === 'compliance_hold');
  const stalled = computeStall(
    {
      holder_kind: h.holder_kind,
      holder_name: h.holder.name,
      stage_started_at: started,
      due_at: due,
      limit_minutes: h.limit_minutes,
      terminal: s.def.terminal,
      lease_active: isLeaseActive(a.claimed_at, now),
      check_failed: a.check_state === 'check_failed',
      override_reason: h.override_reason,
      open_fault_title: faults?.get(ref)?.task_title ?? null,
    },
    now
  );

  return {
    ref,
    pipeline: TROUBADOR.key,
    pipeline_label: TROUBADOR.label,
    source: 'troubador',
    client: { id: a.run.client.id, name: a.run.client.name },
    publication: a.run.site.name,
    site_id: a.run.site.id,
    content_type: TROUBADOR.content_type,
    title: a.title,
    stage: stageView(s),
    holder: h.holder,
    stage_started_at: started.toISOString(),
    due_at: due ? due.toISOString() : null,
    limit_minutes: s.def.terminal ? null : h.limit_minutes,
    stalled,
    fault: faultOf(ref, stalled, faults),
    links: { open: `/troubador/runs/${a.run.id}`, live: a.published_url },
    updated_at: a.updated_at.toISOString(),
  };
}

export function troubadorRunView(r: TroubadorRunRow, now: Date, faults?: FaultIndex): ContentPieceView {
  const ref = `troubador:run:${r.id}`;
  const s = stageOf(TROUBADOR, r.stage);
  const h = troubadorHolding(s.def, r, false);
  const stalled = computeStall(
    {
      holder_kind: h.holder_kind,
      holder_name: h.holder.name,
      stage_started_at: r.stage_changed_at,
      due_at: null,
      limit_minutes: h.limit_minutes,
      lease_active: isLeaseActive(r.claimed_at, now),
      open_fault_title: faults?.get(ref)?.task_title ?? null,
    },
    now
  );
  return {
    ref,
    pipeline: TROUBADOR.key,
    pipeline_label: TROUBADOR.label,
    source: 'troubador',
    client: { id: r.client.id, name: r.client.name },
    publication: r.site.name,
    site_id: r.site.id,
    content_type: TROUBADOR.content_type,
    title: r.title,
    stage: stageView(s),
    holder: h.holder,
    stage_started_at: r.stage_changed_at.toISOString(),
    due_at: null,
    limit_minutes: h.limit_minutes,
    stalled,
    fault: faultOf(ref, stalled, faults),
    links: { open: `/troubador/runs/${r.id}`, live: null },
    updated_at: r.updated_at.toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Task chain: the monthly rules post (3.2)
// ---------------------------------------------------------------------------------------------------------------------

export interface ChainTaskRow {
  id: string;
  title: string;
  status: string;
  tags: string[];
  created_at: Date;
  completed_at: Date | null;
  due_date: Date | null;
  updated_at: Date;
  assignee: Named | null;
  live_url: string | null;
}

export interface PipelineContext {
  site: SiteRow | null;
  client: Named | null;
}

const MONTHLY = getPipeline('indelible-monthly') as PipelineDef;
const CHAIN_TAG = 'monthly-rules';
const CHAIN_PREFIX = 'monthly-rules:';
const STEP_PREFIX = 'content-step:';
const CLOSED = new Set(['done', 'abandoned']);
const PERSON_TAGS = ['needs-mike', 'awaiting-clarification'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function chainTitle(ym: string): string {
  const [y, m] = ym.split('-');
  const name = MONTHS[Number(m) - 1];
  return name ? `SEO and AI search rules, ${name} ${y}` : `SEO and AI search rules, ${ym}`;
}

/** Group monthly-rules cards into chains keyed by YYYY-MM, leaving out test runs. */
export function groupChains(tasks: ChainTaskRow[]): Map<string, ChainTaskRow[]> {
  const chains = new Map<string, ChainTaskRow[]>();
  for (const t of tasks) {
    if (t.tags.includes('test-run')) continue;
    const tag = t.tags.find((x) => x.startsWith(CHAIN_PREFIX));
    if (!tag) continue;
    const ym = tag.slice(CHAIN_PREFIX.length);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    const list = chains.get(ym) ?? [];
    list.push(t);
    chains.set(ym, list);
  }
  return chains;
}

/** Each card with its step: its content-step tag, else its place in filing order. Returned in step order. */
export function orderChain(cards: ChainTaskRow[]): { card: ChainTaskRow; step: { def: StageDef; index: number } }[] {
  const steps = MONTHLY.stages.filter((s) => !s.terminal);
  const byCreated = [...cards].sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  const out = byCreated.map((card, i) => {
    const tag = card.tags.find((x) => x.startsWith(STEP_PREFIX));
    const tagged = tag ? getStage(MONTHLY, tag.slice(STEP_PREFIX.length)) : undefined;
    const def = tagged && !tagged.def.terminal ? tagged : getStage(MONTHLY, steps[Math.min(i, steps.length - 1)].key)!;
    return { card, step: def, order: i };
  });
  out.sort((a, b) => a.step.index - b.step.index || a.order - b.order);
  return out.map(({ card, step }) => ({ card, step }));
}

export function chainView(ym: string, cards: ChainTaskRow[], ctx: PipelineContext, now: Date, faults?: FaultIndex): ContentPieceView | null {
  if (cards.length === 0) return null;
  const ordered = orderChain(cards);
  const openIdx = ordered.findIndex((o) => !CLOSED.has(o.card.status));
  const last = ordered[ordered.length - 1].card;
  const updated = new Date(Math.max(...cards.map((c) => c.updated_at.getTime())));

  const base = {
    ref: `chain:${MONTHLY.key}:${ym}`,
    pipeline: MONTHLY.key,
    pipeline_label: MONTHLY.label,
    source: 'task_chain' as const,
    client: ctx.client,
    publication: MONTHLY.label,
    site_id: MONTHLY.site_id,
    content_type: MONTHLY.content_type,
    title: chainTitle(ym),
    fault: null,
    updated_at: updated.toISOString(),
  };

  if (openIdx < 0) {
    const finished = last.completed_at ?? last.updated_at;
    if (now.getTime() - finished.getTime() > PUBLISHED_VISIBLE_DAYS * DAY_MS) return null;
    const s = stageOf(MONTHLY, 'published');
    return {
      ...base,
      stage: stageView(s),
      holder: { kind: 'system', name: 'Published', user_id: null, approver: null },
      stage_started_at: finished.toISOString(),
      due_at: null,
      limit_minutes: null,
      stalled: null,
      links: { open: `/tasks/${last.id}`, live: last.live_url },
    };
  }

  const { card, step } = ordered[openIdx];
  const prev = openIdx > 0 ? ordered[openIdx - 1].card : null;
  const started = prev?.completed_at ?? ordered[0].card.created_at;
  const waitingOnMike = card.tags.some((t) => PERSON_TAGS.includes(t));
  const isBast = !card.assignee || card.assignee.id === BAST_USER_ID;

  let holder: ContentPieceView['holder'];
  let holderKind: HolderKind;
  let overrideReason: string | null = null;
  if (waitingOnMike) {
    holder = { kind: 'person', name: 'Mike', user_id: MIKE_USER_ID, approver: null };
    holderKind = 'person';
    overrideReason = `Waiting on Mike: ${card.title}`;
  } else if (isBast) {
    holder = { kind: 'system', name: card.assignee?.name ?? 'Bast', user_id: null, approver: null };
    holderKind = 'system';
  } else {
    holder = { kind: 'person', name: card.assignee!.name, user_id: card.assignee!.id, approver: null };
    holderKind = 'person';
  }

  const limit = card.due_date
    ? Math.max(0, Math.round((card.due_date.getTime() + DAY_MS - started.getTime()) / MINUTE))
    : 2 * 24 * 60;

  const stalled = computeStall(
    {
      holder_kind: holderKind,
      holder_name: holder.name,
      stage_started_at: started,
      due_at: null,
      limit_minutes: limit,
      override_reason: overrideReason,
    },
    now
  );

  return {
    ...base,
    stage: stageView(step),
    holder,
    stage_started_at: started.toISOString(),
    due_at: card.due_date ? card.due_date.toISOString() : null,
    limit_minutes: limit,
    stalled,
    // The linked card is the stalled step card itself (spec 7.3), so the reason is left as it is.
    fault: faultOf(base.ref, stalled, faults),
    links: { open: `/tasks/${card.id}`, live: null },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reported pieces (3.3)
// ---------------------------------------------------------------------------------------------------------------------

export interface ReportedRow {
  id: string;
  pipeline: string;
  piece_key: string;
  title: string;
  stage: string;
  stage_started_at: Date;
  fault_reason: string | null;
  fault_at: Date | null;
  published_url: string | null;
  updated_at: Date;
}

export function reportedView(row: ReportedRow, ctx: PipelineContext, now: Date, faults?: FaultIndex): ContentPieceView | null {
  const p = getPipeline(row.pipeline);
  if (!p || p.source !== 'reported') return null;
  const ref = `reported:${p.key}:${row.piece_key}`;
  const s = getStage(p, row.stage);
  if (!s) return null;
  const holderName = s.def.holder_name ?? p.label;
  const stalled = computeStall(
    {
      holder_kind: s.def.holder,
      holder_name: holderName,
      stage_started_at: row.stage_started_at,
      due_at: null,
      limit_minutes: s.def.limit_minutes,
      terminal: s.def.terminal,
      fault: row.fault_reason && row.fault_at ? { reason: row.fault_reason, at: row.fault_at } : null,
      open_fault_title: faults?.get(ref)?.task_title ?? null,
    },
    now
  );
  return {
    ref,
    pipeline: p.key,
    pipeline_label: p.label,
    source: 'reported',
    client: ctx.client,
    publication: p.label,
    site_id: p.site_id,
    content_type: p.content_type,
    title: row.title,
    stage: stageView(s),
    holder: s.def.terminal
      ? { kind: 'system', name: 'Published', user_id: null, approver: null }
      : { kind: s.def.holder, name: holderName, user_id: null, approver: null },
    stage_started_at: row.stage_started_at.toISOString(),
    due_at: null,
    limit_minutes: s.def.terminal ? null : s.def.limit_minutes,
    stalled,
    fault: faultOf(ref, stalled, faults),
    links: { open: row.published_url ?? ctx.site?.url ?? `/content?pipeline=${p.key}`, live: row.published_url },
    updated_at: row.updated_at.toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading, sorting, filtering
// ---------------------------------------------------------------------------------------------------------------------

export function sortBoard(pieces: ContentPieceView[]): ContentPieceView[] {
  return [...pieces].sort((a, b) => {
    const sa = a.stalled ? 1 : 0;
    const sb = b.stalled ? 1 : 0;
    if (sa !== sb) return sb - sa;
    if (a.stalled && b.stalled && a.stalled.for_minutes !== b.stalled.for_minutes) return b.stalled.for_minutes - a.stalled.for_minutes;
    if (a.stage.index !== b.stage.index) return a.stage.index - b.stage.index;
    return a.stage_started_at.localeCompare(b.stage_started_at);
  });
}

const siteSelect = { id: true, name: true, url: true } as const;
const runSelect = {
  id: true,
  title: true,
  stage: true,
  stage_changed_at: true,
  claimed_at: true,
  updated_at: true,
  site: { select: siteSelect },
  client: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  interview: { select: { created_at: true, updated_at: true } },
} as const;

export async function loadBoard(db: Db, now: Date = new Date()): Promise<ContentPieceView[]> {
  const publishedSince = new Date(now.getTime() - PUBLISHED_VISIBLE_DAYS * DAY_MS);

  const siteIds = [...new Set(PIPELINES.map((p) => p.site_id).filter((x): x is string => !!x))];

  const [articles, runs, chainTasks, reported, sites, faults] = await Promise.all([
    db.article.findMany({
      where: {
        is_deleted: false,
        run: { is_deleted: false, stage: { not: 'cancelled' } },
        OR: [
          { status: { notIn: ['dropped', 'postponed', 'published'] } },
          { status: 'published', status_changed_at: { gte: publishedSince } },
        ],
      },
      select: {
        id: true,
        title: true,
        status: true,
        check_state: true,
        status_changed_at: true,
        scheduled_date: true,
        published_url: true,
        claimed_at: true,
        updated_at: true,
        run: { select: runSelect },
      },
    }),
    db.troubadorRun.findMany({
      where: {
        is_deleted: false,
        stage: { in: ['planning', 'topic_selection'] },
        articles: { none: { is_deleted: false, status: { notIn: ['dropped', 'postponed'] } } },
      },
      select: runSelect,
    }),
    db.task.findMany({
      where: { is_deleted: false, tags: { has: CHAIN_TAG } },
      select: {
        id: true,
        title: true,
        status: true,
        tags: true,
        created_at: true,
        completed_at: true,
        due_date: true,
        updated_at: true,
        assignee: { select: { id: true, name: true } },
        receipts: { where: { step: 'live', live_url: { not: null } }, orderBy: { created_at: 'desc' }, take: 1, select: { live_url: true } },
      },
    }),
    db.contentPiece.findMany({
      where: { ended_at: null, OR: [{ published_at: null }, { published_at: { gte: publishedSince } }] },
      select: {
        id: true,
        pipeline: true,
        piece_key: true,
        title: true,
        stage: true,
        stage_started_at: true,
        fault_reason: true,
        fault_at: true,
        published_url: true,
        updated_at: true,
      },
    }),
    db.site.findMany({ where: { id: { in: siteIds } }, select: { ...siteSelect, client: { select: { id: true, name: true } } } }),
    loadFaultIndex(db),
  ]);

  const ctxFor = (p: PipelineDef): PipelineContext => {
    const site = sites.find((s) => s.id === p.site_id) ?? null;
    return { site: site ? { id: site.id, name: site.name, url: site.url } : null, client: site?.client ?? null };
  };

  const pieces: ContentPieceView[] = [];
  for (const a of articles) pieces.push(troubadorArticleView(a as TroubadorArticleRow, now, faults));
  for (const r of runs) pieces.push(troubadorRunView(r as TroubadorRunRow, now, faults));

  const chainCtx = ctxFor(MONTHLY);
  const chainRows: ChainTaskRow[] = chainTasks.map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    tags: t.tags,
    created_at: t.created_at,
    completed_at: t.completed_at,
    due_date: t.due_date,
    updated_at: t.updated_at,
    assignee: t.assignee,
    live_url: t.receipts[0]?.live_url ?? null,
  }));
  for (const [ym, cards] of groupChains(chainRows)) {
    const v = chainView(ym, cards, chainCtx, now, faults);
    if (v) pieces.push(v);
  }

  for (const row of reported) {
    const p = getPipeline(row.pipeline);
    if (!p) continue;
    const v = reportedView(row, ctxFor(p), now, faults);
    if (v) pieces.push(v);
  }

  return sortBoard(pieces);
}

/** The open fault rows (spec 5.3) with their fix cards, keyed by every piece ref stalled under them. */
export async function loadFaultIndex(db: Db): Promise<FaultIndex> {
  const rows = await db.contentFault.findMany({
    where: { cleared_at: null },
    select: { id: true, task_id: true, piece_refs: true },
  });
  const taskIds = [...new Set(rows.map((r) => r.task_id).filter((x): x is string => !!x))];
  const tasks = taskIds.length
    ? await db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true, status: true } })
    : [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const index: FaultIndex = new Map();
  for (const r of rows) {
    const t = r.task_id ? byId.get(r.task_id) : undefined;
    const link: OpenFaultLink = {
      id: r.id,
      task_id: r.task_id,
      task_url: r.task_id ? `/tasks/${r.task_id}` : null,
      task_title: t?.title ?? null,
      task_status: t?.status ?? null,
    };
    for (const ref of r.piece_refs) index.set(ref, link);
  }
  return index;
}

export interface BoardQuery {
  pipeline?: string | null;
  client_id?: string | null;
  type?: string | null;
  stage?: string | null;
  holder?: string | null;
  stalled?: boolean;
}

export function filterBoard(pieces: ContentPieceView[], q: BoardQuery): ContentPieceView[] {
  return pieces.filter((p) => {
    if (q.pipeline && p.pipeline !== q.pipeline) return false;
    if (q.client_id && p.client?.id !== q.client_id) return false;
    if (q.type && p.content_type !== q.type) return false;
    if (q.stage) {
      if (q.stage.includes(':')) {
        const [pl, key] = q.stage.split(':', 2);
        if (p.pipeline !== pl || p.stage.key !== key) return false;
      } else if (p.stage.phase !== q.stage) return false;
    }
    if (q.holder) {
      if (q.holder === 'system') {
        if (p.holder.kind === 'person') return false;
      } else if (p.holder.user_id !== q.holder) return false;
    }
    if (q.stalled && !p.stalled) return false;
    return true;
  });
}

export function boardCounts(pieces: ContentPieceView[]) {
  const stalled = pieces.filter((p) => p.stalled);
  return {
    total: pieces.length,
    stalled: stalled.length,
    stalled_system: stalled.filter((p) => p.stalled!.kind === 'system').length,
    stalled_person: stalled.filter((p) => p.stalled!.kind === 'person').length,
  };
}

export function boardFacets(pieces: ContentPieceView[]) {
  const clients = new Map<string, { id: string; name: string; count: number }>();
  const holders = new Map<string, { kind: HolderKind; name: string; user_id: string | null; count: number }>();
  for (const p of pieces) {
    if (p.client) {
      const c = clients.get(p.client.id) ?? { ...p.client, count: 0 };
      c.count++;
      clients.set(p.client.id, c);
    }
    const hk = `${p.holder.kind}:${p.holder.user_id ?? p.holder.name}`;
    const h = holders.get(hk) ?? { kind: p.holder.kind, name: p.holder.name, user_id: p.holder.user_id, count: 0 };
    h.count++;
    holders.set(hk, h);
  }
  const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
  return { clients: [...clients.values()].sort(byName), holders: [...holders.values()].sort(byName) };
}

export function pipelineSummaries() {
  return PIPELINES.map((p) => ({
    key: p.key,
    label: p.label,
    content_type: p.content_type,
    auto_publishes: p.auto_publishes,
    has_review: hasReviewStage(p),
    stages: p.stages.map((s) => ({ key: s.key, label: s.label, phase: s.phase, review: s.review ?? null })),
  }));
}
