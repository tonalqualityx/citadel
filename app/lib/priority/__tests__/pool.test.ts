import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/home/load', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/home/load')>();
  return { ...real, loadThreads: vi.fn(), loadSiteIncidents: vi.fn() };
});
vi.mock('@/lib/work/home-guard', () => ({ handledAskIds: vi.fn() }));
vi.mock('@/lib/tasks/triage', () => ({ countTriage: vi.fn() }));
vi.mock('@/lib/services/user-timezone', () => ({ resolveUserTimezone: vi.fn(async () => 'America/New_York') }));
vi.mock('@/lib/oracle/projects/load-signals', () => ({ loadProjectSignalsWithoutNextStep: vi.fn() }));

import type { PrismaClient } from '@prisma/client';
import { loadSiteIncidents, loadThreads } from '@/lib/home/load';
import { handledAskIds } from '@/lib/work/home-guard';
import { countTriage } from '@/lib/tasks/triage';
import { loadProjectSignalsWithoutNextStep as loadProjectSignals } from '@/lib/oracle/projects/load-signals';
import { askKindOf, loadPool, projectMoney, waitsOnFromSignals, PLACEHOLDER_RE } from '../pool';
import { buildLines } from '../line';
import { noteRef } from '../ids';
import type { Blocker } from '@/lib/oracle/projects/blockers';

const MIKE = '3ecfb7be-20bb-43cb-9b4d-31c44337dc81';
const DOX = '1797579d-2c5e-42de-8366-c38be92ee1ae';
const NOW = new Date('2026-12-07T14:00:00.000Z'); // 9:00 New York
const P1 = '11111111-1111-4111-8111-111111111111';
const C1 = '22222222-2222-4222-8222-222222222222';
const T1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const T2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const T3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';

function taskRow(over: Record<string, unknown> = {}) {
  return {
    id: T1,
    title: 'Do the thing',
    description: null,
    status: 'not_started',
    tags: [],
    source: 'internal',
    created_at: new Date('2026-12-01T12:00:00.000Z'),
    created_by_id: DOX,
    client_id: null,
    project_id: null,
    site_id: null,
    estimated_minutes: null,
    energy_estimate: null,
    mystery_factor: 'none',
    battery_impact: 'average_drain',
    hard_due_at: null,
    hard_due_source: null,
    client: null,
    project: null,
    requested_by_contact: null,
    blocked_by: [],
    blocking: [],
    questions: [],
    ...over,
  };
}

interface Fake {
  tasks: ReturnType<typeof taskRow>[];
  questions: unknown[];
  events: unknown[];
  adminEvents: unknown[];
  learned: unknown[];
  comments: unknown[];
  contacts: unknown[];
  invoices: unknown[];
  projects: unknown[];
  linked: unknown[];
  users: unknown[];
  emails: unknown[];
}

function fakeDb(f: Partial<Fake> = {}) {
  const d: Fake = { tasks: [], questions: [], events: [], adminEvents: [], learned: [], comments: [], contacts: [], invoices: [], projects: [], linked: [], users: [], emails: [], ...f };
  const db = {
    task: { findMany: vi.fn(async (args: { where: Record<string, unknown> }) => (args.where.assignee_id ? d.tasks : d.linked)) },
    taskQuestion: { findMany: vi.fn(async (_args: { where: Record<string, unknown> }) => d.questions) },
    calendarEvent: { findMany: vi.fn(async (args: { where: { title?: unknown } }) => (args.where.title ? d.adminEvents : d.events)) },
    homeItemState: { findMany: vi.fn(async () => d.learned) },
    comment: { findMany: vi.fn(async () => d.comments) },
    clientContact: { findMany: vi.fn(async () => d.contacts) },
    clientInvoice: { findMany: vi.fn(async () => d.invoices) },
    project: { findMany: vi.fn(async () => d.projects) },
    user: { findMany: vi.fn(async () => d.users) },
    emailAsk: { findMany: vi.fn(async () => d.emails) },
  };
  return db as unknown as PrismaClient & typeof db;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadThreads).mockResolvedValue([]);
  vi.mocked(loadSiteIncidents).mockResolvedValue([]);
  vi.mocked(handledAskIds).mockResolvedValue({ ids: new Set(), sources: 0 });
  vi.mocked(countTriage).mockResolvedValue(0);
  vi.mocked(loadProjectSignals).mockResolvedValue([]);
});

describe('loadPool: tasks (spec 5, the ready_for_mike filters)', () => {
  it('asks for his ready tasks only: not_started or in_progress, or a review he owns that is not staged, unblocked, unheld, not waiting', async () => {
    const db = fakeDb();
    await loadPool(db, MIKE, NOW);
    const where = db.task.findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.assignee_id).toBe(MIKE);
    expect(where.is_deleted).toBe(false);
    expect(where.OR).toEqual([
      { status: { in: ['not_started', 'in_progress'] } },
      { status: 'review', staging_preview_url: null, OR: [{ reviewer_id: MIKE }, { reviewer_id: null }] },
    ]);
    const and = JSON.stringify(where.AND);
    expect(and).toContain('"blocked_by":{"none"');
    expect(and).toContain('"blocked_by_questions":{"none":{"state":"open"}}');
    expect(and).toContain('["quote","queue","suspended","done","cancelled"]');
    // a client proposal waiting for his yes is counted in the Triage item, never listed twice
    expect(and).toContain('{"NOT":{"is_deleted":false,"status":{"notIn":["triage","done","abandoned"]},"AND":[{"tags":{"has":"client-proposal"}},{"tags":{"has":"plan-approval"}}]}}');
  });

  it('turns a task into an item with its minutes, person, outside date and draft facts', async () => {
    const db = fakeDb({
      tasks: [
        taskRow({
          title: 'Send Jess the drafted reply',
          description: 'Hi Jess, the answer is [...] and more.',
          estimated_minutes: 20,
          tags: ['draft-incomplete'],
          source: 'email',
          client_id: C1,
          client: { id: C1, name: 'North Star Health' },
          requested_by_contact: { id: 'c-jess', name: 'Jess', email: 'jess@ns.org' },
          hard_due_at: new Date('2026-12-12T22:00:00.000Z'),
          hard_due_source: 'client_email',
        }),
      ],
      comments: [
        { task_id: T1, content: 'Find out whether the form can collect social security numbers safely ~ Bast', created_at: new Date('2026-12-06T00:00:00.000Z') },
        { task_id: T1, content: 'An older note', created_at: new Date('2026-12-05T00:00:00.000Z') },
      ],
    });
    const pool = await loadPool(db, MIKE, NOW);
    expect(pool.items).toHaveLength(1);
    const it0 = pool.items[0];
    expect(it0).toMatchObject({
      ref: `task:${T1}`,
      source: 'task',
      minutes: 20,
      minutes_basis: 'estimate',
      ask_kind: 'send',
      person: { key: 'contact:c-jess', name: 'Jess', type: 'contact' },
      waiting_since: '2026-12-01T12:00:00.000Z',
      due: { at: '2026-12-12T22:00:00.000Z', outside: true, source: 'client_email' },
    });
    expect(it0.facts.placeholder).toBe(true);
    expect(it0.facts.missing_answer).toBe('Find out whether the form can collect social security numbers safely');
    const [line] = buildLines(pool, NOW);
    expect(line.unit_key).toBe('person:contact:c-jess');
    expect(line.move?.text).toBe('Find out: whether the form can collect social security numbers safely');
  });

  it('minutes fall back from estimate to energy to the learned guess to 15', async () => {
    const db = fakeDb({
      tasks: [taskRow({ id: T1, energy_estimate: 2 }), taskRow({ id: T2 }), taskRow({ id: T3 })],
      learned: [{ item_key: `task:${T2}`, effort_minutes: 40 }],
    });
    const pool = await loadPool(db, MIKE, NOW);
    const by = new Map(pool.items.map((i) => [i.ref, i]));
    expect(by.get(`task:${T1}`)?.minutes_basis).toBe('energy');
    expect(by.get(`task:${T2}`)).toMatchObject({ minutes: 40, minutes_basis: 'learned' });
    expect(by.get(`task:${T3}`)).toMatchObject({ minutes: 15, minutes_basis: 'default' });
  });

  it('a task blocking a teammate makes that teammate the person waiting; one blocking an agent, the agent', async () => {
    const db = fakeDb({
      tasks: [
        taskRow({ id: T1, blocking: [{ id: 'x', assignee_id: 'sabeen', assignee: { id: 'sabeen', name: 'Sabeen' } }] }),
        taskRow({ id: T2, blocking: [{ id: 'y', assignee_id: DOX, assignee: { id: DOX, name: 'Dox' } }] }),
        taskRow({ id: T3 }),
      ],
    });
    const pool = await loadPool(db, MIKE, NOW);
    const by = new Map(pool.items.map((i) => [i.ref, i]));
    expect(by.get(`task:${T1}`)?.person).toEqual({ key: 'staff:sabeen', name: 'Sabeen', type: 'staff' });
    expect(by.get(`task:${T2}`)?.person).toEqual({ key: `agent:${DOX}`, name: 'Dox', type: 'agent' });
    expect(by.get(`task:${T3}`)?.person).toBeNull();
    expect(by.get(`task:${T3}`)?.waiting_since).toBeNull();
  });

  it('a task made from a client email waits since the email arrived, and a sales email makes it a lead (task e5780db3)', async () => {
    const db = fakeDb({
      tasks: [
        taskRow({
          title: 'Marcia Stankard: games on the SPRiTELEES site, reply ready for you',
          source: 'email',
          source_ref: '1a260c343e1cf1f3',
          created_at: new Date('2026-12-02T12:00:00.000Z'),
          client_id: C1,
          client: { id: C1, name: 'Marcia Stankard' },
        }),
      ],
      emails: [{ message_id: '1a260c343e1cf1f3', received_at: new Date('2026-12-02T09:00:00.000Z'), intent: 'sales', from_email: 'Marcia@Example.com', from_name: 'Marcia Stankard' }],
    });
    const pool = await loadPool(db, MIKE, NOW);
    const [item] = pool.items;
    expect(item.person).toMatchObject({ name: 'Marcia Stankard', type: 'lead' });
    expect(item.waiting_since).toBe('2026-12-02T09:00:00.000Z');
    expect(item.facts).toMatchObject({ lead: true, existing_client: true, from_email: 'marcia@example.com' });
  });

  it('a pitch to us from a non-client is never a lead and ranks with the venture it names (Mike, 2026-12-15)', async () => {
    const db = fakeDb({
      tasks: [taskRow({ source: 'email', source_ref: 'pitch1', title: 'Josh Becker: referral partnership idea, reply ready for you' })],
      emails: [{ message_id: 'pitch1', received_at: new Date('2026-12-06T09:00:00.000Z'), intent: 'sales', from_email: 'josh@x.com', from_name: 'Josh Becker', subject: 'Referral partnership idea for Kratom News Today', gist: null }],
    });
    const [item] = (await loadPool(db, MIKE, NOW)).items;
    expect(item.facts).toMatchObject({ lead: false, pitch: true, client_name: 'Kratom News Today' });
    expect(item.person?.type).toBe('contact');
  });

  it('holds tagged admin with no deadline before the admin day, and counts it', async () => {
    const db = fakeDb({ tasks: [taskRow({ id: T1, tags: ['personal'] }), taskRow({ id: T2, tags: ['personal'], hard_due_at: new Date('2026-12-10T17:00:00.000Z') })] });
    const pool = await loadPool(db, MIKE, NOW);
    expect(pool.held_for_admin_day).toBe(1);
    expect(pool.items.map((i) => i.ref)).toEqual([`task:${T2}`]);
  });
});

describe('loadPool: questions, threads, incidents, meetings, Triage', () => {
  it('an open question for him becomes an item; an agent asker is the person waiting', async () => {
    const db = fakeDb({
      questions: [
        {
          id: 'qqqqqqqq-qqqq-4qqq-8qqq-qqqqqqqqqqqq',
          question: 'Which hero image?',
          options: [{ id: 'a' }, { id: 'b' }],
          created_at: new Date('2026-12-05T12:00:00.000Z'),
          asked_by_user_id: DOX,
          asked_by_lane: 'dox',
          held_for_chat_at: null,
          task: { id: T1, project_id: P1, client_id: C1, site_id: null, client: { name: 'Trinity' } },
          project: null,
        },
      ],
      users: [{ id: DOX, name: 'Dox' }],
    });
    const pool = await loadPool(db, MIKE, NOW);
    const where = db.taskQuestion.findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where).toMatchObject({ state: 'open', asked_of_contact_id: null });
    expect(pool.items[0]).toMatchObject({ source: 'question', ask_kind: 'decide', minutes: 5, project_id: P1, person: { type: 'agent', name: 'Dox' } });
  });

  it('a thread owed his reply becomes an item; fyi asks, handled mail and young unknown threads do not', async () => {
    const ask = (over: Record<string, unknown>) => ({
      id: 'a1',
      message_id: 'm1',
      thread_id: 't1',
      account: 'mike@becomeindelible.com',
      from_name: 'Kue Chang',
      from_email: 'Kue@nerdherd.com',
      subject: 'Scheduling a meeting',
      gist: null,
      intent: null,
      is_urgent: false,
      state: 'open',
      client: { id: C1, name: 'Nerd Herd', status: 'active' },
      project: null,
      task_id: T2,
      arc_id: null,
      draft_url: null,
      draft_started_at: null,
      deep_link: 'https://mail',
      received_at: new Date('2026-12-04T15:00:00.000Z'),
      disposition: 'reply_mike',
      ...over,
    });
    vi.mocked(loadThreads).mockResolvedValue([
      { account: 'mike@becomeindelible.com', thread_id: 't1', asks: [ask({})] },
      { account: 'mike@becomeindelible.com', thread_id: 't2', asks: [ask({ id: 'a2', thread_id: 't2', disposition: 'fyi' })] },
      { account: 'mike@becomeindelible.com', thread_id: 't3', asks: [ask({ id: 'a3', thread_id: 't3' })] },
    ] as never);
    vi.mocked(handledAskIds).mockResolvedValue({ ids: new Set(['a3']), sources: 1 });
    const db = fakeDb({ linked: [{ id: T2, project_id: P1 }], contacts: [{ id: 'c-kue', name: 'Kue', email: 'kue@nerdherd.com', client_id: C1 }] });
    const pool = await loadPool(db, MIKE, NOW);
    expect(pool.items).toHaveLength(1);
    expect(pool.items[0]).toMatchObject({
      ref: 'thread:mike@becomeindelible.com:t1',
      source: 'thread',
      title: 'Reply to Kue: Scheduling a meeting',
      project_id: P1,
      person: { key: 'contact:c-kue', name: 'Kue', type: 'contact' },
      waiting_since: '2026-12-04T15:00:00.000Z',
      minutes: 10,
      ask_kind: 'answer',
    });
  });

  it('an open site incident becomes an item; a closed one does not', async () => {
    vi.mocked(loadSiteIncidents).mockResolvedValue([
      { site_id: 's1', domain: 'herbapumps.com', client_id: C1, client_name: 'Herba', source: 'kuma', ask_ids: [], started_at: new Date('2026-12-07T12:00:00.000Z'), last_checked_at: null, last_check_up: false, closed_at: null, close_reason: null, mail_links: [] },
      { site_id: 's2', domain: 'old.com', client_id: null, client_name: null, source: 'kuma', ask_ids: [], started_at: new Date('2026-12-06T12:00:00.000Z'), last_checked_at: null, last_check_up: true, closed_at: new Date('2026-12-06T13:00:00.000Z'), close_reason: 'answered', mail_links: [] },
    ]);
    const pool = await loadPool(fakeDb(), MIKE, NOW);
    expect(pool.items.map((i) => i.ref)).toEqual(['site:s1']);
    expect(pool.items[0].title).toBe('herbapumps.com is down');
  });

  it('a meeting today with someone outside becomes a prep item; an inside meeting does not', async () => {
    const db = fakeDb({
      events: [
        { id: 'e1', event_id: 'g1', title: 'Herba check in', starts_at: new Date('2026-12-07T18:00:00.000Z'), attendees: [{ email: 'mike@becomeindelible.com', self: true }, { email: 'pat@herba.com', display_name: 'Pat' }] },
        { id: 'e2', event_id: 'g2', title: 'Sabeen sync', starts_at: new Date('2026-12-07T19:30:00.000Z'), attendees: [{ email: 'sabeen@becomeindelible.com' }] },
      ],
      contacts: [{ email: 'pat@herba.com', client_id: C1, client: { name: 'Herba' } }],
    });
    const pool = await loadPool(db, MIKE, NOW);
    expect(pool.items).toHaveLength(1);
    expect(pool.items[0]).toMatchObject({ ref: noteRef('meeting:g1'), source: 'meeting', title: 'Refresh before the 1pm with Herba', client_id: C1, minutes: 10, ask_kind: 'read' });
  });

  it('Triage cards waiting fold into one item', async () => {
    vi.mocked(countTriage).mockResolvedValue(7);
    const pool = await loadPool(fakeDb(), MIKE, NOW);
    expect(pool.items).toHaveLength(1);
    expect(pool.items[0]).toMatchObject({ ref: noteRef('triage:2026-12-07'), title: 'Look over the Triage pile', facts: { triage_count: 7 } });
  });
});

describe('loadPool: project facts and money (spec 6.2)', () => {
  it('reads each project the items sit in, plus any asked for by id, from live signals', async () => {
    const P2 = '55555555-5555-4555-8555-555555555555';
    vi.mocked(loadProjectSignals).mockResolvedValue([
      { project: { id: P1 }, movement: { at: '2026-11-25T00:00:00.000Z', who: 'Mike', what: 'commented' }, blockers: [], candidate: null } as never,
      {
        project: { id: P2 },
        movement: null,
        blockers: [{ kind: 'client_approval', owner: { id: 'c', name: 'Brian', is_mike: false }, since: '2026-12-01T00:00:00.000Z' } as Blocker],
        candidate: null,
      } as never,
    ]);
    const db = fakeDb({
      tasks: [taskRow({ id: T1, project_id: P1, client_id: C1 })],
      projects: [
        { id: P1, name: 'Stronghold', type: 'project', client_id: C1, billing_type: 'fixed', budget_amount: 6000, scheduled_invoices: [{ amount_cached: 1500, trigger_type: 'time_based', due_on: null, sent_at: new Date(), status: 'sent' }], milestones: [], tasks: [{ id: T1 }] },
        { id: P2, name: 'VCDP', type: 'project', client_id: C1, billing_type: 'none', budget_amount: null, scheduled_invoices: [], milestones: [], tasks: [] },
      ],
    });
    const pool = await loadPool(db, MIKE, NOW, { projectIds: [P2] });
    expect(vi.mocked(loadProjectSignals).mock.lastCall?.[2]).toEqual({ ids: [P1, P2], anyKind: true });
    expect(pool.projects[P1]).toMatchObject({ name: 'Stronghold', money: { amount: 4500, basis: 'fixed_budget', at_finish: true }, last_movement_at: '2026-11-25T00:00:00.000Z', open_task_count: 1 });
    expect(pool.projects[P2]).toMatchObject({ money: { amount: null, basis: 'none' }, waits_on: { who: 'client', name: 'Brian' } });
    const lines = buildLines(pool, NOW);
    expect(lines.find((l) => l.unit_key === `project:${P2}`)?.move).toBeNull();
  });

  it('an item outside a project carries the unpaid invoice it names', async () => {
    const db = fakeDb({
      tasks: [taskRow({ id: T1, title: 'Chase invoice 1042 with Herba', client_id: C1, client: { id: C1, name: 'Herba' } }), taskRow({ id: T2, title: 'Fix the footer', client_id: C1, client: { id: C1, name: 'Herba' } })],
      invoices: [{ id: 'inv1', client_id: C1, doc_number: '1042', balance: 1200 }, { id: 'inv2', client_id: C1, doc_number: '1050', balance: 300 }],
    });
    const pool = await loadPool(db, MIKE, NOW);
    expect(pool.item_money).toEqual({ [`task:${T1}`]: { amount: 1200, invoice_id: 'inv1' } });
  });
});

describe('pool rules', () => {
  it('askKindOf reads the title', () => {
    expect(askKindOf('Send Kue the drafted reply')).toBe('send');
    expect(askKindOf('Mike, send the note')).toBe('send');
    expect(askKindOf('Review the MN Title estimate')).toBe('review');
    expect(askKindOf('Read the Gallery report')).toBe('read');
    expect(askKindOf('Answer Dan: Calendar')).toBe('answer');
    expect(askKindOf('Dox question: chase Dan another way')).toBe('decide');
    expect(askKindOf('Rotate the admin token')).toBe('do');
  });

  it('projectMoney: unsent scheduled invoices first, then milestones, then a fixed budget less invoiced; none is free; else unknown', () => {
    const base = { billing_type: 'fixed', type: 'project', budget_amount: 5000, scheduled: [], milestones: [] };
    expect(projectMoney({ ...base, scheduled: [{ amount_cached: 2000, trigger_type: 'status_change', due_on: null, sent_at: null, status: 'pending' }] })).toEqual({ amount: 2000, basis: 'scheduled_invoice', at_finish: true });
    expect(projectMoney({ ...base, scheduled: [{ amount_cached: 2000, trigger_type: 'time_based', due_on: new Date(), sent_at: null, status: 'pending' }] })).toEqual({ amount: 2000, basis: 'scheduled_invoice', at_finish: false });
    // A dated invoice beside a finish one: the whole amount is not released by finishing, so it is not "at the finish".
    expect(
      projectMoney({
        ...base,
        scheduled: [
          { amount_cached: 2000, trigger_type: 'status_change', due_on: null, sent_at: null, status: 'pending' },
          { amount_cached: 1000, trigger_type: 'time_based', due_on: new Date(), sent_at: null, status: 'pending' },
        ],
      })
    ).toEqual({ amount: 3000, basis: 'scheduled_invoice', at_finish: false });
    expect(projectMoney({ ...base, milestones: [{ billing_amount: 800, billing_status: 'pending' }, { billing_amount: 900, billing_status: 'invoiced' }] })).toEqual({ amount: 800, basis: 'milestone', at_finish: true });
    expect(projectMoney({ ...base, milestones: [{ billing_amount: 900, billing_status: 'invoiced' }] })).toEqual({ amount: 4100, basis: 'fixed_budget', at_finish: true });
    expect(projectMoney({ ...base, billing_type: 'none' })).toEqual({ amount: null, basis: 'none', at_finish: false });
    expect(projectMoney({ ...base, type: 'internal', billing_type: null })).toEqual({ amount: null, basis: 'none', at_finish: false });
    expect(projectMoney({ ...base, billing_type: 'hourly' })).toEqual({ amount: null, basis: 'unknown', at_finish: false });
  });

  it('waitsOnFromSignals: the top real blocker, never a stale or meeting flag, else the next step', () => {
    const b = (kind: string, owner: { id: string; name: string; is_mike: boolean }) => ({ kind, owner, since: '2026-12-01T00:00:00.000Z' }) as Blocker;
    expect(waitsOnFromSignals([b('stale', { id: MIKE, name: 'Mike', is_mike: true }), b('someone_else', { id: 'sab', name: 'Sabeen', is_mike: false })], null, MIKE)).toMatchObject({ who: 'staff', name: 'Sabeen' });
    expect(waitsOnFromSignals([b('decision', { id: MIKE, name: 'Mike', is_mike: true })], null, MIKE)).toMatchObject({ who: 'mike' });
    expect(waitsOnFromSignals([b('client_email', { id: 'x', name: 'Dan', is_mike: false })], null, MIKE)).toMatchObject({ who: 'client', name: 'Dan' });
    expect(waitsOnFromSignals([b('someone_else', { id: DOX, name: 'Dox', is_mike: false })], null, MIKE)).toMatchObject({ who: 'agent' });
    expect(waitsOnFromSignals([b('stale', { id: MIKE, name: 'Mike', is_mike: true })], { task: { created_at: '2026-12-02T00:00:00.000Z' }, assignee: { id: DOX, name: 'Dox' } } as never, MIKE)).toEqual({ who: 'agent', name: 'Dox', since: '2026-12-02T00:00:00.000Z' });
    expect(waitsOnFromSignals([], null, MIKE)).toEqual({ who: 'nobody', name: null, since: null });
  });

  it('a placeholder is [...], TBD, XX or {{', () => {
    for (const s of ['The answer is [...]', 'Price TBD', 'Call XX', 'Hi {{name}}']) expect(PLACEHOLDER_RE.test(s)).toBe(true);
    for (const s of ['A fine draft', 'XXL shirts', 'tbd in lower case is fine']) expect(PLACEHOLDER_RE.test(s)).toBe(false);
  });
});
