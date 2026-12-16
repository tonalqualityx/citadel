/**
 * What Release does to a Triage card, decided in ONE place (Triage tab plan, decision 3).
 *
 * `planRelease` takes a card's kind, assignee and project and returns the effects Release will apply (as data) AND the sentence
 * that describes them. The sentence is built from the effects by describeRelease, and `release()` in triage.ts applies exactly those effects, so the
 * "On release" line can never promise something the action does not do. Pure: no database, no React.
 *
 *   project_setup (a project card)                    project queue -> ready, card -> not_started, assigned to Dox, tags kickoff + from-triage;
 *                                                     with no project linked, Dox creates the project from the card (his card pass) and links it
 *   task | project_addition | reusable_tool | rule_proposal   card -> not_started, assigned to Dox when nobody is (or Bast is), tag from-triage;
 *                                                     a linked project still in queue goes to ready (Mike's release of the card starts its work)
 *   question_only                                     card closed as done; its questions and answers stay on it
 *   null (not sorted yet)                             nothing: release is refused
 *   no why (any kind)                                 nothing: release is refused until the card says what the work is for (triage-why.ts)
 *   uncovered risk (any kind)                         nothing: release is refused while the card's plan holds a risk marked uncovered;
 *                                                     each risk needs the check that catches it written in its covered_by line
 */

export const TRIAGE_KINDS = ['project_setup', 'task', 'project_addition', 'reusable_tool', 'rule_proposal', 'question_only'] as const;
export type TriageKindName = (typeof TRIAGE_KINDS)[number];

export const FROM_TRIAGE_TAG = 'from-triage';
export const KICKOFF_TAG = 'kickoff';
/** A tag the worker gate parks on (gate.json blocking_tags). Release no longer adds it; the constant stays so cards released earlier can have it taken off. */
export const PM_RELEASE_TAG = 'needs-pm-release';

/** `no_project` is no longer produced (a project card with no project now goes to Dox to create it); kept so older payloads still type-check. */
export type ReleaseBlock = 'unsorted' | 'no_why' | 'uncovered_risk' | 'no_project' | 'still_quote' | 'project_closed';

export interface ReleaseInput {
  kind: TriageKindName | null;
  assignee_id: string | null;
  assignee_name: string | null;
  project: { id: string; name: string; status: string } | null;
  bast_id: string;
  /**
   * The card has a why: the guiding principle the work serves (hasWhy in triage-why.ts, read from the description). False refuses
   * Release. Mike, 2026-11-28: "a triage card cannot be released without a clear why." Required, so no caller can leave it out.
   */
  has_why: boolean;
  /**
   * The risk lines of the card's plan still marked uncovered (uncoveredRisksOf below). Any refuses Release, whatever the kind. Undefined is
   * read as none. A big project's plan is built to catch its likely failures before the client does (project d2897406, 2026-12-16).
   */
  uncovered_risks?: string[];
  /** The client site the card carries (null = none: internal work). Undefined is read as none. */
  site?: { id: string; name: string } | null;
  /** Open questions that follow go_with_recommendation (they go ahead) and the rest (they wait for him). Default 0. */
  open_go?: number;
  open_wait?: number;
  /**
   * Items in the card's Work to note section that count: not dropped, not marked wrong, no task made for them yet. Only the sentence about Dox reads it, and
   * only when the card ends with Dox. Part of release_version through triage_rev. Default 0.
   */
  noted_items?: number;
}

export interface ReleaseEffects {
  to_status: 'not_started' | 'done';
  /** Set the assignee to Dox. For a project card this is always; for the other kinds when nobody is assigned or Bast is. */
  assign_dox: boolean;
  /** Tags Release makes sure are on the card. */
  add_tags: string[];
  /** The card's project goes queue -> ready. */
  project_to_ready: boolean;
  // ---- what matters to the owner, as data; the sentence is built from these and nothing else ----
  kind: TriageKindName;
  /** Who the card ends with: 'Dox' or a person's name. Null when the card is closed. */
  lands_on: string | null;
  lands_on_dox: boolean;
  /** The project the card belongs to (setup, or an addition). Null otherwise. */
  project_name: string | null;
  /**
   * The card's queued project is made ready. A project card (kind project_setup) is also handed to the office manager (Dox) to set up, who creates
   * and assigns every task. Any other kind on a queued project starts it too: Dox writes only to a live project, so a released card left on a
   * queued one could never be worked (2026-11-24, the Herba admin speed card).
   */
  starts_project: boolean;
  /** The project starts_project makes ready, by name. Null when nothing is started. */
  starts_project_name: string | null;
  /** The card is closed as done, its questions and answers kept. */
  closes_card: boolean;
  /** rule_proposal: releasing is the owner approving the wording on the card (no other change). */
  approves_wording: boolean;
  /** The client site the work is on. Null = none, and the sentence says nothing. */
  site_name: string | null;
  /** Open questions: go ahead with the recommendation, wait for him (card flagged), or stay as they are (closed card). */
  questions: { go: number; wait: number; stay: number };
}

export interface ReleasePlan {
  /** False when Release would be refused. The line then says why. */
  ready: boolean;
  block: ReleaseBlock | null;
  /** The plain sentence for the card ("On release: ..."), built from `effects` by describeRelease. */
  line: string;
  /** The technical detail (status, tags, project status) for the card page's Details disclosure. Never shown on the tab card. */
  details: string[];
  /** Null when blocked. */
  effects: ReleaseEffects | null;
}

/** Why a blocked release is refused: HTTP status, code and sentence (the quote sentence is the one the old Release plan used). */
export const RELEASE_REFUSALS: Record<ReleaseBlock, { status: number; code: string; message: string }> = {
  unsorted: { status: 409, code: 'not_sorted', message: 'Not sorted yet. Nothing was released.' },
  no_why: { status: 409, code: 'needs_why', message: 'This card needs a why first: the guiding principle the work serves, not the complaints that started it. Nothing was released.' },
  uncovered_risk: {
    status: 409,
    code: 'uncovered_risk',
    message: "This card's plan has a risk nothing checks for. Nothing was released. Each risk needs the check that catches it written in its covered_by line.",
  },
  no_project: { status: 409, code: 'no_project', message: 'This card needs its project linked first. Nothing was released.' },
  still_quote: { status: 409, code: 'still_a_quote', message: 'That project is still a quote. Nothing was released.' },
  project_closed: { status: 409, code: 'project_closed', message: 'That project is closed. Nothing was released.' },
};

export const NOT_SORTED_LINE = 'Not sorted yet';
/** The Release line on a card with no why, in place of the release sentence. */
export const NEEDS_WHY_LINE = 'Needs a why: say the guiding principle this work serves, not just the problems that prompted it. Talk about it and Bast will write one from the card and your words.';

/** The Release line on a card whose plan holds uncovered risks: each one named. */
export function uncoveredRiskLine(risks: string[]): string {
  return `Needs a check for each risk: ${risks.join(', ')}`;
}

/**
 * The risks of a card's plan that nothing covers yet: rows of section `risks` with `uncovered: true` and no covered_by, leaving out a line
 * Mike marked wrong (the chat rewrites it). Text only, in plan order as given. Pure, so the triage read and Release count the same lines.
 */
export function uncoveredRisksOf(rows: { section: string; data: unknown; wrong_at?: Date | null }[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (r.section !== 'risks' || r.wrong_at) continue;
    const d = (r.data ?? {}) as Record<string, unknown>;
    const covered = typeof d.covered_by === 'string' && d.covered_by.trim() !== '';
    if (d.uncovered === true && !covered) out.push(typeof d.risk === 'string' && d.risk.trim() !== '' ? d.risk.trim() : 'a risk with no text');
  }
  return out;
}

const words = (status: string) => status.replace(/_/g, ' ');

export const PM_NAME = 'Dox';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The sentence for the owner. Every phrase comes from one field of `effects`, so a test can check each one both ways. */
export function describeRelease(fx: ReleaseEffects): string {
  const parts: string[] = [];
  if (fx.closes_card) {
    parts.push('Closes this card. The questions and your answers stay on it.');
    if (fx.questions.stay > 0) parts.push(`${fx.questions.stay} open ${plural(fx.questions.stay, 'question stays', 'questions stay')} unanswered.`);
    return parts.join(' ');
  }
  if (fx.kind === 'project_setup' && !fx.project_name) {
    parts.push(`Hands this to ${PM_NAME}, who creates the project from this card, then creates and assigns every task.`);
  } else if (fx.kind === 'project_setup') {
    parts.push(
      fx.starts_project
        ? `Starts the project: hands ${fx.project_name} to ${PM_NAME} to set up, creating and assigning every task.`
        : `Hands ${fx.project_name} to ${PM_NAME} to set up, who creates and assigns every task.`,
    );
  } else {
    const to = fx.lands_on_dox ? PM_NAME : (fx.lands_on ?? 'its assignee');
    if (fx.project_name) parts.push(`Adds this to ${fx.project_name} and hands it to ${to}.`);
    else parts.push(`Hands this to ${to}.`);
    if (fx.starts_project && fx.starts_project_name) parts.push(`Starts ${fx.starts_project_name}, which was waiting in the queue.`);
  }
  if (fx.approves_wording) parts.push('Releasing approves the wording on this card.');
  if (fx.site_name) parts.push(`The work is on ${fx.site_name}.`);
  if (fx.questions.go > 0) parts.push(`${fx.questions.go} open ${plural(fx.questions.go, 'question goes', 'questions go')} ahead with the recommendation.`);
  if (fx.questions.wait > 0) parts.push(`${fx.questions.wait} open ${plural(fx.questions.wait, 'question waits', 'questions wait')} for you; the card stays flagged for you until you answer.`);
  return parts.join(' ');
}

/**
 * The sentence about what Dox does with the plan, when the plan notes something. Only when the card ends with Dox: a card that
 * lands on a person says nothing about Dox. The plan is not a task list: Dox builds the routine tasks from the shape and the
 * sitemap, and sets up the few things noted in the plan.
 */
export function doxBuildsSentence(fx: ReleaseEffects, noted: number): string {
  if (!fx.lands_on_dox || fx.closes_card || noted === 0) return '';
  const things = `${noted} ${plural(noted, 'thing', 'things')}`;
  if (fx.kind === 'project_setup') return ` ${PM_NAME} builds the tasks from the shape and the sitemap, including the ${things} noted in the plan.`;
  return ` ${PM_NAME} sets up the ${things} noted in the plan.`;
}

/** The technical lines for the Details disclosure on the card page. */
function detailsOf(fx: ReleaseEffects, project: { name: string; status: string } | null): string[] {
  const out = [`Status: ${fx.to_status === 'done' ? 'Done' : 'Not started'}`];
  if (fx.assign_dox) out.push('Assigned to Dox');
  else if (fx.lands_on) out.push(`Stays with ${fx.lands_on}`);
  if (fx.add_tags.length > 0) out.push(`Tags added: ${fx.add_tags.join(', ')}`);
  if (fx.project_to_ready && project) out.push(`${project.name} goes from queue to ready`);
  return out;
}

export function planRelease(input: ReleaseInput): ReleasePlan {
  const { kind, project } = input;
  const go = input.open_go ?? 0;
  const wait = input.open_wait ?? 0;
  const blocked = (block: ReleaseBlock, line: string): ReleasePlan => ({ ready: false, block, line, details: [], effects: null });
  if (kind === null) return blocked('unsorted', NOT_SORTED_LINE);
  if (!input.has_why) return blocked('no_why', NEEDS_WHY_LINE);
  const uncovered = input.uncovered_risks ?? [];
  if (uncovered.length > 0) return blocked('uncovered_risk', uncoveredRiskLine(uncovered));
  const noted = input.noted_items ?? 0;
  const finish = (effects: ReleaseEffects): ReleasePlan => ({
    ready: true,
    block: null,
    line: describeRelease(effects) + doxBuildsSentence(effects, noted),
    details: detailsOf(effects, project),
    effects,
  });
  const common = { kind, approves_wording: false, starts_project: false, starts_project_name: null, project_name: null, site_name: input.site?.name ?? null };

  if (kind === 'question_only') {
    return finish({
      ...common,
      to_status: 'done',
      assign_dox: false,
      add_tags: [],
      project_to_ready: false,
      lands_on: null,
      lands_on_dox: false,
      closes_card: true,
      site_name: null,
      questions: { go: 0, wait: 0, stay: go + wait },
    });
  }

  if (kind === 'project_setup') {
    // No project linked: the card IS the setup, so release hands it to Dox, who creates the project from it and links it (his card pass,
    // lib/dox/guard.ts loadCardForPass). Mike, 2026-11-24: "if it's a project setup and there is no linked project that should trigger dox
    // to create a project, yeah?"
    if (!project) {
      return finish({
        ...common,
        to_status: 'not_started',
        assign_dox: true,
        add_tags: [KICKOFF_TAG, FROM_TRIAGE_TAG],
        project_to_ready: false,
        lands_on: PM_NAME,
        lands_on_dox: true,
        closes_card: false,
        questions: { go, wait, stay: 0 },
      });
    }
    if (project.status === 'quote') return blocked('still_quote', `${project.name} is still a quote, so release is refused.`);
    if (['cancelled', 'done', 'suspended'].includes(project.status)) return blocked('project_closed', `${project.name} is ${words(project.status)}, so release is refused.`);
    const toReady = project.status === 'queue';
    return finish({
      ...common,
      to_status: 'not_started',
      assign_dox: true,
      add_tags: [KICKOFF_TAG, FROM_TRIAGE_TAG],
      project_to_ready: toReady,
      lands_on: PM_NAME,
      lands_on_dox: true,
      project_name: project.name,
      starts_project: toReady,
      starts_project_name: toReady ? project.name : null,
      closes_card: false,
      questions: { go, wait, stay: 0 },
    });
  }

  // task, project_addition, reusable_tool, rule_proposal: the old rule holds, a task on a quote project is never released.
  if (project?.status === 'quote') return blocked('still_quote', `${project.name} is still a quote, so release is refused.`);
  const assignDox = input.assignee_id === null || input.assignee_id === input.bast_id;
  // A released card on a queued project starts that project: Dox writes only to a live one, so leaving it in queue strands the card.
  const startsQueued = project?.status === 'queue';
  return finish({
    ...common,
    to_status: 'not_started',
    assign_dox: assignDox,
    add_tags: [FROM_TRIAGE_TAG],
    project_to_ready: startsQueued,
    starts_project: startsQueued,
    starts_project_name: startsQueued && project ? project.name : null,
    lands_on: assignDox ? PM_NAME : (input.assignee_name ?? 'its assignee'),
    lands_on_dox: assignDox,
    project_name: kind === 'project_addition' && project ? project.name : null,
    closes_card: false,
    approves_wording: kind === 'rule_proposal',
    questions: { go, wait, stay: 0 },
  });
}
