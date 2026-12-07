/**
 * The Quest Board's shapes (task 95cfe4ed; spec 3.1, 3.6, 3.8, 3.9, 3.10, 4.3, ~/Documents/projects/quest-board/architecture.md).
 * Every version of the screen reads these and nothing else, so the versions differ only in how they look.
 */

export const ASK_KINDS = ['decide', 'answer', 'review', 'send', 'do', 'read'] as const;
export type AskKind = (typeof ASK_KINDS)[number];

export const ITEM_STATES = ['open', 'not_today', 'tomorrow', 'finished', 'dropped'] as const;
export type ItemState = (typeof ITEM_STATES)[number];

/** Countable items are on today's board: they count toward the battle, the cleared check and the screen (spec 2.2). */
export const COUNTABLE_STATES: readonly ItemState[] = ['open', 'not_today', 'finished'];

export const FINISH_OUTCOMES = ['done', 'accepted', 'rejected', 'answered', 'sent', 'handled'] as const;
export type FinishOutcome = (typeof FINISH_OUTCOMES)[number];

export type Actor = 'mike' | 'bast' | 'source' | 'rule';
export type AddedBy = 'bast' | 'mike' | 'rule' | 'carry';

export const ACT_ACTIONS = ['finish', 'reopen', 'not_today', 'tomorrow', 'drop', 'handled', 'not_emergency', 'flag_emergency', 'talk', 'talked'] as const;
export type ActAction = (typeof ACT_ACTIONS)[number];
/** The act actions a lane key (front session, bast) may take; every other action is Mike's own tap (spec 3.6). */
export const LANE_ACT_ACTIONS: readonly ActAction[] = ['drop', 'talked', 'flag_emergency'];

export type EventAction =
  | 'set' | 'add' | 'drop' | 'reorder' | 'finish' | 'reopen' | 'not_today' | 'tomorrow' | 'flag_emergency'
  | 'handled' | 'not_emergency' | 'talk' | 'talked' | 'carry' | 'source_done' | 'edit';

export interface QuestLink {
  label: string;
  href: string;
}

export interface QuestPicture {
  kind: 'site_logo' | 'client_logo' | 'site_thumbnail' | 'icon';
  url: string | null;
  url_dark: string | null;
  icon: string | null;
  tint: string;
  alt: string;
}

export interface QuestAction {
  id: string;
  label: string;
  option_id?: string;
  /** On an answer button: the option the question recommends (task c7bf76df). */
  recommended?: boolean;
  href?: string;
  needs_text?: boolean;
}

export type QuestSlot = 'emergency' | 'open' | 'later' | 'finished';

export interface QuestCard {
  id: string;
  ref_key: string;
  slot: QuestSlot;
  state: 'open' | 'not_today' | 'finished';
  title: string;
  reason: string | null;
  ask_kind: AskKind;
  minutes: number;
  size_words: string;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  site: { id: string; name: string; url: string | null } | null;
  picture: QuestPicture;
  links: QuestLink[];
  actions: QuestAction[];
  emergency: { at: string; by: 'bast' | 'mike' | 'rule' } | null;
  talk_requested: boolean;
  send: { item_key: string; draft_id: string | null; short_draft_id: string | null } | null;
  due: string | null;
  finished: { at: string; outcome: string; finisher_id: string | null } | null;
  /** The morning run's group that placed the card, and the unit it stands for (spec priority-rework 3.3); null when no run placed it. */
  group: 'now' | 'today' | 'quick' | 'new' | null;
  unit_key: string | null;
  /**
   * review_of_task_id: the work a review card is about, so Send it back comments there (spec 3.17); null when not a review.
   * question_version: the question's version as the board read it, sent back with an answer tap (task 747b5073); null on other cards.
   * question_project_id: on a project question (no task), the project it belongs to, where an answer tap posts (task 8a62999e); null otherwise.
   */
  source: {
    task_id: string | null;
    question_id: string | null;
    question_version: string | null;
    question_project_id: string | null;
    task_status: string | null;
    review_of_task_id: string | null;
  };
  /** A question card's explanation (task c7bf76df): what it is, each option with what it leads to, the recommended one; null on other cards. */
  question: QuestQuestionDetail | null;
  /** An email card's own details (task c7bf76df): who wrote, the subject, recent messages, Bast's read and draft; null on other cards. */
  email: QuestEmailDetail | null;
}

export interface QuestEmailDetail {
  from: string;
  subject: string;
  messages: { from: string; gist: string | null; received_at: string }[];
  bast_read: string | null;
  suggested_answer: string | null;
  draft_text: string | null;
}

export interface QuestQuestionDetail {
  state: string;
  what_it_is: string | null;
  options: { id: string; label: string; consequence: string | null; recommended: boolean }[];
  recommend_why: string | null;
}

export interface QuestBattle {
  free_minutes: number | null;
  goal_minutes: number;
  done_minutes: number;
  open_minutes: number;
  won: boolean;
}

export interface QuestBoardResponse {
  unchanged?: false;
  date: string;
  timezone: string;
  version: number;
  set_at: string | null;
  carried_from: string | null;
  cleared_at: string | null;
  items: QuestCard[];
  counts: { open: number; finished: number; not_today: number; emergencies: number };
  battle: QuestBattle;
  /** The run's groups as headed sections, in order, each listing its cards in board order; null when no run placed today's cards. */
  sections: QuestSection[] | null;
  /** The closing line under the sections, from the run's counts; null with no run. */
  closing: string | null;
}

export interface QuestSection {
  key: 'now' | 'new' | 'today' | 'quick' | 'other';
  label: string;
  item_ids: string[];
}

export interface QuestBoardUnchanged {
  unchanged: true;
  version: number;
  /** Today's date (YYYY-MM-DD, owner's zone): a screen holding another day's board must read it in full. */
  date: string;
}

export interface QuestActResponse {
  board: QuestBoardResponse;
  item_id: string;
  item_state: ItemState;
  board_cleared: boolean;
}

export interface QuestSkip {
  ref_key: string;
  title: string;
  date: string;
  action: 'not_today' | 'tomorrow' | 'drop' | 'talk';
  actor: 'mike' | 'bast';
  at: string;
  not_today_count: number;
  still_on_board: boolean;
}

export interface QuestSummary {
  date: string;
  money: { total_owed: number; count: number; oldest_due: string | null; oldest_days: number | null; href: '/billing' } | null;
  pipeline: {
    open_count: number;
    open_value: number | null;
    by_status: { lead: number; meeting: number; proposal: number; contract: number };
    href: '/deals';
  } | null;
  projects: { ready: number; in_progress: number; review: number; queue: number; suspended: number; href: '/projects' } | null;
  triage: { count: number; href: string } | null;
  /** Stalled content pieces and the link to the content pipeline screen filtered to them (task 9e87ba96; spec 6.3). */
  content: { stalled: number; href: string } | null;
  calendar: {
    id: string;
    title: string;
    starts_at: string;
    ends_at: string;
    all_day: boolean;
    meet_url: string | null;
    location: string | null;
  }[] | null;
  free_minutes: number | null;
}

// Constants live in code, not settings (spec 4.2). Tuning one is a code change.
export const POLL_MS = 20_000;
export const DEFAULT_MINUTES = 15;
export const MAX_ITEMS = 60;
export const MAX_LINKS = 6;
export const REOPEN_WINDOW_MS = 10 * 60 * 1000;
