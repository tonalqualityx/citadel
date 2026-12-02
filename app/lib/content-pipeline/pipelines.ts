/**
 * The content pipeline registry (task c68ba92d; spec implementation/plans/content-pipeline-screen.md, section 4).
 *
 * The only place stages, their order, their limits, their holders and any review stage are set. Changing a limit is a
 * one-line commit here. The intake refuses a pipeline or a stage that is not in it.
 */
import type { ContentType, HolderKind, Phase, PieceSource } from './types';

export const PUBLISHED_VISIBLE_DAYS = 7;
/** Citadel's copy of WAIT_DAYS in the Troubador skill's lib/interview_clock.py */
export const TROUBADOR_INTERVIEW_WAIT_DAYS = 7;

const HOUR = 60;
const DAY = 24 * HOUR;

export interface StageDef {
  key: string;
  label: string;
  phase: Phase;
  /** who must act for the piece to leave this stage */
  holder: HolderKind;
  /** shown for system and clock stages, e.g. "Troubador worker" */
  holder_name?: string;
  /** null = never stalls. For a clock stage, minutes past the due time. */
  limit_minutes: number | null;
  /** only a stage the pipeline itself gates on a person's yes */
  review?: { approver: string };
  terminal?: boolean;
  /** overrides the pipeline's job_watch_id for this stage */
  job_watch_id?: string;
}

export interface PipelineDef {
  key: string;
  label: string;
  source: PieceSource;
  content_type: ContentType;
  /** the Citadel site the content lands on (null = per row, Troubador) */
  site_id: string | null;
  /** true = no stage may carry `review` or phase 'review' (tested) */
  auto_publishes: boolean;
  /** the repo tag a fix card carries; null = it never files (task chain) */
  fault_repo: string | null;
  job_watch_id?: string;
  stages: StageDef[];
}

export const INDELIBLE_SITE_ID = '171b10a6-2d81-4d79-b637-1b729b633bb9';
export const KNT_SITE_ID = '0d518d85-7e75-4cc9-9d25-ee3ea03f168b';

const machineStages = (runName: string): StageDef[] => [
  { key: 'research', label: 'Research', phase: 'research', holder: 'system', holder_name: runName, limit_minutes: 85 },
  { key: 'writing', label: 'Writing and review', phase: 'drafting', holder: 'system', holder_name: runName, limit_minutes: 65 },
  { key: 'deploy', label: 'Deploy', phase: 'publishing', holder: 'system', holder_name: runName, limit_minutes: 50 },
  { key: 'live_check', label: 'Live check', phase: 'publishing', holder: 'system', holder_name: runName, limit_minutes: 15 },
];

const PUBLISHED: StageDef = { key: 'published', label: 'Published', phase: 'published', holder: 'system', limit_minutes: null, terminal: true };

const WORKER = 'Troubador worker';

export const PIPELINES: readonly PipelineDef[] = [
  {
    key: 'troubador',
    label: 'Troubador',
    source: 'troubador',
    content_type: 'article',
    site_id: null,
    auto_publishes: false,
    fault_repo: 'bast-machine',
    job_watch_id: 'troubador-worker',
    stages: [
      { key: 'planning', label: 'Planning', phase: 'planning', holder: 'person', limit_minutes: 7 * DAY },
      { key: 'topic_selection', label: 'Topic selection', phase: 'planning', holder: 'person', limit_minutes: 7 * DAY },
      { key: 'pending_research', label: 'Pending research', phase: 'research', holder: 'system', holder_name: WORKER, limit_minutes: 24 * HOUR },
      { key: 'researched', label: 'Researched', phase: 'research', holder: 'system', holder_name: WORKER, limit_minutes: 24 * HOUR },
      { key: 'ready_for_interview', label: 'Ready for interview', phase: 'research', holder: 'clock', holder_name: 'Interview clock', limit_minutes: 1 * DAY },
      { key: 'drafting', label: 'Drafting', phase: 'drafting', holder: 'system', holder_name: WORKER, limit_minutes: 24 * HOUR },
      { key: 'in_review', label: 'In review', phase: 'review', holder: 'person', limit_minutes: 7 * DAY, review: { approver: 'Editor, or the client on the portal' } },
      { key: 'needs_revision', label: 'Needs revision', phase: 'drafting', holder: 'system', holder_name: WORKER, limit_minutes: 24 * HOUR },
      { key: 'approved', label: 'Approved', phase: 'approved', holder: 'system', holder_name: 'Troubador worker and publish driver', limit_minutes: 24 * HOUR, job_watch_id: 'troubador-publish-driver' },
      { key: 'scheduled', label: 'Scheduled', phase: 'scheduled', holder: 'clock', holder_name: 'Publish driver', limit_minutes: 26 * HOUR, job_watch_id: 'troubador-publish-driver' },
      PUBLISHED,
    ],
  },
  {
    key: 'knt',
    label: 'Kratom News Today',
    source: 'reported',
    content_type: 'news_briefing',
    site_id: KNT_SITE_ID,
    auto_publishes: true,
    fault_repo: 'kratom-news-today',
    job_watch_id: 'knt-daily-publish',
    stages: [...machineStages('KNT daily run'), PUBLISHED],
  },
  {
    // Provisional: nothing runs this pipeline yet (project d2f0a487's daily script is not built).
    key: 'indelible-daily',
    label: 'Indelible daily news',
    source: 'reported',
    content_type: 'news_briefing',
    site_id: INDELIBLE_SITE_ID,
    auto_publishes: true,
    fault_repo: 'indelible-site',
    stages: [
      ...machineStages('Indelible daily run'),
      { key: 'social_post', label: 'Social posts', phase: 'publishing', holder: 'system', holder_name: 'Indelible daily run', limit_minutes: 30 },
      PUBLISHED,
    ],
  },
  {
    // Holder and limit come from each step card (spec 3.2); the limits here are unused.
    key: 'indelible-monthly',
    label: 'Indelible monthly rules post',
    source: 'task_chain',
    content_type: 'monthly_post',
    site_id: INDELIBLE_SITE_ID,
    auto_publishes: true,
    fault_repo: null,
    stages: [
      { key: 'sources', label: 'Rule sources', phase: 'research', holder: 'system', limit_minutes: 2 * DAY },
      { key: 'robotic', label: 'Robotic-sound pass', phase: 'drafting', holder: 'system', limit_minutes: 2 * DAY },
      { key: 'kit', label: 'Rules kit', phase: 'drafting', holder: 'system', limit_minutes: 2 * DAY },
      { key: 'post', label: 'Post', phase: 'publishing', holder: 'system', limit_minutes: 2 * DAY },
      PUBLISHED,
    ],
  },
];

export function getPipeline(key: string): PipelineDef | undefined {
  return PIPELINES.find((p) => p.key === key);
}

export function getStage(pipeline: PipelineDef, key: string): { def: StageDef; index: number } | undefined {
  const index = pipeline.stages.findIndex((s) => s.key === key);
  return index < 0 ? undefined : { def: pipeline.stages[index], index };
}

export function hasReviewStage(pipeline: PipelineDef): boolean {
  return pipeline.stages.some((s) => s.review || s.phase === 'review');
}
