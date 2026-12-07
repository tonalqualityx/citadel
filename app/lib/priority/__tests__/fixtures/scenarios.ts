/**
 * The ten scenarios on the priority home card (https://citadel.becomeindelible.com/tasks/fcffaa0a-c7a6-4fe0-a207-d9b8a599d9bf),
 * written as pool items from the scenario text (spec ~/Documents/projects/priority-rework/spec.md 7.7). Each item carries raw
 * facts: client, tier (through the clients and sites below), minutes, who waits and since when, money, deadline. A
 * `priority:<kind>` tag appears only where the data could not show the fact (our own mistake, a long bet, potential income,
 * an item that may no longer be true).
 *
 * `expected` is Mike's order from his ranking comment and its corrections, as the order the day runs (the `now` group, then
 * today in the day's order, then everything else by rank). Each entry is a group of unit labels whose order among themselves
 * is free; a label is the letters of the unit's members. `floating` letters are not placed (Mike said they could go
 * anywhere). `absent` letters are not in the pool, with the reason.
 */
import type { DayCalendar, DayEvent, PoolItem, PoolProject, RankClient, RankSite } from '../../types';

export const TZ = 'America/New_York';

// ---------------------------------------------------------------------------------------------------------------------
// Clients and sites (the tiers Mike named, question 19)
// ---------------------------------------------------------------------------------------------------------------------

const REVIEWED = '2026-12-07T00:00:00.000Z';

function client(name: string, tier: number | null, opts: { parent?: string; internal?: boolean } = {}): RankClient {
  return { name, tier: tier ?? 2, tier_reviewed_at: tier === null ? null : REVIEWED, parent_agency_id: opts.parent ?? null, internal: !!opts.internal };
}

export const CLIENTS: Record<string, RankClient> = {
  nerdherd: client('Nerd Herd', 1),
  thermalnetics: client('Thermalnetics', null, { parent: 'nerdherd' }),
  long: client('LONG', null, { parent: 'nerdherd' }),
  griswold: client('Griswold Controls', null, { parent: 'nerdherd' }),
  mntitle: client('MN Title Solutions', 2, { parent: 'nerdherd' }),
  herba: client('Herba Pumps', 1),
  bootleggers: client('Bootleggers', 1),
  vtstandard: client('VT Standard', 1),
  northstar: client('North Star', 1),
  trinity: client('Trinity (Stronghold)', 2),
  jack: client('Jack Gaughan', 2),
  vcdp: client('VCDP', 2),
  lifeline: client('Lifeline', 2),
  vault: client('The Vault', 3),
  bearridge: client('Bearridge Books', 3),
  wildbeauty: client('Wild Beauty', null),
  saiph: client('Saiph', null),
  other: client('A client', null),
  smallsite: client('A low traffic client', 2),
  indelible: client('Indelible', null, { internal: true }),
};

function site(client_id: string, update_window: 'off_hours' | 'any_time' = 'off_hours'): RankSite {
  return { client_id, tier: 2, tier_reviewed_at: null, update_window };
}

export const SITES: Record<string, RankSite> = {
  'northstar-site': site('northstar'),
  'herba-site': site('herba'),
  'bootleggers-site': site('bootleggers'),
  'vt-site': site('vtstandard'),
  'griswold-site': site('griswold'),
  'lifeline-site': site('lifeline'),
  'small-site': site('smallsite', 'any_time'),
};

// ---------------------------------------------------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------------------------------------------------

export interface ScenarioItem extends PoolItem {
  letter: string;
}

export function item(scenario: number, letter: string, over: Partial<PoolItem> & { title: string }): ScenarioItem {
  return {
    letter,
    ref: `task:s${scenario}-${letter.toLowerCase()}`,
    source: 'task',
    client_id: null,
    project_id: null,
    site_id: null,
    person: null,
    waiting_since: null,
    created_at: '2026-12-01T15:00:00.000Z',
    due: null,
    minutes: 15,
    minutes_basis: 'estimate',
    ask_kind: 'do',
    tags: [],
    facts: {},
    ...over,
  };
}

function thread(scenario: number, letter: string, over: Partial<PoolItem> & { title: string }): ScenarioItem {
  return item(scenario, letter, { ref: `thread:mike@becomeindelible.com:s${scenario}-${letter.toLowerCase()}`, source: 'thread', ask_kind: 'answer', ...over });
}

function question(scenario: number, letter: string, over: Partial<PoolItem> & { title: string }): ScenarioItem {
  return item(scenario, letter, { ref: `question:s${scenario}-${letter.toLowerCase()}`, source: 'question', ask_kind: 'decide', minutes: 5, ...over });
}

function contact(key: string, name: string): PoolItem['person'] {
  return { key: `contact:${key}`, name, type: 'contact' };
}

function lead(email: string, name: string): PoolItem['person'] {
  return { key: `email:${email}`, name, type: 'lead' };
}

function staff(key: string, name: string): PoolItem['person'] {
  return { key: `staff:${key}`, name, type: 'staff' };
}

function agent(key: string, name: string): PoolItem['person'] {
  return { key: `agent:${key}`, name, type: 'agent' };
}

function project(id: string, name: string, client_id: string | null, over: Partial<PoolProject> = {}): PoolProject {
  return {
    project_id: id,
    name,
    client_id,
    money: { amount: null, basis: 'unknown', at_finish: false },
    last_movement_at: '2026-11-30T15:00:00.000Z',
    waits_on: { who: 'mike', name: null, since: null },
    open_task_count: 6,
    ...over,
  };
}

function event(id: string, title: string, starts_at: string, ends_at: string, external: boolean, isClient = false): DayEvent {
  return { event_id: id, title, starts_at, ends_at, all_day: false, external, client: isClient };
}

export function calendar(over: Partial<DayCalendar> = {}): DayCalendar {
  return { events: [], away_windows: [], board_days: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'], last_morning_run_at: null, open_asks_received: [], ...over };
}

const INTERNAL = { internal: true, client_name: 'Indelible' };
const IN_PROGRESS_INTERNAL = { ...INTERNAL, project_status: 'in_progress', project_type: 'internal' };

export interface Scenario {
  id: number;
  name: string;
  /** Where Mike's ranking is: the home card comment. */
  source: string;
  now: string;
  items: ScenarioItem[];
  projects: Record<string, PoolProject>;
  calendar: DayCalendar;
  upcoming_meeting_emails: string[];
  held_for_admin_day?: number;
  expected: string[][];
  floating?: string[];
  absent?: Record<string, string>;
  /**
   * Where ladder v2 as written in the spec disagrees with Mike's order (spec 7.7: "ask Dox with the scenario and the two
   * items; do not reorder alone"). The test asserts `ladder` so the gap stays visible and marks Mike's order as todo until
   * Dox answers `question` and the rung table changes.
   */
  pending?: { question: string; ladder: string[][] };
}

// ---------------------------------------------------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------------------------------------------------

export const SCENARIOS: Scenario[] = [
  {
    id: 1,
    name: 'Friday afternoon, the live slate as Mike corrected it (Dec 4)',
    source: 'home card comments of 2026-12-04 20:17 (corrections) and 21:24 (ranking)',
    now: '2026-12-04T19:30:00.000Z', // Fri 14:30 ET, about an hour and a half
    projects: {
      'p-northstar': project('p-northstar', 'North Star calendar swap', 'northstar', { open_task_count: 4 }),
    },
    items: [
      // A and F: "North Star plugin switch and email, re-enable the updates while I'm in there"; one unit.
      item(1, 'A', { title: 'Switch the North Star calendar plugin and tell Jessica', client_id: 'northstar', site_id: 'northstar-site', project_id: 'p-northstar', person: contact('jessica', 'Jessica'), waiting_since: '2026-12-01T15:00:00.000Z', minutes: 5, facts: { task_source: 'email', client_name: 'North Star' } }),
      item(1, 'F', { title: 'Re-enable Automate in WPMU DEV for North Star', client_id: 'northstar', site_id: 'northstar-site', project_id: 'p-northstar', created_at: '2026-08-12T15:00:00.000Z', minutes: 2, facts: { client_name: 'North Star' } }),
      // B: Kue's two emails, both needing Mike to find something out; one person unit.
      thread(1, 'B', { title: 'Reply to Kue: times for the LONG FAQ schema call', client_id: 'nerdherd', person: contact('kue', 'Kue'), waiting_since: '2026-12-03T15:00:00.000Z', minutes: 5, facts: { client_name: 'Nerd Herd' } }),
      thread(1, 'B2', { title: 'Reply to Kue: the SSN form and his other asks', client_id: 'nerdherd', person: contact('kue', 'Kue'), waiting_since: '2026-12-03T16:00:00.000Z', minutes: 30, tags: ['draft-incomplete'], facts: { client_name: 'Nerd Herd' } }),
      item(1, 'C', { title: 'Sort out the Thermalnetics weekly report', client_id: 'thermalnetics', minutes: 5, facts: { client_name: 'Thermalnetics', report_due_at: '2026-12-04T22:00:00.000Z' } }),
      item(1, 'E', { title: 'Apply the Bootleggers checkout protection: Cloudflare rules and Turnstile keys', client_id: 'bootleggers', site_id: 'bootleggers-site', tags: ['security'], created_at: '2026-09-21T15:00:00.000Z', minutes: 30, facts: { client_name: 'Bootleggers' } }),
      item(1, 'G', { title: 'Pick the t-shirt store options to build', tags: ['priority:long-bet'], minutes: 15, facts: INTERNAL }),
    ],
    calendar: calendar(),
    upcoming_meeting_emails: [],
    expected: [['AF'], ['BB2'], ['C'], ['E'], ['G']],
    absent: { D: 'Payroll was already done (Mike: "Payroll is done and has been for days"); the closer closes such cards.' },
  },
  {
    id: 2,
    name: 'Monday Dec 7, 9am, until about 2:15',
    source: 'home card comments of 2026-12-04 21:57 (ranking) and 2026-12-05 02:40 (nudge correction)',
    now: '2026-12-07T14:00:00.000Z',
    projects: {
      'p-vcdp': project('p-vcdp', 'VCDP site', 'vcdp', { money: { amount: 3000, basis: 'milestone', at_finish: true }, open_task_count: 1, waits_on: { who: 'client', name: 'Dan', since: '2026-12-01T15:00:00.000Z' } }),
      'p-stronghold': project('p-stronghold', 'Stronghold', 'trinity', { money: { amount: 4500, basis: 'scheduled_invoice', at_finish: true }, open_task_count: 20, waits_on: { who: 'client', name: 'Brian', since: '2026-11-20T15:00:00.000Z' } }),
    },
    items: [
      item(2, 'A', { title: 'Review the MN Title report and decide what to quote', client_id: 'nerdherd', minutes: 20, due: { at: '2026-12-08T22:00:00.000Z', outside: true, source: 'Kue' }, facts: { client_name: 'Nerd Herd' } }),
      item(2, 'B', { title: 'Rotate the admin Citadel token', tags: ['security'], created_at: '2026-10-22T15:00:00.000Z', minutes: 10, facts: INTERNAL }),
      item(2, 'C', { title: 'Hosting recovery emails: send or drop each', minutes: 30, facts: INTERNAL }),
      item(2, 'D', { title: 'Nudge Dan for the vcdp.org DNS records', client_id: 'vcdp', project_id: 'p-vcdp', minutes: 5, facts: { client_name: 'VCDP' } }),
      item(2, 'E', { title: 'Add a spam check to the Lifeline contact form', client_id: 'lifeline', site_id: 'lifeline-site', tags: ['security'], created_at: '2026-09-15T15:00:00.000Z', minutes: 10, facts: { client_name: 'Lifeline' } }),
      item(2, 'F', { title: 'Herba Pumps checkout has thrown an error since 6am', client_id: 'herba', site_id: 'herba-site', person: staff('sabeen', 'Sabeen'), waiting_since: '2026-12-07T13:30:00.000Z', created_at: '2026-12-07T13:30:00.000Z', minutes: 30, facts: { client_name: 'Herba Pumps' } }),
      thread(2, 'G', { title: 'Reply to Brian: a call this week about the store launch?', client_id: 'trinity', project_id: 'p-stronghold', person: contact('brian', 'Brian'), waiting_since: '2026-12-07T13:00:00.000Z', minutes: 2, facts: { client_name: 'Trinity' } }),
      thread(2, 'H', { title: 'Reply to the audit prospect: a rebuild quote', person: lead('prospect@example.com', 'A prospect'), waiting_since: '2026-12-07T12:00:00.000Z', minutes: 45, facts: { lead: true, from_email: 'prospect@example.com' } }),
      item(2, 'I', { title: 'Go through the Erick meeting asks', client_id: 'bootleggers', tags: ['priority:proactive-paid'], minutes: 30, facts: { client_name: 'Bootleggers' } }),
    ],
    calendar: calendar({ events: [event('s2-leave', 'Leave for pickup', '2026-12-07T19:30:00.000Z', '2026-12-07T20:30:00.000Z', false)] }),
    upcoming_meeting_emails: [],
    expected: [['F'], ['D'], ['H'], ['A'], ['G'], ['I'], ['C'], ['E'], ['B']],
  },
  {
    id: 3,
    name: 'Wednesday Dec 9, 8:30am, leaving at 2:30',
    source: 'home card comments of 2026-12-05 19:24 (ranking) and 19:28 (item D)',
    now: '2026-12-09T13:30:00.000Z',
    projects: {
      'p-rework': project('p-rework', 'Priority rework', 'indelible', { money: { amount: null, basis: 'none', at_finish: false } }),
    },
    items: [
      item(3, 'A', { title: 'Fix the VT Standard calendar page showing last week\'s events', client_id: 'vtstandard', site_id: 'vt-site', person: contact('morgan', 'Morgan'), waiting_since: '2026-12-09T12:00:00.000Z', tags: ['priority:own-mistake'], minutes: 30, facts: { task_source: 'email', client_name: 'VT Standard' } }),
      item(3, 'B', { ref: 'site:griswold-site', source: 'site_incident', title: 'griswoldcontrols.com is down', client_id: 'griswold', site_id: 'griswold-site', created_at: '2026-12-09T12:50:00.000Z', facts: { incident: true, client_name: 'Griswold Controls' } }),
      item(3, 'C', { title: 'Rotate the SendGrid key exposed in a public GitHub repo', client_id: 'other', minutes: 15, created_at: '2026-12-09T13:00:00.000Z', facts: { client_name: 'A client' } }),
      item(3, 'D', { title: 'Find the 2026 health insurance premium figures for Keeler CPA', tags: ['business-admin'], due: { at: '2026-12-15T22:00:00.000Z', outside: true, source: 'Keeler CPA payroll close' }, created_at: '2026-11-20T15:00:00.000Z', minutes: 15, facts: INTERNAL }),
      thread(3, 'E', { title: 'Reply to Jack: swap the home page photo', client_id: 'jack', person: contact('jack', 'Jack'), waiting_since: '2026-12-09T12:30:00.000Z', minutes: 5, facts: { client_name: 'Jack Gaughan' } }),
      item(3, 'F', { title: 'Review the check-in rebuild', project_id: 'p-rework', minutes: 30, facts: IN_PROGRESS_INTERNAL }),
      thread(3, 'G', { title: 'Reply to Dan\'s referral: a new site for a nonprofit', person: lead('referral@example.org', 'A referral'), waiting_since: '2026-12-09T13:00:00.000Z', minutes: 5, facts: { lead: true, from_email: 'referral@example.org' } }),
      item(3, 'H', { title: 'Wild Beauty: launch, resolve the compromised live WP before cutover', client_id: 'wildbeauty', tags: ['priority:clutter'], created_at: '2026-07-30T15:00:00.000Z', minutes: 15, facts: { client_name: 'Wild Beauty' } }),
      item(3, 'I', { title: 'Pick the t-shirt store names', tags: ['priority:long-bet'], minutes: 15, facts: INTERNAL }),
    ],
    calendar: calendar({ events: [event('s3-leave', 'Leave for RADs practice', '2026-12-09T19:30:00.000Z', '2026-12-09T21:00:00.000Z', false)] }),
    upcoming_meeting_emails: [],
    expected: [['B'], ['C'], ['A'], ['G'], ['E'], ['D'], ['F'], ['I'], ['H']],
  },
  {
    id: 4,
    name: 'Thursday Dec 10, 9am, a quiet day, leaving at 3',
    source: 'home card comment of 2026-12-06 17:51',
    now: '2026-12-10T14:00:00.000Z',
    projects: {
      'p-stronghold': project('p-stronghold', 'Stronghold', 'trinity', { money: { amount: 4500, basis: 'scheduled_invoice', at_finish: true }, open_task_count: 2, waits_on: { who: 'client', name: 'Brian', since: '2026-11-20T15:00:00.000Z' } }),
      'p-replies': project('p-replies', 'Email replies', 'indelible', { money: { amount: null, basis: 'none', at_finish: false } }),
    },
    items: [
      thread(4, 'A', { title: 'Reply to Brian: any update on the store?', client_id: 'trinity', project_id: 'p-stronghold', person: contact('brian', 'Brian'), waiting_since: '2026-12-10T13:00:00.000Z', minutes: 5, facts: { client_name: 'Trinity' } }),
      item(4, 'B', { title: 'Sign and scan Riley\'s FIRST consent form', tags: ['personal'], due: { at: '2026-12-11T22:00:00.000Z', outside: true, source: 'Coach Gray' }, minutes: 10, facts: INTERNAL }),
      item(4, 'C', { title: 'Look over the VT Standard monthly report', client_id: 'vtstandard', minutes: 10, facts: { client_name: 'VT Standard', report_due_at: '2026-12-10T22:00:00.000Z' } }),
      item(4, 'D', { title: 'Offer Bearridge Books the move to Bedrock', client_id: 'bearridge', created_at: '2026-12-02T15:00:00.000Z', minutes: 15, facts: { client_name: 'Bearridge Books' } }),
      thread(4, 'E', { title: 'Reply to Kue: a quick look at the Thermalnetics product page layout', client_id: 'thermalnetics', person: contact('kue', 'Kue'), waiting_since: '2026-12-10T13:30:00.000Z', minutes: 20, facts: { client_name: 'Thermalnetics' } }),
      item(4, 'F', { title: 'First session on the reply scenarios card', project_id: 'p-replies', minutes: 45, facts: IN_PROGRESS_INTERNAL }),
      item(4, 'G', { title: 'Say which of the 77 old QuickBooks invoices to close', created_at: '2026-11-26T15:00:00.000Z', minutes: 30, facts: INTERNAL }),
      thread(4, 'H', { title: 'Reply to Lifeline: two spam submissions came through the form', client_id: 'lifeline', site_id: 'lifeline-site', person: contact('lifeline', 'Lifeline'), waiting_since: '2026-12-10T12:30:00.000Z', minutes: 10, tags: ['client-raised'], facts: { client_name: 'Lifeline' } }),
    ],
    calendar: calendar({ events: [event('s4-leave', 'Leave for an appointment', '2026-12-10T20:00:00.000Z', '2026-12-10T21:00:00.000Z', false)] }),
    upcoming_meeting_emails: [],
    expected: [['A'], ['E'], ['B'], ['H'], ['C'], ['F'], ['D'], ['G']],
    pending: {
      question:
        'Mike puts B (Riley\'s form, due inside 48 hours) before H (Lifeline\'s two spam submissions, raised by the client today). The spec places proactive work a client raised at client_waiting (rung 10), above admin_48h (rung 12), so H ranks first. Recommendation: a client_raised rung just under admin_48h ("climbs the ladder a bit").',
      ladder: [['A'], ['E'], ['H'], ['B'], ['C'], ['F'], ['D'], ['G']],
    },
  },
  {
    id: 5,
    name: 'Monday Dec 14, 10am, a prospect meeting at 1pm',
    source: 'home card comment of 2026-12-06 18:02',
    now: '2026-12-14T15:00:00.000Z',
    projects: {
      'p-jack': project('p-jack', 'Jack Gaughan site', 'jack', { money: { amount: 3000, basis: 'milestone', at_finish: true }, open_task_count: 1, waits_on: { who: 'mike', name: null, since: null } }),
      'p-saiph': project('p-saiph', 'Saiph build', 'saiph'),
    },
    items: [
      item(5, 'A', { title: 'Riley\'s FIRST form, due at practice tonight', tags: ['personal'], due: { at: '2026-12-14T23:00:00.000Z', outside: true, source: 'practice' }, minutes: 10, facts: INTERNAL }),
      thread(5, 'B', { title: 'Reply to Herba: a quote for a January sale landing page', client_id: 'herba', person: contact('herba', 'Herba'), waiting_since: '2026-12-14T14:00:00.000Z', due: { at: '2026-12-16T22:00:00.000Z', outside: true, source: 'Herba' }, minutes: 30, facts: { client_name: 'Herba Pumps' } }),
      question(5, 'C', { title: 'Saiph build: choose between two options', client_id: 'saiph', project_id: 'p-saiph', person: agent('bast', 'Bast'), waiting_since: '2026-12-14T13:00:00.000Z', facts: { asked_by_agent: true, client_name: 'Saiph' } }),
      item(5, 'D', { title: 'Move the Jack Gaughan domain into Cloudflare', client_id: 'jack', project_id: 'p-jack', minutes: 20, facts: { client_name: 'Jack Gaughan' } }),
      item(5, 'E', { ref: 'note:s5-e', source: 'meeting', title: 'Refresh before the 1pm with the prospect', minutes: 15, ask_kind: 'read', facts: { event_id: 's5-meeting', client_meeting: false } }),
      item(5, 'F', { title: 'Write up the new Citadel idea', minutes: 30, facts: INTERNAL }),
      item(5, 'G', { title: 'Approve the note about a declined hosting renewal', client_id: 'other', minutes: 5, facts: { client_name: 'A client' } }),
      question(5, 'H', { title: 'Sabeen: how should we handle the client request?', client_id: 'other', person: staff('sabeen', 'Sabeen'), waiting_since: '2026-12-14T14:30:00.000Z', minutes: 10, facts: { client_name: 'A client' } }),
    ],
    calendar: calendar({ events: [event('s5-meeting', 'Call with a prospect', '2026-12-14T18:00:00.000Z', '2026-12-14T19:00:00.000Z', true)] }),
    upcoming_meeting_emails: [],
    expected: [['H'], ['D'], ['C'], ['B'], ['A'], ['E'], ['G'], ['F']],
  },
  {
    id: 6,
    name: 'Wednesday Dec 16, 9am, clear until 4, a Saiph milestone Friday',
    source: 'home card comment of 2026-12-06 20:10, with question 23 (comment of 2026-12-07 02:15)',
    now: '2026-12-16T14:00:00.000Z',
    projects: {
      'p-saiph': project('p-saiph', 'Saiph billing', 'saiph'),
      'p-vcdp': project('p-vcdp', 'VCDP calendar rebuild', 'vcdp', { open_task_count: 5 }),
    },
    items: [
      item(6, 'A', { title: 'Review the Saiph billing flow', client_id: 'saiph', project_id: 'p-saiph', minutes: 180, due: { at: '2026-12-18T22:00:00.000Z', outside: true, source: 'Saiph milestone' }, facts: { client_name: 'Saiph' } }),
      thread(6, 'B', { title: 'Reply to Dan: where does the calendar rebuild stand?', client_id: 'vcdp', project_id: 'p-vcdp', person: contact('dan', 'Dan'), waiting_since: '2026-12-16T13:00:00.000Z', minutes: 5, facts: { client_name: 'VCDP', has_draft: true } }),
      item(6, 'C', { title: 'Write Bootleggers a short update', client_id: 'bootleggers', minutes: 20, facts: { client_name: 'Bootleggers' } }),
      item(6, 'D', { ref: 'note:s6-triage', title: 'Look over the Triage pile', minutes: 30, ask_kind: 'decide', facts: { triage: true, internal: true } }),
      item(6, 'E', { title: 'Nudge the audit prospect from three weeks ago', minutes: 10, facts: { lead: true } }),
      item(6, 'G', { title: 'Approve the plugin updates for a medium-risk flaw on 6 client sites', client_id: 'nerdherd', tags: ['security'], minutes: 10, created_at: '2026-12-16T12:00:00.000Z', facts: { client_name: 'Nerd Herd' } }),
      item(6, 'H', { title: 'Thermalnetics weekly update for Kue', client_id: 'thermalnetics', minutes: 20, facts: { client_name: 'Thermalnetics', report_due_at: '2026-12-16T22:00:00.000Z' } }),
    ],
    calendar: calendar({
      events: [
        event('s6-call', 'Call at 4', '2026-12-16T21:00:00.000Z', '2026-12-16T22:00:00.000Z', false),
        event('s6-admin', 'Admin day', '2026-12-18T14:00:00.000Z', '2026-12-18T22:00:00.000Z', false),
      ],
    }),
    upcoming_meeting_emails: [],
    held_for_admin_day: 1,
    expected: [['B'], ['A'], ['E'], ['H'], ['D'], ['G'], ['C']],
    absent: { F: 'Personal admin with a deadline after the next admin day is held for that day (question 23, Mike: "let\'s go for putting it on the admin day"); the pool counts it, not lists it.' },
  },
  {
    id: 7,
    name: 'Tuesday Dec 15, 5:30am, meetings at 10 and 2',
    source: 'home card comment of 2026-12-06 20:33',
    now: '2026-12-15T10:30:00.000Z',
    projects: {
      'p-herba': project('p-herba', 'Herba January landing page', 'herba', { money: { amount: 2500, basis: 'fixed_budget', at_finish: true }, open_task_count: 5 }),
      'p-jack': project('p-jack', 'Jack Gaughan site', 'jack', { money: { amount: null, basis: 'none', at_finish: false }, open_task_count: 1, waits_on: { who: 'client', name: 'Jack', since: '2026-12-06T15:00:00.000Z' } }),
      'p-portfolio': project('p-portfolio', 'Portfolio refresh', 'indelible', { money: { amount: null, basis: 'none', at_finish: false } }),
    },
    items: [
      item(7, 'A', { title: 'Write the plan for Herba\'s January landing page', client_id: 'herba', project_id: 'p-herba', minutes: 150, facts: { client_name: 'Herba Pumps' } }),
      thread(7, 'B', { title: 'Reply to Meredith: the promo did not show this weekend', client_id: 'bootleggers', site_id: 'bootleggers-site', person: contact('meredith', 'Meredith'), waiting_since: '2026-12-15T11:00:00.000Z', minutes: 15, facts: { client_name: 'Bootleggers' } }),
      item(7, 'C', { title: 'Nudge Jack: does the staged site look right?', client_id: 'jack', project_id: 'p-jack', minutes: 5, facts: { client_name: 'Jack Gaughan' } }),
      item(7, 'D', { ref: 'note:s7-d', source: 'meeting', title: 'Refresh before the 10am with the prospect', minutes: 20, ask_kind: 'read', facts: { event_id: 's7-prospect', client_meeting: false } }),
      item(7, 'E', { title: 'Prep for the 2pm design critique with Lisa', minutes: 10, facts: INTERNAL }),
      item(7, 'F', { title: 'Add three finished sites to the portfolio and LinkedIn', project_id: 'p-portfolio', minutes: 45, facts: IN_PROGRESS_INTERNAL }),
      thread(7, 'G', { title: 'Reply to VT Standard: a quote for an interactive map', client_id: 'vtstandard', person: contact('vt', 'VT Standard'), waiting_since: '2026-12-14T20:00:00.000Z', minutes: 30, facts: { client_name: 'VT Standard' } }),
      item(7, 'H', { title: 'Run the plugin updates for last week\'s security flaw', client_id: 'smallsite', site_id: 'small-site', tags: ['security'], created_at: '2026-12-09T15:00:00.000Z', minutes: 10, facts: { client_name: 'A low traffic client' } }),
    ],
    calendar: calendar({
      events: [
        event('s7-prospect', 'Call with a prospect', '2026-12-15T15:00:00.000Z', '2026-12-15T16:00:00.000Z', true),
        event('s7-lisa', 'Design critique with Lisa', '2026-12-15T19:00:00.000Z', '2026-12-15T20:00:00.000Z', false),
      ],
    }),
    upcoming_meeting_emails: [],
    // Mike: "This is also a fine time for the Jack Gaughan check in. It really doesn't actually matter between 5 and 6 at this point."
    expected: [['A'], ['G'], ['B'], ['D'], ['C', 'H'], ['F'], ['E']],
  },
  {
    id: 8,
    name: 'Friday Dec 18, 7am, slept badly, low energy',
    source: 'home card comment of 2026-12-06 20:53',
    now: '2026-12-18T12:00:00.000Z',
    projects: {
      'p-saiph': project('p-saiph', 'Saiph review', 'saiph'),
    },
    items: [
      item(8, 'A', { title: 'Saiph review, part two', client_id: 'saiph', project_id: 'p-saiph', minutes: 120, due: { at: '2026-12-21T22:00:00.000Z', outside: true, source: 'Saiph milestone' }, facts: { client_name: 'Saiph' } }),
      item(8, 'B', { title: 'Review Lisa\'s design before Monday\'s client presentation', client_id: 'other', person: staff('lisa', 'Lisa'), waiting_since: '2026-12-17T20:00:00.000Z', minutes: 30, facts: { client_name: 'A client', blocking_staff: true } }),
      thread(8, 'C', { title: 'Reply to the lead who booked Tuesday: pricing ahead of the call', person: lead('booked@example.com', 'A lead'), waiting_since: '2026-12-17T22:00:00.000Z', minutes: 20, facts: { lead: true, from_email: 'booked@example.com' } }),
      item(8, 'D', { title: 'Thermalnetics weekly update for Kue', client_id: 'thermalnetics', minutes: 20, facts: { client_name: 'Thermalnetics', report_due_at: '2026-12-18T22:00:00.000Z' } }),
      item(8, 'E', { title: 'Fix the Secret Santa app before tonight\'s draw', tags: ['personal'], due: { at: '2026-12-19T01:00:00.000Z', outside: true, source: 'the draw' }, minutes: 30, facts: INTERNAL }),
      question(8, 'F', { title: 'Tap the three report decisions', person: agent('bast', 'Bast'), waiting_since: '2026-12-17T15:00:00.000Z', minutes: 10, facts: { asked_by_agent: true } }),
      item(8, 'G', { title: 'Send December\'s retainer invoices', minutes: 20, facts: INTERNAL }),
      item(8, 'H', { title: 'Pick a time for a planning call with Sabeen', minutes: 30, facts: INTERNAL }),
    ],
    calendar: calendar(),
    upcoming_meeting_emails: ['booked@example.com'],
    // Mike: "Likely start with the design review" ... A "could slot in anywhere in this list" ... "Honestly, most of this
    // list could happen in just about any order."
    expected: [['B'], ['C', 'D', 'E', 'F', 'G', 'H']],
    floating: ['A'],
  },
  {
    id: 9,
    name: 'Monday Dec 21, 8:30am, a short week before Christmas',
    source: 'home card comment of 2026-12-06 21:18',
    now: '2026-12-21T13:30:00.000Z',
    projects: {
      'p-stronghold': project('p-stronghold', 'Stronghold', 'trinity', { money: { amount: 4500, basis: 'scheduled_invoice', at_finish: true }, open_task_count: 2, last_movement_at: '2026-12-03T15:00:00.000Z', waits_on: { who: 'mike', name: null, since: '2026-12-03T15:00:00.000Z' } }),
      'p-rework': project('p-rework', 'Priority rework', 'indelible', { money: { amount: null, basis: 'none', at_finish: false } }),
    },
    items: [
      thread(9, 'A', { title: 'Reply to a website form: a site rebuild', person: lead('form@example.com', 'A lead'), waiting_since: '2026-12-21T13:20:00.000Z', minutes: 10, facts: { lead: true, from_email: 'form@example.com' } }),
      // B, C and D: "all part of the same thing and I would group them together"; one project unit.
      question(9, 'B', { title: 'Set a new target date for Stronghold, or say what\'s left out?', client_id: 'trinity', project_id: 'p-stronghold', person: agent('dox', 'Dox'), waiting_since: '2026-12-14T15:00:00.000Z', facts: { asked_by_agent: true, client_name: 'Trinity' } }),
      item(9, 'C', { title: 'Look over the staged Stronghold site before Brian sees it', client_id: 'trinity', project_id: 'p-stronghold', minutes: 30, created_at: '2026-12-03T15:00:00.000Z', facts: { client_name: 'Trinity' } }),
      item(9, 'D', { title: 'Client has not answered Brian\'s launch inputs; follow up by email or call', client_id: 'trinity', project_id: 'p-stronghold', minutes: 5, created_at: '2026-11-24T15:00:00.000Z', facts: { client_name: 'Trinity' } }),
      item(9, 'E', { title: 'Find out why the VT Standard change failed three times', client_id: 'vtstandard', tags: ['retry-cap'], minutes: 10, facts: { client_name: 'VT Standard' } }),
      thread(9, 'F', { title: 'Reply to Kue: around over the holidays for the LONG kickoff?', client_id: 'long', person: contact('kue', 'Kue'), waiting_since: '2026-12-21T12:00:00.000Z', minutes: 5, facts: { client_name: 'LONG' } }),
      item(9, 'G', { title: 'Pay Lisa\'s December design invoice', due: { at: '2026-12-25T22:00:00.000Z', outside: true, source: 'Lisa' }, minutes: 5, facts: INTERNAL }),
      item(9, 'H', { title: 'Release talk for the priority rework card', project_id: 'p-rework', minutes: 20, facts: IN_PROGRESS_INTERNAL }),
    ],
    calendar: calendar(),
    upcoming_meeting_emails: [],
    expected: [['A'], ['BCD'], ['G'], ['F'], ['E'], ['H']],
  },
  {
    id: 10,
    name: 'Monday Jan 4, 8am, back after 11 days offline',
    source: 'home card comment of 2026-12-06 22:43 (his message was cut off mid item 8)',
    now: '2027-01-04T13:00:00.000Z',
    projects: {
      'p-stronghold': project('p-stronghold', 'Stronghold', 'trinity', { money: { amount: 4500, basis: 'scheduled_invoice', at_finish: true }, open_task_count: 5, last_movement_at: '2026-12-28T15:00:00.000Z' }),
    },
    items: [
      thread(10, 'B', { title: 'Reply to a client: a change that touches scope', client_id: 'other', person: contact('scope', 'A client'), waiting_since: '2026-12-30T15:00:00.000Z', minutes: 15, facts: { client_name: 'A client' } }),
      thread(10, 'C', { title: 'Reply to Brian: the launch inputs', client_id: 'trinity', project_id: 'p-stronghold', person: contact('brian', 'Brian'), waiting_since: '2026-12-28T15:00:00.000Z', minutes: 30, facts: { client_name: 'Trinity' } }),
      item(10, 'E', { title: 'Check on the two failed autopays', minutes: 15, created_at: '2027-01-02T15:00:00.000Z', facts: INTERNAL }),
      item(10, 'F', { ref: 'note:s10-triage', title: 'Look over the Triage pile', minutes: 30, ask_kind: 'decide', created_at: '2027-01-04T13:00:00.000Z', facts: { triage: true, internal: true } }),
      thread(10, 'G', { title: 'Reply to the Saiph founders: a launch timeline check-in', client_id: 'saiph', person: contact('saiph', 'The Saiph founders'), waiting_since: '2027-01-02T15:00:00.000Z', minutes: 15, facts: { client_name: 'Saiph' } }),
      item(10, 'H', { title: 'Quarterly estimated tax payment', tags: ['business-admin'], due: { at: '2027-01-15T22:00:00.000Z', outside: true, source: 'IRS' }, minutes: 30, created_at: '2026-12-15T15:00:00.000Z', facts: INTERNAL }),
    ],
    calendar: calendar({
      away_windows: [{ starts_at: '2026-12-24T05:00:00.000Z', ends_at: '2027-01-04T04:59:00.000Z' }],
      last_morning_run_at: '2026-12-23T10:00:00.000Z',
      board_days: ['2026-12-21', '2026-12-22', '2026-12-23'],
      open_asks_received: Array.from({ length: 140 }, (_, i) => new Date(Date.parse('2026-12-24T15:00:00.000Z') + i * 3_600_000).toISOString()),
    }),
    upcoming_meeting_emails: ['lead10@example.com'],
    expected: [['INBOX'], ['C'], ['B'], ['H'], ['F'], ['G'], ['E']],
    pending: {
      question:
        'Mike puts E (check on two failed autopays) last, after G (the Saiph founders, long_bet). Scenario 2 needs a hosting payment recovery at proactive_paid (rung 18) or higher, so no single rung for money chasing satisfies both. Recommendation: a failed autopay with no client named and no amount stays at proactive_paid (Mike likely ranked it last because his Stripe retries run on their own); or tell us the rule that separates it from scenario 2\'s recovery.',
      ladder: [['INBOX'], ['C'], ['B'], ['H'], ['E'], ['F'], ['G']],
    },
    absent: { A: 'The inbox is not a pool item: the day makes it on the first day back (spec 8.7); it is the INBOX label.', D: 'The booked call is on Wednesday; the pool makes prep items only for meetings today (spec 5), and Mike: "doesn\'t really have any work that must be done today".' },
  },
];

/** The board's Quest Board days for a scenario date (spec 8.7): every recent day has one unless the scenario says otherwise. */
export const DEFAULT_BOARD_DAYS = calendar().board_days;
