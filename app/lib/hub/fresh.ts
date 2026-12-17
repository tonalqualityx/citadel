/**
 * The New spot (spec 7.4): what arrived since `new_from` that Mike has not acted on yet. Tasks for him and questions whose
 * answer is his, made after `new_from`; at-once arrivals (board items in the `new` group since then); and every report page
 * sent to him. An item stays after he opens it, across days, and leaves only when he acts on it or taps Not now on its row.
 */
import type { PrismaClient } from '@prisma/client';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { parseBoardRef } from '@/lib/quest-board/ref';
import type { HubStateFacts } from './containers';
import type { HubFresh } from './types';

const HIDDEN_PROJECT_STATUSES = ['quote', 'queue', 'suspended', 'cancelled', 'done'] as const;
const CLOSED = ['done', 'abandoned'];

export interface FreshRow extends HubFresh {
  task_id: string | null;
}

function gone(state: HubStateFacts | undefined): boolean {
  return !!state && (!!state.new_cleared_at || !!state.wrong_at);
}

export async function loadFresh(db: PrismaClient, ownerId: string, newFrom: Date, states: Record<string, HubStateFacts>): Promise<FreshRow[]> {
  const [tasks, questions, arrivals, reports] = await Promise.all([
    db.task.findMany({
      where: { assignee_id: ownerId, is_deleted: false, status: { notIn: ['triage', 'done', 'abandoned', 'in_progress'] }, created_at: { gte: newFrom } },
      select: { id: true, title: true, created_at: true, comments: { where: { user_id: ownerId, is_deleted: false }, select: { id: true }, take: 1 } },
      orderBy: { created_at: 'desc' },
      take: 200,
    }),
    db.taskQuestion.findMany({
      where: {
        state: 'open',
        asked_of_contact_id: null,
        created_at: { gte: newFrom },
        OR: [
          { task: { is_deleted: false, status: { not: 'triage' }, OR: [{ project_id: null }, { project: { status: { notIn: [...HIDDEN_PROJECT_STATUSES] } } }] } },
          { task_id: null, project: { is_deleted: false, status: { notIn: [...HIDDEN_PROJECT_STATUSES] } } },
        ],
      },
      select: { id: true, question: true, created_at: true, task_id: true, project_id: true },
      orderBy: { created_at: 'desc' },
      take: 200,
    }),
    db.questBoardItem.findMany({
      where: { group_key: 'new', day: { owner_user_id: ownerId, date: { gte: new Date(`${newFrom.toISOString().slice(0, 10)}T00:00:00.000Z`) } } },
      select: { ref_key: true, label: true, created_at: true, task_id: true, question_id: true },
      orderBy: { created_at: 'desc' },
      take: 200,
    }),
    db.hubNewItem.findMany({ where: { user_id: ownerId }, orderBy: { sent_at: 'desc' }, take: 200 }),
  ]);

  const out = new Map<string, FreshRow>();
  for (const t of tasks) {
    if (t.comments.length > 0) continue; // he commented on it: he acted
    out.set(`task:${t.id}`, { ref: `task:${t.id}`, kind: 'task', title: t.title, container_key: null, url: `/tasks/${t.id}`, when: t.created_at.toISOString(), task_id: t.id });
  }
  for (const q of questions) {
    out.set(`question:${q.id}`, { ref: `question:${q.id}`, kind: 'question', title: q.question, container_key: null, url: q.task_id ? `/tasks/${q.task_id}` : q.project_id ? `/projects/${q.project_id}` : null, when: q.created_at.toISOString(), task_id: null });
  }

  // At-once arrivals: follow the item each row points at, read live, not the board row.
  const arrivalTaskIds = new Set<string>();
  const arrivalQuestionIds = new Set<string>();
  const arrivalThreads: { account: string; thread_id: string }[] = [];
  const arrivalSites = new Set<string>();
  for (const a of arrivals) {
    const ref = parseBoardRef(a.ref_key);
    if (!ref) continue;
    if (ref.kind === 'task') arrivalTaskIds.add(ref.id);
    else if (ref.kind === 'question') arrivalQuestionIds.add(ref.id);
    else if (ref.kind === 'home' && ref.item.kind === 'thread') arrivalThreads.push({ account: ref.item.account, thread_id: ref.item.thread_id });
    else if (ref.kind === 'home' && ref.item.kind === 'site') arrivalSites.add(ref.item.id);
  }
  const [aTasks, aQuestions, aAsks, aSites] = await Promise.all([
    arrivalTaskIds.size ? db.task.findMany({ where: { id: { in: [...arrivalTaskIds] } }, select: { id: true, title: true, status: true, is_deleted: true, comments: { where: { user_id: ownerId, is_deleted: false }, select: { id: true }, take: 1 } } }) : Promise.resolve([]),
    arrivalQuestionIds.size ? db.taskQuestion.findMany({ where: { id: { in: [...arrivalQuestionIds] } }, select: { id: true, question: true, state: true } }) : Promise.resolve([]),
    arrivalThreads.length ? db.emailAsk.findMany({ where: { state: 'open', OR: arrivalThreads }, select: { account: true, thread_id: true, subject: true } }) : Promise.resolve([]),
    arrivalSites.size ? db.homeSiteIncident.findMany({ where: { user_id: ownerId, site_id: { in: [...arrivalSites] }, closed_at: null }, select: { site_id: true, domain: true } }) : Promise.resolve([]),
  ]);
  const liveTitle = new Map<string, string>();
  for (const t of aTasks) if (!t.is_deleted && !CLOSED.includes(t.status) && t.status !== 'in_progress' && t.comments.length === 0) liveTitle.set(`task:${t.id}`, t.title);
  for (const q of aQuestions) if (q.state === 'open') liveTitle.set(`question:${q.id}`, q.question);
  for (const a of aAsks) liveTitle.set(`thread:${a.account}:${a.thread_id}`, a.subject);
  for (const s of aSites) liveTitle.set(`site:${s.site_id}`, `${s.domain} is down`);
  for (const a of arrivals) {
    const title = liveTitle.get(a.ref_key);
    if (!title || out.has(a.ref_key)) continue;
    const taskId = a.ref_key.startsWith('task:') ? a.ref_key.slice(5) : null;
    out.set(a.ref_key, { ref: a.ref_key, kind: 'arrival', title: a.label || title, container_key: null, url: taskId ? `/tasks/${taskId}` : null, when: a.created_at.toISOString(), task_id: taskId });
  }

  // Report pages: they leave when every task of his they sit on is closed, or every question they decide is answered.
  const mikeTaskIds = [...new Set(reports.flatMap((r) => r.mike_task_ids))];
  const questionIds = [...new Set(reports.flatMap((r) => r.question_ids.map((q) => q.split(':')[1]).filter(Boolean)))];
  const [rTasks, rQuestions] = await Promise.all([
    mikeTaskIds.length ? db.task.findMany({ where: { id: { in: mikeTaskIds } }, select: { id: true, status: true, is_deleted: true } }) : Promise.resolve([]),
    questionIds.length ? db.taskQuestion.findMany({ where: { id: { in: questionIds } }, select: { id: true, state: true } }) : Promise.resolve([]),
  ]);
  const taskClosed = new Map(rTasks.map((t) => [t.id, t.is_deleted || CLOSED.includes(t.status)]));
  const questionOpen = new Map(rQuestions.map((q) => [q.id, q.state === 'open']));
  for (const r of reports) {
    const tasksDone = r.mike_task_ids.length > 0 && r.mike_task_ids.every((id) => taskClosed.get(id) !== false);
    const qs = r.question_ids.map((q) => q.split(':')[1]).filter(Boolean);
    const answered = qs.length > 0 && qs.every((id) => questionOpen.get(id) !== true);
    if (tasksDone || answered) continue;
    out.set(r.ref_key, { ref: r.ref_key, kind: 'report', title: r.title, container_key: null, url: r.url, when: r.sent_at.toISOString(), task_id: null });
  }

  return [...out.values()].filter((f) => !gone(states[f.ref])).sort((a, b) => b.when.localeCompare(a.when));
}

export const FRESH_OWNER = MIKE_USER_ID;
