/**
 * The pool: everything that can reach Mike, read live (spec ~/Documents/projects/priority-rework/spec.md, section 5; task
 * 74d489ab). The task filters are the front session's `ready_for_mike` (~/.claude/tools/front-session/checkin.py), so the
 * pool and the check-in agree on what is his. The pool also reads each project's live facts (money, last movement, who it
 * waits on) so `buildLines` can stay pure. Nothing here reads a stored next step (`Project.next_step_*`).
 */
import type { PrismaClient } from '@prisma/client';
import { calculateEstimatedMinutes } from '@/lib/calculations/energy';
import { loadSiteIncidents, loadThreads, zonedDayBounds } from '@/lib/home/load';
import { threadKey } from '@/lib/home/item-key';
import { toPlainText, richTextToParagraphs } from '@/lib/home/plain-text';
import { threadStatus } from '@/lib/home/select';
import { VENTURE_NAMES } from '@/lib/home/rules';
import { isOwnDomain } from '@/lib/home/emergency/rule';
import { BOT_USER_IDS } from '@/lib/oracle/projects/gate-constants';
import { loadProjectSignalsWithoutNextStep, type ProjectSignals } from '@/lib/oracle/projects/load-signals';
import type { Blocker } from '@/lib/oracle/projects/blockers';
import { isFinishStep } from './classify';
import { notActivelyWaitingWhere } from '@/lib/tasks/waiting';
import { BLOCKER_FINISH_SELECT, noOpenBlockerWhere, readySince } from '@/lib/tasks/ready';
import { countTriage } from '@/lib/tasks/triage';
import { clientProposalWhere } from '@/lib/tasks/client-proposals';
import { resolveUserTimezone } from '@/lib/services/user-timezone';
import { getZonedDateString } from '@/lib/utils/time';
import { handledAskIds } from '@/lib/work/home-guard';
import { heldForAdminDay, nextAdminDay, ADMIN_DAY_LOOKAHEAD_DAYS, ADMIN_DAY_TITLE_RE } from './admin-day';
import { noteRef } from './ids';
import type { AskKind, LineMoney, LineWaitsOn, MinutesBasis, Pool, PoolItem, PoolItemMoney, PoolPerson, PoolProject } from './types';

// ---------------------------------------------------------------------------------------------------------------------
// Rules (the numbers and words the pool decides by)
// ---------------------------------------------------------------------------------------------------------------------

/** checkin.py READY_STATUSES and HIDDEN_PROJECT_STATUSES. */
const READY_STATUSES = ['not_started', 'in_progress'] as const;
const HIDDEN_PROJECT_STATUSES = ['quote', 'queue', 'suspended', 'done', 'cancelled'] as const;
const CLOSED_STATUSES = ['done', 'abandoned', 'triage'];

/** Minutes when nothing better is known (spec 5). */
export const DEFAULT_TASK_MINUTES = 15;
export const QUESTION_MINUTES = 5;
export const THREAD_MINUTES = 10;
export const MEETING_PREP_MINUTES = 10;
export const INCIDENT_MINUTES = 15;
export const TRIAGE_MINUTES = 15;

/** Unpaid invoice statuses (the QuickBooks mirror, as lib/home/first-list-money.ts reads them). */
const UNPAID_INVOICE_STATUSES = ['open', 'overdue'];
const SCHEDULED_UNSENT_STATUSES = ['pending', 'due', 'notified'];

/** A placeholder left in a draft card's description: `[...]`, `TBD`, `XX`, `{{` (spec 6.3). */
export const PLACEHOLDER_RE = /\[\s*(?:\.\.\.|…)\s*\]|\bTBD\b|\bXX\b|\{\{/;
/** A line in a "Find out the status" card that names the action behind it (spec 6.3). */
const NAMED_ACTION_RE = /^(?:action|next action|then|next)\s*:\s*(.+)$/i;
/** The closer's comment naming what a draft is missing starts "Find out" (spec 10.5). */
const MISSING_ANSWER_RE = /^\s*find out\b/i;
/** A title that chases money, for matching an unpaid invoice when the title names no invoice number. */
const CHASE_TITLE_RE = /\b(invoice|payment|pay|paid|overdue|balance|owed?)\b/i;
const INTERNAL_CLIENT_RE = /^indelible\b/i;

/**
 * Someone pitching us (a partnership, a referral deal, a vendor, cold outreach) is never a lead (Mike, front session,
 * 2026-12-15: "Someone pitching us ... is never a lead. It ranks with the venture it's about."). Read from the subject and the
 * one-line gist of mail from someone who is not already a client.
 */
const PITCH_RE = /\b(partnerships?|referral|collaborat\w*|sponsor\w*|guest post|backlinks?|link (?:exchange|building)|affiliate|cold outreach|we (?:offer|provide|can help)|our (?:services|agency))\b/i;
export function isPitch(text: string | null | undefined): boolean {
  return PITCH_RE.test(text ?? '');
}
/** The venture a pitch is about, when its words name one. */
export function pitchVenture(text: string | null | undefined): string | null {
  const t = (text ?? '').toLowerCase();
  return VENTURE_NAMES.find((v) => t.includes(v.toLowerCase())) ?? null;
}

/** The ask kind a title reads as (the board's ASK_KINDS). */
export function askKindOf(title: string): AskKind {
  const t = title.trim().replace(/^mike,\s*/i, '');
  if (/^send\b/i.test(t)) return 'send';
  if (/^(review|look over|approve|check)\b/i.test(t)) return 'review';
  if (/^read\b/i.test(t)) return 'read';
  if (/^(answer|reply|respond|settle)\b/i.test(t)) return 'answer';
  if (/^(decide|choose|pick)\b|^dox question\b|needs your call/i.test(t)) return 'decide';
  return 'do';
}

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------------

type Moneyish = { toString(): string } | number | null | undefined;

function num(v: Moneyish): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v.toString());
  return Number.isFinite(n) ? n : null;
}

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function isBot(userId: string | null | undefined): boolean {
  return !!userId && BOT_USER_IDS.includes(userId);
}

function minutesOf(estimate: number | null, energy: number | null, learned: number | null): { minutes: number; basis: MinutesBasis } {
  if (estimate && estimate > 0) return { minutes: estimate, basis: 'estimate' };
  if (energy && energy > 0) return { minutes: energy, basis: 'energy' };
  if (learned && learned > 0) return { minutes: learned, basis: 'learned' };
  return { minutes: DEFAULT_TASK_MINUTES, basis: 'default' };
}

function namedAction(description: string | null): string | null {
  for (const p of richTextToParagraphs(description)) {
    const m = NAMED_ACTION_RE.exec(p.text.trim());
    if (m && m[1].trim()) return m[1].trim();
  }
  return null;
}

function hourWords(d: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(d);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const period = (parts.find((p) => p.type === 'dayPeriod')?.value ?? '').toLowerCase();
  return minute === '00' ? `${hour}${period}` : `${hour}:${minute}${period}`;
}

interface Attendee {
  email?: string;
  display_name?: string | null;
  self?: boolean;
}

function attendeesOf(json: unknown): Attendee[] {
  return Array.isArray(json) ? (json as Attendee[]).filter((a) => a && typeof a === 'object') : [];
}

function domainOf(email: string): string {
  const at = email.lastIndexOf('@');
  return at >= 0 ? email.slice(at + 1).toLowerCase() : '';
}

// ---------------------------------------------------------------------------------------------------------------------
// Project facts (spec 6.2)
// ---------------------------------------------------------------------------------------------------------------------

/** Blocker kinds the classifier always owns to Mike that do not mean the project waits on him (no movement; a meeting soon). */
const NOT_A_WAIT_KINDS = new Set(['stale', 'meeting_risk']);

/** Who a project waits on when Mike has no move in it: the top blocker's owner, else the next step's assignee. */
export function waitsOnFromSignals(blockers: readonly Blocker[], candidate: ProjectSignals['candidate'], ownerId: string): LineWaitsOn {
  const top = blockers.find((b) => !NOT_A_WAIT_KINDS.has(b.kind));
  if (top) {
    if (top.owner.is_mike || top.owner.id === ownerId) return { who: 'mike', name: null, since: top.since };
    if (top.kind === 'client_approval' || top.kind === 'client_email') return { who: 'client', name: top.owner.name || null, since: top.since };
    if (isBot(top.owner.id)) return { who: 'agent', name: top.owner.name || null, since: top.since };
    return { who: 'staff', name: top.owner.name || null, since: top.since };
  }
  if (candidate?.assignee) {
    const since = candidate.task.created_at;
    if (candidate.assignee.id === ownerId) return { who: 'mike', name: null, since };
    if (isBot(candidate.assignee.id)) return { who: 'agent', name: candidate.assignee.name, since };
    return { who: 'staff', name: candidate.assignee.name, since };
  }
  return { who: 'nobody', name: null, since: null };
}

export interface ProjectMoneyFacts {
  billing_type: string | null;
  type: string;
  budget_amount: Moneyish;
  scheduled: { amount_cached: Moneyish; trigger_type: string; due_on: Date | null; sent_at: Date | null; status: string }[];
  milestones: { billing_amount: Moneyish; billing_status: string }[];
}

/**
 * A project's money (spec 6.2): its unsent scheduled invoices, else its untriggered milestones, else a fixed budget less
 * what is invoiced. A project billed as none is free; nothing readable is unknown. `at_finish` is true when finishing the
 * work releases the money (a milestone, the rest of a fixed budget, or a scheduled invoice that waits on an event, not a date).
 */
export function projectMoney(f: ProjectMoneyFacts): LineMoney {
  const unsent = f.scheduled.filter((s) => !s.sent_at && SCHEDULED_UNSENT_STATUSES.includes(s.status));
  const unsentAmounts = unsent.map((s) => num(s.amount_cached)).filter((n): n is number => n !== null && n > 0);
  if (unsentAmounts.length > 0) {
    // "At the finish" only when finishing releases all of it: every unsent invoice waits on an event, none on a date.
    const atFinish = unsent.every((s) => s.trigger_type !== 'time_based' && !s.due_on);
    return { amount: unsentAmounts.reduce((a, b) => a + b, 0), basis: 'scheduled_invoice', at_finish: atFinish };
  }
  const pending = f.milestones.filter((m) => m.billing_status === 'pending').map((m) => num(m.billing_amount)).filter((n): n is number => n !== null && n > 0);
  if (pending.length > 0) return { amount: pending.reduce((a, b) => a + b, 0), basis: 'milestone', at_finish: true };
  if (f.billing_type === 'none' || f.type === 'internal') return { amount: null, basis: 'none', at_finish: false };
  const budget = num(f.budget_amount);
  if (f.billing_type === 'fixed' && budget !== null && budget > 0) {
    const invoiced =
      f.scheduled.filter((s) => !!s.sent_at).reduce((a, s) => a + (num(s.amount_cached) ?? 0), 0) +
      f.milestones.filter((m) => m.billing_status === 'invoiced').reduce((a, m) => a + (num(m.billing_amount) ?? 0), 0);
    const left = Math.max(0, budget - invoiced);
    return { amount: left, basis: 'fixed_budget', at_finish: left > 0 };
  }
  return { amount: null, basis: 'unknown', at_finish: false };
}

async function loadProjects(db: PrismaClient, ids: string[], ownerId: string, now: Date): Promise<Record<string, PoolProject>> {
  if (ids.length === 0) return {};
  const [signals, rows] = await Promise.all([
    loadProjectSignalsWithoutNextStep(db, now, { ids, anyKind: true }),
    db.project.findMany({
      where: { id: { in: ids }, is_deleted: false },
      select: {
        id: true,
        name: true,
        type: true,
        client_id: true,
        billing_type: true,
        budget_amount: true,
        scheduled_invoices: { select: { amount_cached: true, trigger_type: true, due_on: true, sent_at: true, status: true } },
        milestones: { select: { billing_amount: true, billing_status: true } },
        tasks: { where: { is_deleted: false, status: { notIn: CLOSED_STATUSES as never } }, select: { id: true, title: true, tags: true } },
      },
    }),
  ]);
  const bySignal = new Map(signals.map((s) => [s.project.id, s]));
  const out: Record<string, PoolProject> = {};
  for (const p of rows) {
    const s = bySignal.get(p.id);
    out[p.id] = {
      project_id: p.id,
      name: p.name,
      client_id: p.client_id,
      money: projectMoney({ billing_type: p.billing_type, type: p.type, budget_amount: p.budget_amount, scheduled: p.scheduled_invoices, milestones: p.milestones }),
      last_movement_at: s?.movement?.at ?? null,
      waits_on: s ? waitsOnFromSignals(s.blockers, s.candidate, ownerId) : { who: 'nobody', name: null, since: null },
      open_task_count: p.tasks.length,
      only_finish_left: p.tasks.length > 0 && p.tasks.every((t) => isFinishStep(t.title, t.tags)),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------------------------------

const TASK_SELECT = {
  id: true,
  title: true,
  description: true,
  status: true,
  tags: true,
  source: true,
  source_ref: true,
  created_at: true,
  created_by_id: true,
  client_id: true,
  project_id: true,
  site_id: true,
  estimated_minutes: true,
  energy_estimate: true,
  mystery_factor: true,
  battery_impact: true,
  hard_due_at: true,
  hard_due_source: true,
  client: { select: { id: true, name: true } },
  project: { select: { id: true, type: true, status: true, name: true } },
  requested_by_contact: { select: { id: true, name: true, email: true } },
  blocked_by: BLOCKER_FINISH_SELECT,
  blocking: {
    where: { is_deleted: false, status: { notIn: CLOSED_STATUSES as never } },
    select: { id: true, assignee_id: true, assignee: { select: { id: true, name: true } }, client: { select: { name: true } } },
  },
  questions: { where: { state: 'open' as const }, select: { id: true } },
} as const;

/** Mike's ready tasks, by the filters of checkin.py `ready_for_mike`. */
async function loadReadyTasks(db: PrismaClient, ownerId: string, now: Date) {
  return db.task.findMany({
    where: {
      assignee_id: ownerId,
      is_deleted: false,
      OR: [
        { status: { in: [...READY_STATUSES] } },
        // A task in review is his when he is its reviewer and it is not staged for a client's yes (that waits on them).
        { status: 'review', staging_preview_url: null, OR: [{ reviewer_id: ownerId }, { reviewer_id: null }] },
      ],
      AND: [
        noOpenBlockerWhere,
        { blocked_by_questions: { none: { state: 'open' } } },
        { OR: [{ project_id: null }, { project: { status: { notIn: [...HIDDEN_PROJECT_STATUSES] } } }] },
        notActivelyWaitingWhere(now),
        // A client proposal waiting for his yes is counted in the Triage pile item, not listed on its own.
        { NOT: clientProposalWhere() },
      ],
    },
    select: TASK_SELECT,
    orderBy: { created_at: 'asc' },
  });
}

type TaskRow = Awaited<ReturnType<typeof loadReadyTasks>>[number];

/** Who waits on Mike for this task, if anyone. */
function taskPerson(t: TaskRow, ownerId: string): PoolPerson | null {
  if (t.requested_by_contact) {
    return { key: `contact:${t.requested_by_contact.id}`, name: t.requested_by_contact.name || t.requested_by_contact.email, type: 'contact' };
  }
  const staff = t.blocking.find((b) => b.assignee_id && b.assignee_id !== ownerId && !isBot(b.assignee_id));
  if (staff?.assignee) return { key: `staff:${staff.assignee.id}`, name: staff.assignee.name, type: 'staff' };
  const agent = t.blocking.find((b) => isBot(b.assignee_id));
  if (agent?.assignee) return { key: `agent:${agent.assignee.id}`, name: agent.assignee.name, type: 'agent' };
  const clientAsked = t.source === 'email' || t.source === 'portal' || t.tags.includes('client-reply');
  if (clientAsked && t.client && !INTERNAL_CLIENT_RE.test(t.client.name)) {
    return { key: `client:${t.client.id}`, name: t.client.name, type: 'contact' };
  }
  return null;
}

/**
 * The email behind a task Mike was handed (a drafted reply waiting on him). A task the email pipeline made ranks as the email
 * itself would have as a thread: by how long the sender has waited since writing, and as a lead when the mail asked for new
 * paid work (Mike, 2026-12-15, task e5780db3).
 */
export interface TaskEmail {
  received_at: Date;
  intent: string | null;
  from_email: string;
  from_name: string | null;
  subject?: string | null;
  gist?: string | null;
}

function taskItem(t: TaskRow, ownerId: string, learned: number | null, missingAnswer: string | null, email: TaskEmail | null = null): PoolItem {
  const energy = calculateEstimatedMinutes(t.energy_estimate, t.mystery_factor, t.battery_impact);
  const { minutes, basis } = minutesOf(t.estimated_minutes, energy, learned);
  const description = toPlainText(t.description);
  let person = taskPerson(t, ownerId);
  const ready = readySince(t.created_at, t.blocked_by);
  const existingClient = !!t.client && !INTERNAL_CLIENT_RE.test(t.client.name);
  const pitchText = email ? `${email.subject ?? ''} ${email.gist ?? ''} ${t.title}` : '';
  const pitch = !!email && !existingClient && isPitch(pitchText);
  const lead = !!email && email.intent === 'sales' && !pitch;
  if (email && (!person || person.type === 'contact')) {
    const addr = email.from_email.toLowerCase();
    const key = person?.key ?? `email:${addr}`;
    person = { key, name: person?.name ?? (email.from_name || addr), type: lead ? 'lead' : 'contact' };
  }
  // The sender's clock starts when the mail arrived, not when the task was made from it.
  const waitingSince = email ? (ready && ready < email.received_at ? ready : email.received_at) : ready ?? t.created_at;
  return {
    ref: `task:${t.id}`,
    source: 'task',
    title: t.title,
    client_id: t.client_id,
    project_id: t.project_id,
    site_id: t.site_id,
    person,
    waiting_since: person ? iso(waitingSince) : null,
    created_at: t.created_at.toISOString(),
    due: t.hard_due_at ? { at: t.hard_due_at.toISOString(), outside: true, source: t.hard_due_source ?? 'hard due date' } : null,
    minutes,
    minutes_basis: basis,
    ask_kind: askKindOf(t.title),
    tags: t.tags,
    facts: {
      status: t.status,
      task_source: t.source,
      client_name: (pitch ? pitchVenture(pitchText) : null) ?? t.client?.name ?? null,
      project_type: t.project?.type ?? null,
      project_status: t.project?.status ?? null,
      project_name: t.project?.name ?? null,
      internal: t.project?.type === 'internal' || (t.client ? INTERNAL_CLIENT_RE.test(t.client.name) : false),
      created_by_agent: isBot(t.created_by_id),
      requested_by_contact: !!t.requested_by_contact,
      blocking_open: t.blocking.length,
      blocking_staff: t.blocking.some((b) => b.assignee_id && b.assignee_id !== ownerId && !isBot(b.assignee_id)),
      blocking_agent: t.blocking.some((b) => isBot(b.assignee_id)),
      // A blocked task with a client other than Indelible: internal work that clears a client project (spec 7.2, internal_clears).
      blocking_client: t.blocking.some((b) => !!b.client && !INTERNAL_CLIENT_RE.test(b.client.name)),
      open_question: t.questions.length > 0,
      placeholder: PLACEHOLDER_RE.test(description),
      missing_answer: missingAnswer,
      named_action: namedAction(t.description),
      ready_since: iso(ready),
      ...(email ? { lead, from_email: email.from_email.toLowerCase(), existing_client: existingClient, ...(pitch ? { pitch: true } : {}) } : {}),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The loader
// ---------------------------------------------------------------------------------------------------------------------

export interface LoadPoolOptions {
  /** Projects to read facts for even when Mike has no item in them (GET /api/priority/lines?project_id=). */
  projectIds?: string[];
  /** Mike's zone; read from his preference when absent. */
  timezone?: string;
}

/**
 * Every item that can need Mike, as of `now`, with the live facts of every project they sit in (spec 5 and 6.2). Read only.
 */
export async function loadPool(db: PrismaClient, ownerId: string, now: Date, opts: LoadPoolOptions = {}): Promise<Pool> {
  const timezone = opts.timezone ?? (await resolveUserTimezone(ownerId));
  const today = getZonedDateString(now, timezone);
  const { start: dayStart, end: dayEnd } = zonedDayBounds(now, timezone);

  const [tasks, questions, threadsRaw, incidents, todaysEvents, adminEvents, triageCount] = await Promise.all([
    loadReadyTasks(db, ownerId, now),
    db.taskQuestion.findMany({
      where: {
        state: 'open',
        asked_of_contact_id: null,
        OR: [
          { task: { is_deleted: false, status: { not: 'triage' }, OR: [{ project_id: null }, { project: { status: { notIn: [...HIDDEN_PROJECT_STATUSES] } } }] } },
          { task_id: null, project: { is_deleted: false, status: { notIn: [...HIDDEN_PROJECT_STATUSES] } } },
        ],
      },
      select: {
        id: true,
        question: true,
        options: true,
        created_at: true,
        asked_by_user_id: true,
        asked_by_lane: true,
        held_for_chat_at: true,
        task: { select: { id: true, project_id: true, client_id: true, site_id: true, client: { select: { name: true } } } },
        project: { select: { id: true, client_id: true, client: { select: { name: true } } } },
      },
      orderBy: { created_at: 'asc' },
    }),
    loadThreads(db),
    loadSiteIncidents(db, ownerId, now),
    db.calendarEvent.findMany({
      where: { starts_at: { gte: now, lt: dayEnd }, ends_at: { gt: dayStart }, all_day: false },
      select: { id: true, event_id: true, title: true, starts_at: true, attendees: true },
      orderBy: { starts_at: 'asc' },
    }),
    db.calendarEvent.findMany({
      where: { starts_at: { gte: dayStart, lte: new Date(now.getTime() + ADMIN_DAY_LOOKAHEAD_DAYS * 86_400_000) }, title: { contains: 'admin day', mode: 'insensitive' } },
      select: { title: true, starts_at: true },
    }),
    countTriage(db),
  ]);

  const items: PoolItem[] = [];

  // Tasks ---------------------------------------------------------------------------------------------------------------
  const adminDay = nextAdminDay(adminEvents.filter((e) => ADMIN_DAY_TITLE_RE.test(e.title)), now, timezone);
  let held = 0;
  const listed = tasks.filter((t) => {
    if (heldForAdminDay(t.tags, t.hard_due_at, adminDay, timezone)) {
      held += 1;
      return false;
    }
    return true;
  });
  const taskIds = listed.map((t) => t.id);
  const [learnedRows, missingRows] = await Promise.all([
    taskIds.length
      ? db.homeItemState.findMany({ where: { user_id: ownerId, item_key: { in: taskIds.map((id) => `task:${id}`) }, effort_minutes: { not: null } }, select: { item_key: true, effort_minutes: true } })
      : Promise.resolve([]),
    listed.some((t) => t.tags.includes('draft-incomplete'))
      ? db.comment.findMany({
          where: { task_id: { in: listed.filter((t) => t.tags.includes('draft-incomplete')).map((t) => t.id) }, is_deleted: false, user_id: { in: [...BOT_USER_IDS] } },
          select: { task_id: true, content: true, created_at: true },
          orderBy: { created_at: 'desc' },
        })
      : Promise.resolve([]),
  ]);
  const learned = new Map(learnedRows.map((r) => [r.item_key, r.effort_minutes]));
  const missing = new Map<string, string>();
  for (const c of missingRows) {
    if (missing.has(c.task_id)) continue;
    const firstLine = c.content.split('\n')[0].replace(/\s*~\s*(Bast|Dox)\s*$/i, '').trim();
    if (MISSING_ANSWER_RE.test(firstLine)) missing.set(c.task_id, firstLine);
  }
  const emailRefs = [...new Set(listed.filter((t) => t.source === 'email' && t.source_ref).map((t) => t.source_ref as string))];
  const emailRows = emailRefs.length
    ? await db.emailAsk.findMany({ where: { message_id: { in: emailRefs } }, select: { message_id: true, received_at: true, intent: true, from_email: true, from_name: true, subject: true, gist: true } })
    : [];
  const emailByRef = new Map<string, TaskEmail>(emailRows.map((r) => [r.message_id, r]));
  for (const t of listed) {
    const email = t.source === 'email' && t.source_ref ? emailByRef.get(t.source_ref) ?? null : null;
    items.push(taskItem(t, ownerId, learned.get(`task:${t.id}`) ?? null, missing.get(t.id) ?? null, email));
  }

  // Questions -----------------------------------------------------------------------------------------------------------
  const askerIds = [...new Set(questions.map((q) => q.asked_by_user_id).filter((v): v is string => !!v))];
  const askers = askerIds.length ? await db.user.findMany({ where: { id: { in: askerIds } }, select: { id: true, name: true } }) : [];
  const askerName = new Map(askers.map((u) => [u.id, u.name]));
  for (const q of questions) {
    const projectId = q.task?.project_id ?? q.project?.id ?? null;
    const clientId = q.task?.client_id ?? q.project?.client_id ?? null;
    let person: PoolPerson | null = null;
    if (q.asked_by_user_id && q.asked_by_user_id !== ownerId) {
      const name = askerName.get(q.asked_by_user_id) ?? 'Someone';
      person = isBot(q.asked_by_user_id) ? { key: `agent:${q.asked_by_user_id}`, name, type: 'agent' } : { key: `staff:${q.asked_by_user_id}`, name, type: 'staff' };
    } else if (q.asked_by_lane) {
      person = { key: `agent:${q.asked_by_lane}`, name: q.asked_by_lane === 'dox' ? 'Dox' : 'Bast', type: 'agent' };
    }
    const hasOptions = Array.isArray(q.options) && q.options.length > 0;
    items.push({
      ref: `question:${q.id}`,
      source: 'question',
      title: q.question,
      client_id: clientId,
      project_id: projectId,
      site_id: q.task?.site_id ?? null,
      person,
      waiting_since: person ? q.created_at.toISOString() : null,
      created_at: q.created_at.toISOString(),
      due: null,
      minutes: QUESTION_MINUTES,
      minutes_basis: 'default',
      ask_kind: hasOptions ? 'decide' : 'answer',
      tags: [],
      facts: {
        asked_by_lane: q.asked_by_lane,
        asked_by_agent: person?.type === 'agent',
        held_for_chat: !!q.held_for_chat_at,
        client_name: q.task?.client?.name ?? q.project?.client?.name ?? null,
      },
    });
  }

  // Threads owed his reply ----------------------------------------------------------------------------------------------
  const guard = await handledAskIds(
    db,
    threadsRaw.flatMap((t) => t.asks).map((a) => ({ id: a.id, conversation_key: a.conversation_key ?? null, rfc_message_id: a.rfc_message_id ?? null, message_id: a.message_id })),
  );
  const threads = threadsRaw
    .map((t) => ({ ...t, asks: t.asks.filter((a) => !guard.ids.has(a.id) && a.disposition !== 'fyi' && a.disposition !== 'meeting') }))
    .filter((t) => t.asks.length > 0 && threadStatus(t, now) === 'show');
  const linkedTaskIds = [...new Set(threads.flatMap((t) => t.asks.map((a) => a.task_id)).filter((v): v is string => !!v))];
  const senders = [...new Set(threads.map((t) => t.asks[0].from_email.toLowerCase()))];
  const [linkedTasks, contacts] = await Promise.all([
    linkedTaskIds.length ? db.task.findMany({ where: { id: { in: linkedTaskIds } }, select: { id: true, project_id: true } }) : Promise.resolve([]),
    senders.length
      ? db.clientContact.findMany({ where: { email: { in: senders, mode: 'insensitive' }, is_deleted: false }, select: { id: true, name: true, email: true, client_id: true } })
      : Promise.resolve([]),
  ]);
  const taskProject = new Map(linkedTasks.map((t) => [t.id, t.project_id]));
  const contactByEmail = new Map(contacts.map((c) => [c.email.toLowerCase(), c]));
  for (const t of threads) {
    const newest = t.asks[0];
    const oldestAsk = t.asks[t.asks.length - 1];
    const email = newest.from_email.toLowerCase();
    const contact = contactByEmail.get(email);
    const name = contact?.name || newest.from_name || email;
    const client = t.asks.find((a) => a.client)?.client ?? null;
    const existingClient = !!(client?.id ?? contact?.client_id);
    const pitchText = t.asks.map((a) => `${a.subject} ${a.gist ?? ''}`).join(' ');
    const pitch = !existingClient && isPitch(pitchText);
    const lead = t.asks.some((a) => a.intent === 'sales') && !pitch;
    const projectId = t.asks.find((a) => a.project)?.project?.id ?? t.asks.map((a) => (a.task_id ? taskProject.get(a.task_id) : null)).find((p) => !!p) ?? null;
    items.push({
      ref: threadKey(t.account, t.thread_id),
      source: 'thread',
      title: `Reply to ${name}: ${newest.subject}`,
      client_id: client?.id ?? contact?.client_id ?? null,
      project_id: projectId,
      site_id: null,
      person: contact ? { key: `contact:${contact.id}`, name, type: lead ? 'lead' : 'contact' } : { key: `email:${email}`, name, type: lead ? 'lead' : 'contact' },
      waiting_since: oldestAsk.received_at.toISOString(),
      created_at: oldestAsk.received_at.toISOString(),
      due: null,
      minutes: THREAD_MINUTES,
      minutes_basis: 'default',
      ask_kind: 'answer',
      tags: [],
      facts: {
        intent: newest.intent,
        lead,
        existing_client: existingClient,
        ...(pitch ? { pitch: true } : {}),
        has_draft: t.asks.some((a) => !!a.draft_url),
        client_name: (pitch ? pitchVenture(pitchText) : null) ?? client?.name ?? null,
        from_email: email,
        asks: t.asks.length,
      },
    });
  }

  // Site incidents ------------------------------------------------------------------------------------------------------
  for (const inc of incidents) {
    if (inc.closed_at) continue;
    items.push({
      ref: `site:${inc.site_id}`,
      source: 'site_incident',
      title: `${inc.domain} is down`,
      client_id: inc.client_id,
      project_id: null,
      site_id: inc.site_id,
      person: null,
      waiting_since: null,
      created_at: inc.started_at.toISOString(),
      due: null,
      minutes: INCIDENT_MINUTES,
      minutes_basis: 'default',
      ask_kind: 'do',
      tags: [],
      facts: { incident: true, incident_source: inc.source, client_name: inc.client_name, last_check_up: inc.last_check_up },
    });
  }

  // Meetings today with someone outside: a prep item each (spec 8.4) -------------------------------------------------------
  const outsideEmails = new Set<string>();
  for (const e of todaysEvents) for (const a of attendeesOf(e.attendees)) if (a.email && !a.self && !isOwnDomain(domainOf(a.email))) outsideEmails.add(a.email.toLowerCase());
  const meetingContacts = outsideEmails.size
    ? await db.clientContact.findMany({ where: { email: { in: [...outsideEmails], mode: 'insensitive' }, is_deleted: false }, select: { email: true, client_id: true, client: { select: { name: true } } } })
    : [];
  const clientOfEmail = new Map(meetingContacts.map((c) => [c.email.toLowerCase(), { id: c.client_id, name: c.client.name }]));
  for (const e of todaysEvents) {
    const outside = attendeesOf(e.attendees).filter((a) => a.email && !a.self && !isOwnDomain(domainOf(a.email)));
    if (outside.length === 0) continue;
    const client = outside.map((a) => clientOfEmail.get(a.email!.toLowerCase())).find((c) => !!c) ?? null;
    const who = client?.name ?? outside[0].display_name ?? outside[0].email!;
    items.push({
      ref: noteRef(`meeting:${e.event_id}`),
      source: 'meeting',
      title: `Refresh before the ${hourWords(e.starts_at, timezone)} with ${who}`,
      client_id: client?.id ?? null,
      project_id: null,
      site_id: null,
      person: null,
      waiting_since: null,
      created_at: now.toISOString(),
      due: null,
      minutes: MEETING_PREP_MINUTES,
      minutes_basis: 'default',
      ask_kind: 'read',
      tags: [],
      facts: { event_id: e.event_id, meeting_starts_at: e.starts_at.toISOString(), meeting_title: e.title, client_meeting: !!client, client_name: client?.name ?? null },
    });
  }

  // The Triage pile, as one item -------------------------------------------------------------------------------------------
  if (triageCount > 0) {
    items.push({
      ref: noteRef(`triage:${today}`),
      source: 'task',
      title: 'Look over the Triage pile',
      client_id: null,
      project_id: null,
      site_id: null,
      person: null,
      waiting_since: null,
      created_at: now.toISOString(),
      due: null,
      minutes: TRIAGE_MINUTES,
      minutes_basis: 'default',
      ask_kind: 'decide',
      tags: [],
      facts: { triage: true, triage_count: triageCount, internal: true },
    });
  }

  // Money an item outside a project chases (spec 6.2) ------------------------------------------------------------------------
  const chasing = items.filter((i) => !i.project_id && i.client_id);
  const item_money: Record<string, PoolItemMoney> = {};
  if (chasing.length > 0) {
    const invoices = await db.clientInvoice.findMany({
      where: { client_id: { in: [...new Set(chasing.map((i) => i.client_id!))] }, status: { in: UNPAID_INVOICE_STATUSES }, balance: { gt: 0 } },
      select: { id: true, client_id: true, doc_number: true, balance: true },
    });
    const byClient = new Map<string, typeof invoices>();
    for (const inv of invoices) byClient.set(inv.client_id, [...(byClient.get(inv.client_id) ?? []), inv]);
    for (const i of chasing) {
      const list = byClient.get(i.client_id!) ?? [];
      const named = list.find((inv) => inv.doc_number && new RegExp(`\\b${inv.doc_number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(i.title));
      const only = !named && list.length === 1 && CHASE_TITLE_RE.test(i.title) ? list[0] : null;
      const inv = named ?? only;
      const amount = inv ? num(inv.balance) : null;
      if (inv && amount !== null) item_money[i.ref] = { amount, invoice_id: inv.id };
    }
  }

  // Projects --------------------------------------------------------------------------------------------------------------
  const projectIds = [...new Set([...items.map((i) => i.project_id).filter((v): v is string => !!v), ...(opts.projectIds ?? [])])];
  const projects = await loadProjects(db, projectIds, ownerId, now);

  return { owner_id: ownerId, checked_at: now.toISOString(), items, projects, item_money, held_for_admin_day: held };
}
