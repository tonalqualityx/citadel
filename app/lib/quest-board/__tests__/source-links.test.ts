/**
 * Every Quest Board card has a way to dig deeper (task c7bf76df): an email card links its thread and the card carrying it,
 * a task card links the thread it came from, an emergency its email and card, a wait its card and thread, a project step its
 * project. A question card carries its options explained. The database is an in-memory stand-in for the four reads.
 */
import { describe, expect, it } from 'vitest';
import type { QuestDb } from '../day';
import { emailDetailsFor, firstGmailLink, gmailThreadHref, sourceLinksFor, subjectCore } from '../source-links';
import { linksFor, questionDetailFor, type BoardItemRow, type CardContext } from '../board';
import { actionsFor } from '../actions';

interface Ask { id: string; account: string; thread_id: string | null; subject: string; task_id: string | null; deep_link: string; received_at: Date; from_name?: string | null; from_email?: string; gist?: string | null }
interface Owed { user_id: string; thread_key: string; state: string; bast_read: string | null; suggested_answer: string | null; draft_text: string | null; mike_edited_at: Date | null }
interface TaskRow { id: string; title: string; status: string; is_deleted: boolean; waiting_thread: string | null; description: string | null; updated_at: Date }
interface WaitRow { id: string; task_id: string | null; email_thread_id: string | null; email_account: string | null }

const MIKE = 'mike@example.test';
const link = (id: string) => `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(MIKE)}#all/${id}`;

type Where = Record<string, unknown>;
function matches(row: Record<string, unknown>, where: Where | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Where[]).some((w) => matches(row, w));
    const val = row[k];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const c = v as { in?: unknown[]; notIn?: unknown[]; contains?: string; mode?: string };
      if (c.in) return c.in.includes(val);
      if (c.notIn) return !c.notIn.includes(val);
      if (c.contains !== undefined) {
        const s = String(val ?? '');
        return c.mode === 'insensitive' ? s.toLowerCase().includes(c.contains.toLowerCase()) : s.includes(c.contains);
      }
    }
    return val === v;
  });
}

function fakeDb(data: { asks?: Ask[]; tasks?: TaskRow[]; waits?: WaitRow[]; owed?: Owed[] }): QuestDb {
  const asks = data.asks ?? [];
  const tasks = data.tasks ?? [];
  const waits = data.waits ?? [];
  return {
    emailAsk: {
      findMany: async ({ where }: { where: Where }) =>
        asks
          .filter((a) => matches(a as unknown as Record<string, unknown>, where))
          .sort((a, b) => b.received_at.getTime() - a.received_at.getTime())
          .map((a) => ({ ...a, task: tasks.find((t) => t.id === a.task_id) ?? null })),
    },
    task: {
      findMany: async ({ where }: { where: Where }) =>
        tasks
          .filter((t) => matches(t as unknown as Record<string, unknown>, where))
          .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime())
          .map((t) => ({ ...t, email_asks: asks.filter((a) => a.task_id === t.id).sort((a, b) => b.received_at.getTime() - a.received_at.getTime()).slice(0, 1) })),
    },
    wait: { findMany: async ({ where }: { where: Where }) => waits.filter((w) => matches(w as unknown as Record<string, unknown>, where)) },
    homeOwedThread: { findMany: async ({ where }: { where: Where }) => (data.owed ?? []).filter((o) => matches(o as unknown as Record<string, unknown>, where)) },
  } as unknown as QuestDb;
}

const row = (id: string, ref_key: string, extra: Partial<{ task_id: string | null; question: { task: { id: string } | null } | null }> = {}) => ({ id, ref_key, task_id: null, question: null, ...extra });
const task = (over: Partial<TaskRow> & { id: string }): TaskRow => ({ title: 'A card', status: 'not_started', is_deleted: false, waiting_thread: null, description: null, updated_at: new Date('2026-12-07T10:00:00Z'), ...over });
const ask = (over: Partial<Ask> & { id: string }): Ask => ({ from_email: 'ashlei@example.test', from_name: null, gist: null, account: MIKE, thread_id: null, subject: 'Hello there friend', task_id: null, deep_link: link(over.thread_id ?? over.id), received_at: new Date('2026-12-01T10:00:00Z'), ...over });

describe('subjectCore, firstGmailLink, gmailThreadHref', () => {
  it('takes off reply and forward marks, spaces and case', () => {
    expect(subjectCore('Re: Fw: RE:  Professional   Liability')).toBe('professional liability');
    expect(subjectCore(null)).toBe('');
  });
  it('finds the first Gmail link in card text, also inside stored rich text', () => {
    const text = JSON.stringify([{ type: 'link', href: 'https://mail.google.com/mail/u/?authuser=a@b.test#all/1a2507fda934e185', content: 'x' }]);
    expect(firstGmailLink(text)).toBe('https://mail.google.com/mail/u/?authuser=a@b.test#all/1a2507fda934e185');
    expect(firstGmailLink('no link here')).toBeNull();
  });
  it('builds an All Mail link for the account', () => {
    expect(gmailThreadHref('a@b.test', '123abc')).toBe('https://mail.google.com/mail/u/?authuser=a%40b.test#all/123abc');
  });
});

describe('sourceLinksFor', () => {
  it('links an email card to its thread and to the card that carries a split half of it (the Ashlei case)', async () => {
    const db = fakeDb({
      asks: [
        ask({ id: 'a1', thread_id: 'old1', subject: 'Nerd Herd - Professional Liability Insurance for Contractors', received_at: new Date('2026-11-25T21:00:00Z') }),
        ask({ id: 'a2', thread_id: 'new2', subject: 'RE: Nerd Herd - Professional Liability Insurance for Contractors', received_at: new Date('2026-12-07T12:00:00Z') }),
      ],
      tasks: [task({ id: 'card-1', description: JSON.stringify([{ type: 'link', href: link('new2') }]) })],
    });
    const out = await sourceLinksFor(db, [row('i1', `thread:${MIKE}:old1`)]);
    expect(out.get('i1')).toEqual([
      { label: 'The email thread', href: link('old1') },
      { label: 'Open the card', href: '/tasks/card-1' },
    ]);
  });

  it('prefers the card the thread\'s own ask was filed to, and never a closed card', async () => {
    const db = fakeDb({
      asks: [ask({ id: 'a1', thread_id: 't1', subject: 'Insurance certificate please', task_id: 'filed' })],
      tasks: [
        task({ id: 'filed', updated_at: new Date('2026-11-01T00:00:00Z') }),
        task({ id: 'mentions', description: `see ${link('t1')}`, updated_at: new Date('2026-12-06T00:00:00Z') }),
        task({ id: 'closed', status: 'done', waiting_thread: `${MIKE}:t1` }),
      ],
    });
    const out = await sourceLinksFor(db, [row('i1', `thread:${MIKE}:t1`)]);
    expect(out.get('i1')?.map((l) => l.href)).toEqual([link('t1'), '/tasks/filed']);
  });

  it('gives an email card with no ask on file its thread link alone', async () => {
    const out = await sourceLinksFor(fakeDb({}), [row('i1', `thread:${MIKE}:zz9`)]);
    expect(out.get('i1')).toEqual([{ label: 'The email thread', href: gmailThreadHref(MIKE, 'zz9') }]);
  });

  it('gives a task card the thread it came from: its filed ask, the thread it waits on, or a Gmail link in its text', async () => {
    const [tA, tB, tC, tD] = ['aaaaaaaa-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000d'];
    const db = fakeDb({
      asks: [ask({ id: 'a1', thread_id: 'f1', task_id: tA })],
      tasks: [task({ id: tA }), task({ id: tB, waiting_thread: `${MIKE}:w1` }), task({ id: tC, description: `Source: ${link('d1')}` }), task({ id: tD })],
    });
    const out = await sourceLinksFor(db, [
      row('iA', `task:${tA}`, { task_id: tA }),
      row('iB', `task:${tB}`, { task_id: tB }),
      row('iC', 'question:00000000-0000-4000-8000-000000000009', { question: { task: { id: tC } } }),
      row('iD', `task:${tD}`, { task_id: tD }),
    ]);
    expect(out.get('iA')?.[0].href).toBe(link('f1'));
    expect(out.get('iB')?.[0].href).toBe(gmailThreadHref(MIKE, 'w1'));
    expect(out.get('iC')?.[0].href).toBe(link('d1'));
    expect(out.get('iD')).toBeUndefined();
  });

  it('links an emergency to its email and open card, a wait to its card and thread, a project step to its project', async () => {
    const crisisId = '11111111-1111-4111-8111-111111111111';
    const waitId = '22222222-2222-4222-8222-222222222222';
    const projectId = '33333333-3333-4333-8333-333333333333';
    const db = fakeDb({
      asks: [ask({ id: crisisId, thread_id: 'c1', task_id: 'tX' })],
      tasks: [task({ id: 'tX' })],
      waits: [{ id: waitId, task_id: 'tW', email_thread_id: 'w9', email_account: MIKE }],
    });
    const out = await sourceLinksFor(db, [row('c', `crisis:${crisisId}`), row('w', `wait:${waitId}`), row('s', `step:${projectId}`)]);
    expect(out.get('c')?.map((l) => l.href)).toEqual([link('c1'), '/tasks/tX']);
    expect(out.get('w')?.map((l) => l.href)).toEqual(['/tasks/tW', gmailThreadHref(MIKE, 'w9')]);
    expect(out.get('s')).toEqual([{ label: 'The project', href: `/projects/${projectId}` }]);
  });

  it('never breaks the board when a read fails', async () => {
    const db = { emailAsk: { findMany: async () => { throw new Error('down'); } }, task: { findMany: async () => { throw new Error('down'); } }, wait: { findMany: async () => [] } } as unknown as QuestDb;
    const out = await sourceLinksFor(db, [row('i1', `thread:${MIKE}:t1`), row('s', 'step:33333333-3333-4333-8333-333333333333')]);
    expect(out.get('s')?.length).toBe(1);
    expect(out.get('i1')).toBeUndefined();
  });
});

describe('linksFor with source links', () => {
  const ctxNone: CardContext = { client: null, project: null, site: null, task: null };
  const item = (ref_key: string, links: unknown = []) => ({ ref_key, links }) as unknown as BoardItemRow;

  it('leads with the thread on an email card, so Open opens the thread', () => {
    const src = [{ label: 'The email thread', href: link('t1') }, { label: 'Open the card', href: '/tasks/c1' }];
    const links = linksFor(item(`thread:${MIKE}:t1`), ctxNone, src);
    expect(links).toEqual(src);
    const acts = actionsFor({ state: 'open', emergency: false, ask_kind: 'answer', ref_kind: 'home', task_status: null, question: null, send: null, links, finished_by: null, finished_at: null, now: new Date() });
    expect(acts.find((a) => a.id === 'open')?.href).toBe(link('t1'));
  });

  it('keeps the card first on a task card, then its thread, deduplicated', () => {
    const ctx = { ...ctxNone, task: { id: 't1' } } as unknown as CardContext;
    const links = linksFor(item('task:t1', [{ label: 'Mine', href: link('x') }]), ctx, [{ label: 'The email thread', href: link('x') }]);
    expect(links).toEqual([{ label: 'Open the card', href: '/tasks/t1' }, { label: 'The email thread', href: link('x') }]);
  });
});

describe('a question card explains its options', () => {
  const q = (over: Record<string, unknown> = {}) =>
    ({
      ref_key: 'question:00000000-0000-4000-8000-000000000001',
      question: {
        state: 'open',
        what_it_is: ' MN Title needs a safe seller form. ',
        options: [
          { id: 'hosted', label: 'Hosted form', consequence: 'Monthly fee.' },
          { id: 'wp', label: 'WordPress form', consequence: '' },
          { bad: true },
        ],
        recommended_option_id: 'wp',
        recommend_why: 'No monthly fee.',
        ...over,
      },
    }) as unknown as BoardItemRow;

  it('carries what it is, each option with what it leads to, and the recommended one with why', () => {
    expect(questionDetailFor(q())).toEqual({
      state: 'open',
      what_it_is: 'MN Title needs a safe seller form.',
      options: [
        { id: 'hosted', label: 'Hosted form', consequence: 'Monthly fee.', recommended: false },
        { id: 'wp', label: 'WordPress form', consequence: null, recommended: true },
      ],
      recommend_why: 'No monthly fee.',
    });
  });

  it('drops a recommendation that names no option, and is null on a card that is not a question', () => {
    const d = questionDetailFor(q({ recommended_option_id: 'gone' }));
    expect(d?.options.every((o) => !o.recommended)).toBe(true);
    expect(d?.recommend_why).toBeNull();
    expect(questionDetailFor({ ref_key: 'task:00000000-0000-4000-8000-000000000001', question: null } as unknown as BoardItemRow)).toBeNull();
  });

  it('marks the recommended answer button', () => {
    const acts = actionsFor({
      state: 'open', emergency: false, ask_kind: 'decide', ref_kind: 'question', task_status: 'not_started',
      question: { state: 'open', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], recommended_option_id: 'b' },
      send: null, links: [], finished_by: null, finished_at: null, now: new Date(),
    });
    expect(acts.filter((a) => a.id === 'answer').map((a) => [a.option_id, !!a.recommended])).toEqual([['a', false], ['b', true]]);
  });
});

describe('emailDetailsFor', () => {
  it('gives an email card who wrote, the subject, recent messages newest first, and Bast\'s untouched read and draft', async () => {
    const db = fakeDb({
      asks: [
        ask({ id: 'a1', thread_id: 't1', subject: 'Insurance certificate', from_name: 'Ashlei Rolloff', gist: 'Asks for the E&O certificate by Dec 15.', received_at: new Date('2026-11-25T10:00:00Z') }),
        ask({ id: 'a2', thread_id: 't1', subject: 'RE: Insurance certificate', from_name: ' ', gist: 'Also asks about workers comp.', received_at: new Date('2026-12-01T10:00:00Z') }),
      ],
      owed: [
        { user_id: 'mike', thread_key: `thread:${MIKE}:t1`, state: 'drafted', bast_read: 'Needs your certificate.', suggested_answer: null, draft_text: 'Hi Ashlei, attached.', mike_edited_at: null },
        { user_id: 'mike', thread_key: `thread:${MIKE}:t2`, state: 'drafted', bast_read: null, suggested_answer: null, draft_text: 'His edit', mike_edited_at: new Date() },
      ],
    });
    const out = await emailDetailsFor(db, 'mike', [row('i1', `thread:${MIKE}:t1`), row('i2', `thread:${MIKE}:none`), row('i3', 'task:aaaaaaaa-0000-4000-8000-00000000000a')]);
    expect(out.get('i1')).toEqual({
      from: 'ashlei@example.test',
      subject: 'RE: Insurance certificate',
      messages: [
        { from: 'ashlei@example.test', gist: 'Also asks about workers comp.', received_at: '2026-12-01T10:00:00.000Z' },
        { from: 'Ashlei Rolloff', gist: 'Asks for the E&O certificate by Dec 15.', received_at: '2026-11-25T10:00:00.000Z' },
      ],
      bast_read: 'Needs your certificate.',
      suggested_answer: null,
      draft_text: 'Hi Ashlei, attached.',
    });
    expect(out.has('i2')).toBe(false);
    expect(out.has('i3')).toBe(false);
  });

  it('never shows a draft Mike edited, and never breaks the board when the read fails', async () => {
    const db = fakeDb({
      asks: [ask({ id: 'a1', thread_id: 't2' })],
      owed: [{ user_id: 'mike', thread_key: `thread:${MIKE}:t2`, state: 'drafted', bast_read: null, suggested_answer: null, draft_text: 'His edit', mike_edited_at: new Date() }],
    });
    expect((await emailDetailsFor(db, 'mike', [row('i', `thread:${MIKE}:t2`)])).get('i')?.draft_text).toBeNull();
    const broken = { emailAsk: { findMany: async () => { throw new Error('down'); } }, homeOwedThread: { findMany: async () => [] } } as unknown as QuestDb;
    expect((await emailDetailsFor(broken, 'mike', [row('i', `thread:${MIKE}:t2`)])).size).toBe(0);
  });
});
