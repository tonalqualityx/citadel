import { normalizeGmailDeepLink } from '@/lib/email-asks';
import type { QuestDb } from './day';
import { parseBoardRef } from './ref';
import type { QuestEmailDetail, QuestLink } from './types';

/**
 * Where a board card's work came from, so every card has a way to dig deeper (task c7bf76df). Mike, 2026-12-07: "many of the
 * items have nothing for me to dig deeper on. For example, there's a card to reply to Ashlei about insurance, but no link to
 * the email thread and no link to a task that carries more details or the email thread."
 *
 *   thread:<account>:<id>   the email thread, then the open card that carries it (an ask filed to a task, a card waiting on
 *                           the thread, or a card whose text links the thread or a split of it under the same subject)
 *   crisis:<ask id>         the email, then its card
 *   wait:<id>               its card, then its email thread
 *   step: / review:         the project
 *   task: and question:     the email thread the card came from (its filed ask, the thread it waits on, or the first
 *                           Gmail link in its text); the card itself is linked by linksFor
 *
 * Read only, one batch per board read. A failed read never breaks the board: the card is drawn with the links it had.
 */

export const SOURCE_COPY = {
  thread: 'The email thread',
  card: 'Open the card',
  project: 'The project',
} as const;

const CLOSED_STATUSES = ['done', 'abandoned'] as const;
const GMAIL_RE = /https:\/\/mail\.google\.com\/[^\s"'<>\\)\]]+/;
/** A subject shorter than this is too plain to find the same conversation by ("Hi", "Question"). */
const MIN_SUBJECT_CORE = 8;

export function gmailThreadHref(account: string, threadId: string): string {
  return `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account)}#all/${encodeURIComponent(threadId)}`;
}

/** The subject with its reply and forward marks taken off, lower case, single spaced: "Re: Fw: Hello  there" reads "hello there". */
export function subjectCore(subject: string | null | undefined): string {
  let s = (subject ?? '').trim();
  for (;;) {
    const next = s.replace(/^(re|fw|fwd|aw)\s*:\s*/i, '');
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The first Gmail link in a card's text, or null. */
export function firstGmailLink(text: string | null | undefined): string | null {
  const m = (text ?? '').match(GMAIL_RE);
  return m ? m[0] : null;
}

interface SourceRow {
  id: string;
  ref_key: string;
  task_id: string | null;
  question?: { task?: { id: string } | null } | null;
}

interface OpenTask {
  id: string;
  waiting_thread: string | null;
  description: string | null;
  updated_at: Date;
}

function push(map: Map<string, QuestLink[]>, id: string, link: QuestLink | null) {
  if (!link) return;
  const list = map.get(id) ?? [];
  if (!list.some((l) => l.href === link.href)) list.push(link);
  map.set(id, list);
}

const threadLink = (href: string | null | undefined, account: string | null): QuestLink | null =>
  href ? { label: SOURCE_COPY.thread, href: normalizeGmailDeepLink(href, account) } : null;

const cardLink = (taskId: string | null | undefined): QuestLink | null => (taskId ? { label: SOURCE_COPY.card, href: `/tasks/${taskId}` } : null);

/** The email thread a task card came from, for task and question cards. */
async function taskThreads(db: QuestDb, rows: readonly SourceRow[], out: Map<string, QuestLink[]>) {
  const byTask = new Map<string, string[]>();
  for (const r of rows) {
    const ref = parseBoardRef(r.ref_key);
    const taskId = ref?.kind === 'task' ? r.task_id ?? ref.id : ref?.kind === 'question' ? r.question?.task?.id ?? null : null;
    if (!taskId) continue;
    byTask.set(taskId, [...(byTask.get(taskId) ?? []), r.id]);
  }
  if (byTask.size === 0) return;
  const tasks = await db.task.findMany({
    where: { id: { in: [...byTask.keys()] } },
    select: {
      id: true,
      waiting_thread: true,
      description: true,
      email_asks: { select: { deep_link: true, account: true }, orderBy: { received_at: 'desc' }, take: 1 },
    },
  });
  for (const t of tasks) {
    const ask = t.email_asks[0];
    let link = ask ? threadLink(ask.deep_link, ask.account) : null;
    if (!link && t.waiting_thread) {
      const c = t.waiting_thread.indexOf(':');
      if (c > 0) link = { label: SOURCE_COPY.thread, href: gmailThreadHref(t.waiting_thread.slice(0, c), t.waiting_thread.slice(c + 1)) };
    }
    if (!link) link = threadLink(firstGmailLink(t.description), null);
    for (const itemId of byTask.get(t.id) ?? []) push(out, itemId, link);
  }
}

/** The thread itself, then the best open card that carries it. */
async function threadSources(db: QuestDb, rows: readonly SourceRow[], out: Map<string, QuestLink[]>) {
  const threads: { itemId: string; account: string; threadId: string }[] = [];
  for (const r of rows) {
    const ref = parseBoardRef(r.ref_key);
    if (ref?.kind === 'home' && ref.item.kind === 'thread') threads.push({ itemId: r.id, account: ref.item.account, threadId: ref.item.thread_id });
  }
  if (threads.length === 0) return;

  const asks = await db.emailAsk.findMany({
    where: { OR: threads.map((t) => ({ account: t.account, thread_id: t.threadId })) },
    select: { account: true, thread_id: true, subject: true, task_id: true, deep_link: true, received_at: true },
    orderBy: { received_at: 'desc' },
    take: 500,
  });

  // A conversation Gmail split in two keeps its subject; the card Bast filed may name the other half (the Ashlei case).
  const cores = new Map<string, { account: string; core: string }>();
  for (const a of asks) {
    const core = subjectCore(a.subject);
    if (core.length >= MIN_SUBJECT_CORE) cores.set(`${a.account}\n${core}`, { account: a.account, core });
  }
  const siblings = cores.size
    ? await db.emailAsk.findMany({
        where: { OR: [...cores.values()].map((c) => ({ account: c.account, subject: { contains: c.core, mode: 'insensitive' as const } })) },
        select: { account: true, thread_id: true, subject: true, task_id: true },
        orderBy: { received_at: 'desc' },
        take: 500,
      })
    : [];

  const related = new Map<string, { own: Set<string>; split: Set<string>; askTasks: string[] }>();
  for (const t of threads) {
    const own = asks.filter((a) => a.account === t.account && a.thread_id === t.threadId);
    const myCores = new Set(own.map((a) => subjectCore(a.subject)).filter((c) => c.length >= MIN_SUBJECT_CORE));
    const split = siblings.filter((s) => s.account === t.account && s.thread_id && s.thread_id !== t.threadId && myCores.has(subjectCore(s.subject)));
    related.set(t.itemId, {
      own: new Set([t.threadId]),
      split: new Set(split.map((s) => s.thread_id as string)),
      askTasks: [...own, ...split].map((a) => a.task_id).filter((id): id is string => !!id),
    });
  }

  const allThreadIds = new Set<string>();
  const waitingKeys = new Set<string>();
  const askTaskIds = new Set<string>();
  for (const t of threads) {
    const rel = related.get(t.itemId);
    if (!rel) continue;
    for (const id of [...rel.own, ...rel.split]) {
      allThreadIds.add(id);
      waitingKeys.add(`${t.account}:${id}`);
    }
    rel.askTasks.forEach((id) => askTaskIds.add(id));
  }
  const candidates: OpenTask[] = await db.task.findMany({
    where: {
      is_deleted: false,
      status: { notIn: [...CLOSED_STATUSES] },
      OR: [
        ...(askTaskIds.size ? [{ id: { in: [...askTaskIds] } }] : []),
        { waiting_thread: { in: [...waitingKeys] } },
        ...[...allThreadIds].map((id) => ({ description: { contains: id } })),
      ],
    },
    select: { id: true, waiting_thread: true, description: true, updated_at: true },
    orderBy: { updated_at: 'desc' },
    take: 100,
  });

  for (const t of threads) {
    const rel = related.get(t.itemId);
    const newest = asks.find((a) => a.account === t.account && a.thread_id === t.threadId);
    push(out, t.itemId, threadLink(newest?.deep_link ?? gmailThreadHref(t.account, t.threadId), t.account));
    if (!rel) continue;
    // Best first: a card the thread's own ask was filed to, one waiting on this thread, one whose text links it, then the split half.
    const rank = (c: OpenTask): number => {
      if (rel.askTasks.includes(c.id)) return 0;
      if ([...rel.own].some((id) => c.waiting_thread === `${t.account}:${id}`)) return 1;
      if ([...rel.own].some((id) => (c.description ?? '').includes(id))) return 2;
      if ([...rel.split].some((id) => c.waiting_thread === `${t.account}:${id}` || (c.description ?? '').includes(id))) return 3;
      return 9;
    };
    const best = candidates.map((c) => ({ c, r: rank(c) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r)[0];
    push(out, t.itemId, cardLink(best?.c.id));
  }
}

/** The email behind an emergency card, and its card. */
async function crisisSources(db: QuestDb, rows: readonly SourceRow[], out: Map<string, QuestLink[]>) {
  const ids = new Map<string, string[]>();
  for (const r of rows) {
    const ref = parseBoardRef(r.ref_key);
    if (ref?.kind === 'home' && ref.item.kind === 'crisis') ids.set(ref.item.id, [...(ids.get(ref.item.id) ?? []), r.id]);
  }
  if (ids.size === 0) return;
  const asks = await db.emailAsk.findMany({
    where: { id: { in: [...ids.keys()] } },
    select: { id: true, deep_link: true, account: true, task: { select: { id: true, is_deleted: true, status: true } } },
  });
  for (const a of asks) {
    const open = a.task && !a.task.is_deleted && !(CLOSED_STATUSES as readonly string[]).includes(a.task.status) ? a.task.id : null;
    for (const itemId of ids.get(a.id) ?? []) {
      push(out, itemId, threadLink(a.deep_link, a.account));
      push(out, itemId, cardLink(open));
    }
  }
}

/** A wait's card and the email thread it waits on. */
async function waitSources(db: QuestDb, rows: readonly SourceRow[], out: Map<string, QuestLink[]>) {
  const ids = new Map<string, string[]>();
  for (const r of rows) {
    const ref = parseBoardRef(r.ref_key);
    if (ref?.kind === 'home' && ref.item.kind === 'wait') ids.set(ref.item.id, [...(ids.get(ref.item.id) ?? []), r.id]);
  }
  if (ids.size === 0) return;
  const waits = await db.wait.findMany({
    where: { id: { in: [...ids.keys()] } },
    select: { id: true, task_id: true, email_thread_id: true, email_account: true },
  });
  for (const w of waits) {
    for (const itemId of ids.get(w.id) ?? []) {
      push(out, itemId, cardLink(w.task_id));
      if (w.email_thread_id && w.email_account) push(out, itemId, { label: SOURCE_COPY.thread, href: gmailThreadHref(w.email_account, w.email_thread_id) });
    }
  }
}

/** A project's next step or sign-off opens the project. */
function projectSources(rows: readonly SourceRow[], out: Map<string, QuestLink[]>) {
  for (const r of rows) {
    const ref = parseBoardRef(r.ref_key);
    if (ref?.kind !== 'home') continue;
    const projectId = ref.item.kind === 'step' ? ref.item.project_id : ref.item.kind === 'review' ? ref.item.project_id : null;
    if (projectId) push(out, r.id, { label: SOURCE_COPY.project, href: `/projects/${projectId}` });
  }
}

/** Source links per board item id. Each part is read on its own, so one failed read leaves the others. */
export async function sourceLinksFor(db: QuestDb, rows: readonly SourceRow[]): Promise<Map<string, QuestLink[]>> {
  const out = new Map<string, QuestLink[]>();
  projectSources(rows, out);
  const parts = [taskThreads, threadSources, crisisSources, waitSources];
  await Promise.all(
    parts.map(async (part) => {
      try {
        await part(db, rows, out);
      } catch (error) {
        console.error('[quest-board] source links:', part.name, error instanceof Error ? error.message : error);
      }
    }),
  );
  return out;
}

const EMAIL_MESSAGES_MAX = 5;

function clean(v: string | null | undefined): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * An email card's own details (task c7bf76df), so the card's details box is the place to read them even when no card was
 * filed for the thread: who wrote, the subject, what each recent message says (newest first, at most five), and Bast's read,
 * suggested answer and draft when Bast worked the reply. Keyed by board item id; a failed read leaves the map empty.
 */
export async function emailDetailsFor(db: QuestDb, ownerId: string, rows: readonly SourceRow[]): Promise<Map<string, QuestEmailDetail>> {
  const out = new Map<string, QuestEmailDetail>();
  const threads: { itemId: string; account: string; threadId: string; key: string }[] = [];
  for (const r of rows) {
    const ref = parseBoardRef(r.ref_key);
    if (ref?.kind === 'home' && ref.item.kind === 'thread') threads.push({ itemId: r.id, account: ref.item.account, threadId: ref.item.thread_id, key: r.ref_key });
  }
  if (threads.length === 0) return out;
  try {
    const [asks, owed] = await Promise.all([
      db.emailAsk.findMany({
        where: { OR: threads.map((t) => ({ account: t.account, thread_id: t.threadId })) },
        select: { account: true, thread_id: true, from_name: true, from_email: true, subject: true, gist: true, received_at: true },
        orderBy: { received_at: 'desc' },
        take: 500,
      }),
      db.homeOwedThread.findMany({
        where: { user_id: ownerId, thread_key: { in: threads.map((t) => t.key) } },
        select: { thread_key: true, state: true, bast_read: true, suggested_answer: true, draft_text: true, mike_edited_at: true },
      }),
    ]);
    for (const t of threads) {
      const mine = asks.filter((a) => a.account === t.account && a.thread_id === t.threadId);
      if (mine.length === 0) continue;
      const o = owed.find((x) => x.thread_key === t.key);
      // His edited draft may differ from what Bast wrote, so only a draft he has not touched is shown (the home screen's rule).
      const draft = o && o.state === 'drafted' && !o.mike_edited_at ? clean(o.draft_text) : null;
      out.set(t.itemId, {
        from: clean(mine[0].from_name) ?? mine[0].from_email,
        subject: mine[0].subject,
        messages: mine.slice(0, EMAIL_MESSAGES_MAX).map((a) => ({ from: clean(a.from_name) ?? a.from_email, gist: clean(a.gist), received_at: a.received_at.toISOString() })),
        bast_read: clean(o?.bast_read),
        suggested_answer: clean(o?.suggested_answer),
        draft_text: draft,
      });
    }
  } catch (error) {
    console.error('[quest-board] email details:', error instanceof Error ? error.message : error);
  }
  return out;
}
