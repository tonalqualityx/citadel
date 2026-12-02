/**
 * Content pipeline feed: the one read shape every piece on the board is built into (task c68ba92d; spec
 * implementation/plans/content-pipeline-screen.md, section 2). The screen, the stalled count and the fault sweep all
 * read it; nothing else re-derives a stage or a stall.
 */

export type Phase = 'planning' | 'research' | 'drafting' | 'review' | 'approved' | 'scheduled' | 'publishing' | 'published';
export type HolderKind = 'system' | 'person' | 'clock';
export type PieceSource = 'troubador' | 'task_chain' | 'reported';
export type ContentType = 'article' | 'news_briefing' | 'monthly_post';

export interface ContentPieceView {
  /** Stable id across reads: troubador:article:<id> | troubador:run:<id> | chain:<pipeline>:<key> | reported:<pipeline>:<piece> */
  ref: string;
  pipeline: string;
  pipeline_label: string;
  source: PieceSource;
  client: { id: string; name: string } | null;
  /** The site name for Troubador, the registry label otherwise */
  publication: string;
  site_id: string | null;
  content_type: ContentType;
  title: string;
  /** label = the pipeline's own word */
  stage: { key: string; label: string; phase: Phase; index: number };
  holder: { kind: HolderKind; name: string; user_id: string | null; approver: string | null };
  /** ISO; when the piece entered this stage */
  stage_started_at: string;
  /** ISO; for a clock stage (scheduled date, interview clock), when waiting ends */
  due_at: string | null;
  /** null = never stalls */
  limit_minutes: number | null;
  stalled: null | { since: string; for_minutes: number; kind: 'system' | 'person'; reason: string };
  fault: null | { id: string; task_id: string | null; task_url: string | null; task_title: string | null; task_status: string | null };
  /** open = the existing record (run page, task, live URL); never an action */
  links: { open: string; live: string | null };
  updated_at: string;
}
