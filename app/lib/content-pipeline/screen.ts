/**
 * The content pipeline screen's own logic (task 9e87ba96; spec implementation/plans/content-pipeline-screen.md, section 10).
 * Pure and browser-safe: it reads only the GET /api/content-pipeline/pieces answer, never the database or the registry
 * module, so the screen and its tests share one rule for which columns show and which filters are on.
 */
import { formatDuration } from './stall';
import type { ContentPieceView, Phase } from './types';

export const PHASES: readonly { key: Phase; label: string }[] = [
  { key: 'planning', label: 'Planning' },
  { key: 'research', label: 'Research' },
  { key: 'drafting', label: 'Drafting' },
  { key: 'review', label: 'Review' },
  { key: 'approved', label: 'Approved' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'publishing', label: 'Publishing' },
  { key: 'published', label: 'Published' },
];

export const CONTENT_TYPES: readonly { key: ContentPieceView['content_type']; label: string }[] = [
  { key: 'article', label: 'Articles' },
  { key: 'news_briefing', label: 'News briefings' },
  { key: 'monthly_post', label: 'Monthly posts' },
];

export interface PipelineSummary {
  key: string;
  label: string;
  content_type: ContentPieceView['content_type'];
  auto_publishes: boolean;
  has_review: boolean;
  stages: { key: string; label: string; phase: Phase; review: { approver: string } | null }[];
}

export interface BoardResponse {
  generated_at: string;
  pieces: ContentPieceView[];
  pipelines: PipelineSummary[];
  facets: {
    clients: { id: string; name: string; count: number }[];
    holders: { kind: 'system' | 'person' | 'clock'; name: string; user_id: string | null; count: number }[];
  };
  counts: { total: number; stalled: number; stalled_system: number; stalled_person: number };
}

export interface ScreenFilters {
  pipeline: string;
  client_id: string;
  type: string;
  stage: string;
  holder: string;
  stalled: boolean;
}

export const FILTER_KEYS = ['pipeline', 'client_id', 'type', 'stage', 'holder'] as const;

export function readFilters(sp: { get(name: string): string | null }): ScreenFilters {
  const s = sp.get('stalled');
  return {
    pipeline: sp.get('pipeline') ?? '',
    client_id: sp.get('client_id') ?? '',
    type: sp.get('type') ?? '',
    stage: sp.get('stage') ?? '',
    holder: sp.get('holder') ?? '',
    stalled: s === '1' || s === 'true',
  };
}

/** The query string for the read and the screen's URL: only the filters that are on, in a fixed order. */
export function filterQuery(f: ScreenFilters): string {
  const sp = new URLSearchParams();
  for (const k of FILTER_KEYS) if (f[k]) sp.set(k, f[k]);
  if (f.stalled) sp.set('stalled', '1');
  return sp.toString();
}

export function anyFilterOn(f: ScreenFilters): boolean {
  return FILTER_KEYS.some((k) => !!f[k]) || f.stalled;
}

export interface Column {
  key: string;
  label: string;
  /** Set only on a column of a stage the pipeline itself gates on a person's yes: who that approval belongs to. */
  approver: string | null;
  pieces: ContentPieceView[];
}

/**
 * The pipelines in view: the one chosen, or those of the chosen content type, narrowed (when a client, stage, holder or
 * stalled filter is on) to the pipelines that still have a piece on the board.
 */
export function visiblePipelines(all: PipelineSummary[], f: ScreenFilters, pieces: ContentPieceView[]): PipelineSummary[] {
  let out = all;
  if (f.pipeline) out = out.filter((p) => p.key === f.pipeline);
  if (f.type) out = out.filter((p) => p.content_type === f.type);
  if (f.client_id || f.stage || f.holder || f.stalled) {
    const present = new Set(pieces.map((p) => p.pipeline));
    out = out.filter((p) => present.has(p.key));
  }
  return out;
}

/**
 * The columns (spec 10). With one pipeline chosen: its own stages in order, in its own words. With none: the phases, each
 * shown only when a pipeline in view has a stage in it, so Review shows only while a pipeline with a review stage is in view
 * and an auto-publishing pipeline never brings one. A stage filter narrows the columns to that stage or phase.
 */
export function boardColumns(all: PipelineSummary[], f: ScreenFilters, pieces: ContentPieceView[]): Column[] {
  const visible = visiblePipelines(all, f, pieces);
  const chosen = f.pipeline ? visible.find((p) => p.key === f.pipeline) : undefined;

  if (chosen) {
    return chosen.stages
      .filter((s) => !f.stage || f.stage === s.phase || f.stage === `${chosen.key}:${s.key}`)
      .map((s) => ({
        key: `${chosen.key}:${s.key}`,
        label: s.label,
        approver: s.review?.approver ?? null,
        pieces: pieces.filter((p) => p.pipeline === chosen.key && p.stage.key === s.key),
      }));
  }

  const stagePhase = f.stage.includes(':') ? null : f.stage;
  const stageKey = f.stage.includes(':') ? f.stage : null;
  return PHASES.filter((ph) => visible.some((p) => p.stages.some((s) => s.phase === ph.key)))
    .filter((ph) => !stagePhase || stagePhase === ph.key)
    .filter((ph) => !stageKey || pieces.some((p) => p.stage.phase === ph.key))
    .map((ph) => {
      const approvers = [
        ...new Set(visible.flatMap((p) => p.stages.filter((s) => s.phase === ph.key && s.review).map((s) => s.review!.approver))),
      ];
      return {
        key: ph.key,
        label: ph.label,
        approver: approvers.length ? approvers.join('; ') : null,
        pieces: pieces.filter((p) => p.stage.phase === ph.key),
      };
    });
}

/** "3 days in stage", from when the piece entered its stage. */
export function timeInStage(p: ContentPieceView, now: Date): string {
  const minutes = (now.getTime() - Date.parse(p.stage_started_at)) / 60_000;
  return `${formatDuration(minutes)} in stage`;
}

/** "Stalled 3 days: No progress from Troubador worker for 3 days". */
export function stalledLine(p: ContentPieceView): string | null {
  if (!p.stalled) return null;
  return `Stalled ${formatDuration(p.stalled.for_minutes)}: ${p.stalled.reason}`;
}

/** Who holds it, in words. A review stage adds whose approval it waits on. */
export function holderLine(p: ContentPieceView): string {
  if (p.holder.approver) return `Waiting on approval from ${p.holder.approver}`;
  if (p.holder.kind === 'person') return `With ${p.holder.name}`;
  return `With ${p.holder.name || 'the machine'}`;
}
