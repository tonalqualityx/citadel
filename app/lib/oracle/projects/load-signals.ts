/**
 * The project signals GET /api/oracle/projects reads (moved here from the route unchanged, task 74d489ab, so the priority
 * project line reads the same facts): for each project, its tasks shaped for the blocker classifier, its last movement,
 * its next-step candidate and its blockers. The route's own notes on each query (HIGH-2, MEDIUM-5, MEDIUM-6, C1 to C5)
 * stay with the code below.
 *
 * `ids` scopes every query to those projects. By default only in-progress contracted projects (type project) load, as the
 * Oracle tab always did; `anyKind` drops that filter so a caller can read internal or retainer projects by id too.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { MIKE_USER_ID, BOT_USER_IDS } from './gate-constants';
import {
  classifyProjectBlockers,
  type Blocker,
  type BlockerTask,
  type BlockerEmail,
  type BlockerApprovalRequest,
  type BlockerCalendarEvent,
  type ClassifyProjectBlockersInput,
} from './blockers';
import { lastMovement, type LastMovementInput, type Movement } from './movement';
import { sessionAskSince } from '@/lib/oracle/session-ask-since';
import { findNextStepCandidate, type NextStepCandidateTask } from './next-step-candidate';

const MEETING_RISK_WINDOW_DAYS = 3;

type ChangesJson = { status?: { from?: string; to?: string } } | null | undefined;

function statusToFromChanges(changes: unknown): string | null {
  const c = changes as ChangesJson;
  return c?.status?.to ?? null;
}

/** What every caller reads of a project. */
const BASE_PROJECT_SELECT = {
  id: true,
  name: true,
  client: { select: { id: true, name: true } },
  status: true,
  stale_muted_until: true,
} satisfies Prisma.ProjectSelect;

/** The Oracle tab also reads the stored next step and the email summary (the priority line never does: spec 6.2). */
const ORACLE_PROJECT_SELECT = {
  ...BASE_PROJECT_SELECT,
  next_step_text: true,
  next_step_owner: { select: { id: true, name: true } },
  next_step_owner_label: true,
  next_step_source: true,
  next_step_at: true,
  next_step_refresh_requested_at: true,
  // Phase 4: the drawer's Email summary section needs the running summary text
  // and when it was last written — the write route already stamps both.
  email_summary: true,
  email_summary_at: true,
} satisfies Prisma.ProjectSelect;

export type BaseSignalProject = Prisma.ProjectGetPayload<{ select: typeof BASE_PROJECT_SELECT }>;
export type SignalProject = Prisma.ProjectGetPayload<{ select: typeof ORACLE_PROJECT_SELECT }>;

export interface DismissalRow {
  id: string;
  kind: string;
  source_id: string;
  source_marker: string | null;
  note: string | null;
  dismissed_at: Date;
  dismissed_by: { id: string; name: string } | null;
}

export interface ProjectSignals<P extends BaseSignalProject = SignalProject> {
  project: P;
  movement_input: LastMovementInput;
  movement: Movement | null;
  candidate: ReturnType<typeof findNextStepCandidate>;
  classify_input: ClassifyProjectBlockersInput;
  blockers: Blocker[];
  emails: BlockerEmail[];
  dismissals: DismissalRow[];
}

export interface LoadProjectSignalsOptions {
  ids?: string[] | null;
  anyKind?: boolean;
}

/** The Oracle tab's read: every signal plus the stored next step and email summary. */
export function loadProjectSignals(db: PrismaClient, now: Date, opts: LoadProjectSignalsOptions = {}): Promise<ProjectSignals[]> {
  return loadSignals<SignalProject>(db, now, opts, ORACLE_PROJECT_SELECT);
}

/** The same signals without any stored next step or summary (the priority project line, spec 6.2). */
export function loadProjectSignalsWithoutNextStep(
  db: PrismaClient,
  now: Date,
  opts: LoadProjectSignalsOptions = {}
): Promise<ProjectSignals<BaseSignalProject>[]> {
  return loadSignals<BaseSignalProject>(db, now, opts, BASE_PROJECT_SELECT);
}

async function loadSignals<P extends BaseSignalProject>(
  db: PrismaClient,
  now: Date,
  opts: LoadProjectSignalsOptions,
  select: Prisma.ProjectSelect
): Promise<ProjectSignals<P>[]> {
  const requestedIds = opts.ids ?? null;
  if (requestedIds && requestedIds.length === 0) return [];
  const meetingWindowEnd = new Date(now.getTime() + MEETING_RISK_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  // MEDIUM-6: bounds the mention-scan comment query (see the module doc comment).
  const mentionLookback = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

  // Only in-progress CONTRACTED projects — quote/queue/retainer/internal/done/
  // suspended/cancelled projects never show up here, unless the caller asked for any kind by id.
  const projects = (await db.project.findMany({
    where:
      opts.anyKind && requestedIds
        ? { id: { in: requestedIds }, is_deleted: false }
        : {
            type: 'project',
            status: 'in_progress',
            is_deleted: false,
            ...(requestedIds ? { id: { in: requestedIds } } : {}),
          },
    select,
    orderBy: { name: 'asc' },
  })) as unknown as P[];

  if (projects.length === 0) return [];
  const projectIds = projects.map((p) => p.id);
  const clientIds = Array.from(new Set(projects.map((p) => p.client.id)));

  const tasks = await db.task.findMany({
    where: { project_id: { in: projectIds }, is_deleted: false },
    select: {
      id: true,
      title: true,
      status: true,
      tags: true,
      needs_review: true,
      approved: true,
      assignee_id: true,
      assignee: { select: { id: true, name: true } },
      sop: { select: { title: true } },
      updated_at: true,
      created_at: true,
      project_id: true,
      sort_order: true,
      project_phase: { select: { sort_order: true } },
      blocked_by: { select: { id: true } },
      // MEDIUM-3: re-homing — the pick-to-arc dialogs need to know when a task is
      // ALREADY in a different arc before offering to attach it to a new/existing one.
      arc: { select: { id: true, name: true } },
    },
  });
  const taskIds = tasks.map((t) => t.id);
  const taskProjectId = new Map(tasks.map((t) => [t.id, t.project_id]));

  const COMMENT_SELECT = {
    id: true,
    task_id: true,
    user_id: true,
    user: { select: { id: true, name: true } },
    content: true,
    mentioned_user_ids: true,
    created_at: true,
  } as const;

  interface LastCommentRow {
    id: string;
    task_id: string;
    user_id: string;
    user_name: string;
    content: string;
    mentioned_user_ids: string[];
    created_at: Date;
  }

  // C2 fix (Phase 2 carry-over): the previous version of this query used Prisma's
  // `distinct: ['task_id']` and claimed in a comment that it ran as a Postgres
  // DISTINCT ON. It doesn't — Prisma Client's `distinct` is applied CLIENT-SIDE (it
  // fetches every matching row from the database, then reduces in the query engine),
  // confirmed by capturing the actual SQL Prisma issued. For a project with a lot of
  // comment history that's an unbounded fetch masquerading as a bounded one. This is
  // now a REAL `SELECT DISTINCT ON (task_id)` via `$queryRaw` — feeds
  // decision/clarification/review (task.last_comment). It no longer doubles as the
  // movement comment source; see C3 below (humanMovementComments) for why
  // per-task-latest was itself a bug for movement specifically.
  // MEDIUM-2 fix (verification pass): the WHERE clause used to cast the COLUMN
  // (`c.task_id::text IN (${Prisma.join(taskIds)})`), which defeats `comments`'
  // btree index on `task_id` (a `text` cast on every row forces a sequential scan
  // instead of an index lookup). Fixed by casting the PARAMETER instead —
  // `c.task_id = ANY(${taskIds}::uuid[])` — so `task_id` itself is compared
  // uuid-to-uuid and the index is usable. Verified with `EXPLAIN` under
  // `SET enable_seqscan=off` against the local DB (see the plan's Phase 3 gates).
  const lastComments: LastCommentRow[] = taskIds.length
    ? await db.$queryRaw<LastCommentRow[]>(Prisma.sql`
        SELECT DISTINCT ON (c.task_id)
          c.id, c.task_id, c.user_id, u.name AS user_name, c.content,
          c.mentioned_user_ids, c.created_at
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.task_id = ANY(${taskIds}::uuid[]) AND c.is_deleted = false
        ORDER BY c.task_id, c.created_at DESC
      `)
    : [];
  const lastCommentByTask = new Map<string, LastCommentRow>();
  for (const c of lastComments) {
    lastCommentByTask.set(c.task_id, c);
  }

  // MEDIUM-6, query 2 of 2: comments from the last 90 days that either mention Mike or
  // are authored by Mike — the only rows the mention scan needs (a candidate mention,
  // or a possible "Mike already replied" row for the later-reply check). A mention
  // itself must be within this window to be considered at all; any Mike reply to it is
  // necessarily even more recent, so it's covered by the same window.
  const mentionWindowComments = taskIds.length
    ? await db.comment.findMany({
        where: {
          task_id: { in: taskIds },
          is_deleted: false,
          created_at: { gte: mentionLookback },
          OR: [{ mentioned_user_ids: { has: MIKE_USER_ID } }, { user_id: MIKE_USER_ID }],
        },
        select: COMMENT_SELECT,
        orderBy: { created_at: 'asc' },
      })
    : [];

  // O(n) latest-Mike-reply-per-task map, replacing the old O(n^2) `.some()` scan.
  const latestMikeReplyAtByTask = new Map<string, Date>();
  for (const c of mentionWindowComments) {
    if (c.user_id !== MIKE_USER_ID) continue;
    const prev = latestMikeReplyAtByTask.get(c.task_id);
    if (!prev || c.created_at > prev) latestMikeReplyAtByTask.set(c.task_id, c.created_at);
  }

  // Mentions of Mike with no LATER reply by Mike on the same task.
  const mentionsByProject = new Map<string, ClassifyProjectBlockersInput['mentions']>();
  for (const c of mentionWindowComments) {
    if (!c.mentioned_user_ids.includes(MIKE_USER_ID)) continue;
    if (c.user_id === MIKE_USER_ID) continue;
    if (!c.user) continue; // a client's portal message (no staff author) is not a team mention
    const latestReply = latestMikeReplyAtByTask.get(c.task_id);
    if (latestReply && latestReply > c.created_at) continue;
    const projectId = taskProjectId.get(c.task_id);
    if (!projectId) continue;
    const list = mentionsByProject.get(projectId) ?? [];
    list.push({
      id: c.id,
      task_id: c.task_id,
      author: { id: c.user.id, name: c.user.name },
      created_at: c.created_at.toISOString(),
      excerpt: c.content.slice(0, 280),
    });
    mentionsByProject.set(projectId, list);
  }

  const timeEntries = await db.timeEntry.findMany({
    where: {
      is_deleted: false,
      OR: [
        { project_id: { in: projectIds } },
        { task_id: { in: taskIds.length ? taskIds : ['__none__'] } },
      ],
    },
    select: {
      project_id: true,
      task_id: true,
      user_id: true,
      user: { select: { name: true } },
      started_at: true,
    },
  });
  const timeEntriesByProject = new Map<string, typeof timeEntries>();
  for (const te of timeEntries) {
    const projectId = te.project_id ?? (te.task_id ? taskProjectId.get(te.task_id) : null);
    if (!projectId) continue;
    const list = timeEntriesByProject.get(projectId) ?? [];
    list.push(te);
    timeEntriesByProject.set(projectId, list);
  }

  const activityLog = await db.activityLog.findMany({
    // HIGH-2: no date lookback (see the module doc comment) — bounded only by entity
    // membership in this fixed, small project/task set.
    where: {
      OR: [
        { entity_type: 'task', entity_id: { in: taskIds.length ? taskIds : ['__none__'] } },
        { entity_type: 'project', entity_id: { in: projectIds } },
      ],
    },
    select: {
      id: true,
      user_id: true,
      user: { select: { name: true } },
      action: true,
      entity_type: true,
      entity_id: true,
      created_at: true,
      changes: true,
    },
  });
  const activityLogByProject = new Map<string, typeof activityLog>();
  for (const log of activityLog) {
    const projectId =
      log.entity_type === 'project' ? log.entity_id : taskProjectId.get(log.entity_id);
    if (!projectId) continue;
    const list = activityLogByProject.get(projectId) ?? [];
    list.push(log);
    activityLogByProject.set(projectId, list);
  }

  // C3 fix (Phase 2 carry-over, verifier LOW-C): movement used to be fed from
  // lastComments (one row per task, the newest only). That hides a real human comment
  // the instant a LATER Bast comment lands on the same task — the human's actual
  // movement never reaches lastMovement() at all. Movement now gets its own query:
  // every comment by a non-bot user on the project's tasks in the last 90 days, not
  // just the newest-per-task. C5: this reuses the same 90-day window as the mention
  // scan (mentionLookback) — documented on GET /api/oracle/projects in the registry.
  const humanMovementComments = taskIds.length
    ? await db.comment.findMany({
        where: {
          task_id: { in: taskIds },
          is_deleted: false,
          created_at: { gte: mentionLookback },
          user_id: { notIn: [...BOT_USER_IDS] },
        },
        select: COMMENT_SELECT,
        orderBy: { created_at: 'asc' },
      })
    : [];
  const humanCommentsByProject = new Map<string, typeof humanMovementComments>();
  for (const c of humanMovementComments) {
    const projectId = taskProjectId.get(c.task_id);
    if (!projectId) continue;
    const list = humanCommentsByProject.get(projectId) ?? [];
    list.push(c);
    humanCommentsByProject.set(projectId, list);
  }

  const emails = await db.emailAsk.findMany({
    where: { project_id: { in: projectIds } },
    select: {
      id: true,
      project_id: true,
      from_name: true,
      from_email: true,
      subject: true,
      gist: true,
      received_at: true,
      state: true,
      deep_link: true,
    },
  });
  const emailsByProject = new Map<string, BlockerEmail[]>();
  for (const e of emails) {
    if (!e.project_id) continue;
    const list = emailsByProject.get(e.project_id) ?? [];
    list.push({
      id: e.id,
      from: e.from_name ? `${e.from_name} <${e.from_email}>` : e.from_email,
      subject: e.subject,
      gist: e.gist,
      received_at: e.received_at.toISOString(),
      // Judgment call (see module doc comment): this schema tracks no outbound-reply
      // record on EmailAsk, so `replied` is state !== 'open' only.
      replied: e.state !== 'open',
      deep_link: e.deep_link, // LOW-8: the actual Gmail link, used as the blocker's source.url
    });
    emailsByProject.set(e.project_id, list);
  }

  const approvalRequests = await db.approvalRequest.findMany({
    where: { project_id: { in: projectIds } },
    select: {
      id: true,
      project_id: true,
      task_id: true,
      status: true,
      kind: true,
      sent_at: true,
      chase_after_days: true,
      replied_at: true,
      created_at: true,
      send_attempt_at: true,
      to_email: true,
      contact: { select: { id: true, name: true, email: true } },
    },
  });
  const approvalRequestsByProject = new Map<string, BlockerApprovalRequest[]>();
  for (const ar of approvalRequests) {
    const list = approvalRequestsByProject.get(ar.project_id) ?? [];
    list.push({
      id: ar.id,
      task_id: ar.task_id,
      status: ar.status,
      kind: ar.kind, // spec polish (2026-09-04) — a 'chase' row never becomes its own blocker
      sent_at: ar.sent_at ? ar.sent_at.toISOString() : null,
      chase_after_days: ar.chase_after_days,
      replied_at: ar.replied_at ? ar.replied_at.toISOString() : null,
      created_at: ar.created_at.toISOString(), // MEDIUM-7: the `since` fallback that actually ages
      send_attempt_at: ar.send_attempt_at ? ar.send_attempt_at.toISOString() : null,
      to_email: ar.to_email,
      contact: ar.contact
        ? { id: ar.contact.id, name: ar.contact.name ?? 'the client', email: ar.contact.email }
        : null,
    });
    approvalRequestsByProject.set(ar.project_id, list);
  }

  // Phase 5 — id/note/dismissed_by are carried through ONLY so ProjectDrawer's
  // "Dismissed items" section (list + Undo) can render/act on each row; the pure
  // classifier below (classifyProjectBlockers's isDismissed) only ever reads
  // kind/source_id/source_marker, same as before this phase.
  const dismissals = await db.blockerDismissal.findMany({
    where: { project_id: { in: projectIds } },
    select: {
      id: true,
      project_id: true,
      kind: true,
      source_id: true,
      source_marker: true,
      note: true,
      dismissed_at: true,
      dismissed_by: { select: { id: true, name: true } },
    },
    orderBy: { dismissed_at: 'desc' },
  });
  const dismissalsByProject = new Map<string, typeof dismissals>();
  for (const d of dismissals) {
    const list = dismissalsByProject.get(d.project_id) ?? [];
    list.push(d);
    dismissalsByProject.set(d.project_id, list);
  }

  // Shared by the calendar-event and session-ask fixes below: for a client with
  // EXACTLY ONE in-progress type=project project (among the `projects` this route
  // already loaded), that project is the unambiguous target for anything that only
  // knows the CLIENT, not a specific project. A client with zero or 2+ such projects
  // has no entry here — deliberately: ambiguous never guesses.
  const projectCountByClient = new Map<string, number>();
  for (const p of projects) {
    projectCountByClient.set(p.client.id, (projectCountByClient.get(p.client.id) ?? 0) + 1);
  }
  const soleProjectByClient = new Map<string, string>();
  for (const p of projects) {
    if (projectCountByClient.get(p.client.id) === 1) soleProjectByClient.set(p.client.id, p.id);
  }

  // Calendar events with the client, next 3 days — CalendarEvent has no first-class
  // client relation, so this matches attendee emails against the client's
  // ClientContact rows (case-insensitive). See the module doc comment's judgment call:
  // a matched event attaches ONLY to a client's sole in-progress project.
  const contacts = await db.clientContact.findMany({
    where: { client_id: { in: clientIds }, is_deleted: false },
    select: { client_id: true, email: true },
  });
  const clientIdsByEmail = new Map<string, Set<string>>();
  for (const c of contacts) {
    const email = c.email.toLowerCase();
    const set = clientIdsByEmail.get(email) ?? new Set<string>();
    set.add(c.client_id);
    clientIdsByEmail.set(email, set);
  }

  const upcomingEvents = await db.calendarEvent.findMany({
    where: { starts_at: { gte: now, lte: meetingWindowEnd } },
    select: { id: true, title: true, starts_at: true, attendees: true },
  });
  const calendarEventsByProject = new Map<string, BlockerCalendarEvent[]>();
  for (const event of upcomingEvents) {
    const attendees = Array.isArray(event.attendees)
      ? (event.attendees as Array<{ email?: string }>)
      : [];
    const matchedClientIds = new Set<string>();
    for (const attendee of attendees) {
      if (!attendee.email) continue;
      const clientsForEmail = clientIdsByEmail.get(attendee.email.toLowerCase());
      if (clientsForEmail) clientsForEmail.forEach((id) => matchedClientIds.add(id));
    }
    for (const clientId of matchedClientIds) {
      const soleProjectId = soleProjectByClient.get(clientId);
      if (!soleProjectId) continue; // ambiguous (0 or 2+ eligible projects) — don't guess
      const list = calendarEventsByProject.get(soleProjectId) ?? [];
      list.push({ id: event.id, title: event.title, starts_at: event.starts_at.toISOString() });
      calendarEventsByProject.set(soleProjectId, list);
    }
  }

  // Waiting-on-me session asks. MEDIUM-5: resolution order is (1) the ask's arc's
  // project_id, (2) the ask's task's project_id — structurally unavailable here,
  // OracleSession has no task_id column in this schema, only arc_id (see the module
  // doc comment) — (3) the session's client scope (arc.client_id) via
  // soleProjectByClient above. Fetches arcs matching EITHER a target project_id OR a
  // target client_id so path (3) has the data it needs; mirrors (but does not share
  // a loader with) app/api/waiting-on-me/route.ts's session sweep.
  const projectIdSet = new Set(projectIds);
  const arcs = await db.arc.findMany({
    where: { OR: [{ project_id: { in: projectIds } }, { client_id: { in: clientIds } }] },
    select: { id: true, project_id: true, client_id: true },
  });
  const arcById = new Map(arcs.map((a) => [a.id, a]));
  const arcIds = arcs.map((a) => a.id);
  const sessions = arcIds.length
    ? await db.oracleSession.findMany({
        where: {
          waiting_on: { not: null },
          archived_at: null,
          status: { notIn: ['ended', 'stale'] },
          arc_id: { in: arcIds },
        },
        select: {
          external_id: true,
          waiting_on: true,
          ask_queue: true,
          ask_severity: true,
          last_event_at: true,
          created_at: true,
          waiting_on_since: true,
          arc_id: true,
        },
      })
    : [];
  const sessionAsksByProject = new Map<string, ClassifyProjectBlockersInput['session_asks']>();
  for (const s of sessions) {
    // C1: an ask reaches the Projects tab ONLY when its session declared an arc.
    // The query above already filters to arc_id IN (arcIds), so this is normally
    // unreachable in production — it's here as a documented, tested fail-safe (and to
    // hold if the query above is ever loosened), not dead code to delete.
    if (!s.arc_id) continue;
    const arc = arcById.get(s.arc_id);
    if (!arc) continue;
    const projectId =
      arc.project_id ?? (arc.client_id ? (soleProjectByClient.get(arc.client_id) ?? null) : null);
    if (!projectId || !projectIdSet.has(projectId)) continue; // not one of our in-progress projects
    const list = sessionAsksByProject.get(projectId) ?? [];
    list.push({
      session_external_id: s.external_id,
      queue: s.ask_queue,
      text: s.waiting_on,
      severity: s.ask_severity,
      waiting_since: sessionAskSince(s)?.toISOString() ?? null,
    });
    sessionAsksByProject.set(projectId, list);
  }

  const tasksByProject = new Map<string, typeof tasks>();
  for (const t of tasks) {
    const list = tasksByProject.get(t.project_id!) ?? [];
    list.push(t);
    tasksByProject.set(t.project_id!, list);
  }

  return projects.map((project): ProjectSignals<P> => {
    const projectTasks = tasksByProject.get(project.id) ?? [];

    const blockerTasks: BlockerTask[] = projectTasks.map((t) => {
      const lastComment = lastCommentByTask.get(t.id);
      return {
        id: t.id,
        title: t.title,
        status: t.status,
        tags: t.tags,
        needs_review: t.needs_review,
        approved: t.approved,
        assignee_id: t.assignee_id,
        assignee_name: t.assignee?.name ?? null,
        sop_title: t.sop?.title ?? null,
        updated_at: t.updated_at.toISOString(),
        blocked_by_ids: t.blocked_by.map((b) => b.id),
        phase_sort: t.project_phase?.sort_order ?? 0,
        sort_order: t.sort_order,
        arc: t.arc ? { id: t.arc.id, name: t.arc.name } : null,
        last_comment: lastComment
          ? {
              id: lastComment.id,
              user_id: lastComment.user_id,
              user_name: lastComment.user_name,
              created_at: lastComment.created_at.toISOString(),
              content_excerpt: lastComment.content.slice(0, 280),
            }
          : null,
      };
    });

    const nextStepCandidateTasks: NextStepCandidateTask[] = projectTasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      blocked_by_ids: t.blocked_by.map((b) => b.id),
      phase_sort: t.project_phase?.sort_order ?? 0,
      sort_order: t.sort_order,
      created_at: t.created_at.toISOString(),
      assignee_id: t.assignee_id,
      assignee_name: t.assignee?.name ?? null,
    }));
    const candidate = findNextStepCandidate(nextStepCandidateTasks);

    const projectComments = humanCommentsByProject.get(project.id) ?? [];
    const movementInput: LastMovementInput = {
      time_entries: (timeEntriesByProject.get(project.id) ?? []).map((te) => ({
        user_id: te.user_id,
        user_name: te.user.name,
        started_at: te.started_at.toISOString(),
      })),
      activity_log: (activityLogByProject.get(project.id) ?? []).map((log) => ({
        id: log.id,
        user_id: log.user_id,
        user_name: log.user.name,
        action: log.action,
        entity_type: log.entity_type,
        entity_id: log.entity_id,
        created_at: log.created_at.toISOString(),
        status_to: statusToFromChanges(log.changes),
      })),
      comments: projectComments.map((c) => ({
        id: c.id,
        task_id: c.task_id,
        // Client messages have no user_id and are filtered out above (NOT IN ignores NULL); the
        // guard keeps the type honest and movement.ts skips them as well.
        user_id: c.user_id,
        user_name: c.user?.name ?? 'Client',
        author_contact_id: null,
        content: c.content,
        created_at: c.created_at.toISOString(),
      })),
    };
    const movement = lastMovement(movementInput);

    const classifyInput: ClassifyProjectBlockersInput = {
      project: { id: project.id, name: project.name, client: project.client },
      tasks: blockerTasks,
      mentions: mentionsByProject.get(project.id) ?? [],
      session_asks: sessionAsksByProject.get(project.id) ?? [],
      emails: emailsByProject.get(project.id) ?? [],
      approval_requests: approvalRequestsByProject.get(project.id) ?? [],
      calendar_events: calendarEventsByProject.get(project.id) ?? [],
      time_entries: (timeEntriesByProject.get(project.id) ?? []).map((te) => ({
        started_at: te.started_at.toISOString(),
      })),
      dismissals: (dismissalsByProject.get(project.id) ?? []).map((d) => ({
        kind: d.kind,
        source_id: d.source_id,
        source_marker: d.source_marker,
        dismissed_at: d.dismissed_at.toISOString(),
      })),
      next_step_candidate: candidate
        ? {
            task_id: candidate.task.id,
            assignee_id: candidate.assignee?.id ?? null,
            assignee_name: candidate.assignee?.name ?? null,
            since: candidate.task.created_at,
          }
        : null,
      last_movement_at: movement?.at ?? null,
      stale_muted_until: project.stale_muted_until ? project.stale_muted_until.toISOString() : null,
    };

    const blockers: Blocker[] = classifyProjectBlockers(classifyInput, now);
    return {
      project,
      movement_input: movementInput,
      movement,
      candidate,
      classify_input: classifyInput,
      blockers,
      emails: emailsByProject.get(project.id) ?? [],
      dismissals: dismissalsByProject.get(project.id) ?? [],
    };
  });
}
