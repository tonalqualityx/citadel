/**
 * buildContainers (dashboard version C, spec 4): every row of 4.2, folding, order, the today cap, emails in two places, and
 * hiding by Mike's own state. Synthetic fixtures only.
 */
import { describe, it, expect } from 'vitest';
import type { PriorityGroup, RankedUnit, RungId } from '@/lib/priority/types';
import { buildContainers, countCells, monogram, type ContainerInput, type HubLiveItem } from '../containers';

const NOW = new Date('2027-01-14T15:00:00Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CLIENT = id(900);
const CLIENT2 = id(901);
const PROJECT = id(800);
const OWN = id(801);
const SITE = id(700);

function unit(position: number, key: string, members: string[], o: Partial<RankedUnit['line']> & { rung?: RungId } = {}): RankedUnit {
  const { rung, ...line } = o;
  const kind = key.startsWith('project:') ? 'project' : key.startsWith('person:') ? 'person' : 'item';
  return {
    rung: rung ?? 'client_waiting',
    tier: null,
    shifted_index: 0,
    sort_key: [],
    position,
    why: [],
    line: {
      unit_key: key, kind, title: `Unit ${position}`, client_id: null, project_id: kind === 'project' ? key.slice(8) : null, site_id: null,
      money: { amount: null, basis: 'none', at_finish: false },
      still: { since: '2027-01-01T00:00:00Z', days: 2, basis: 'movement' },
      waits_on: { who: 'mike', name: null, since: null },
      move: { ref: members[0], text: `Do unit ${position}`, ask_kind: 'do', minutes: 15, minutes_basis: 'estimate', real_action: true },
      members,
      checked_at: NOW.toISOString(),
      ...line,
    },
  };
}

function item(ref: string, o: Partial<HubLiveItem> = {}): HubLiveItem {
  const type = ref.startsWith('task:') ? 'task' : ref.startsWith('question:') ? 'question' : ref.startsWith('thread:') ? 'email' : ref.startsWith('site:') ? 'site' : 'note';
  return { ref, type, title: ref, open: true, client_id: null, project_id: null, site_id: null, tags: [], accord_id: null, email_intent: null, date: null, created_at: '2027-01-10T00:00:00Z', minutes: 10, triage: false, ...o };
}

function input(units: RankedUnit[], items: HubLiveItem[], o: Partial<ContainerInput> = {}): ContainerInput {
  const groups: PriorityGroup[] = o.groups ?? [
    { key: 'now', label: 'Needs you now', unit_keys: [] },
    { key: 'today', label: 'Today', unit_keys: units.slice(0, 5).map((u) => u.line.unit_key) },
  ];
  return {
    units, groups, items: Object.fromEntries(items.map((i) => [i.ref, i])),
    clients: { [CLIENT]: { id: CLIENT, name: 'Lakeside Bakery', logo_url: 'https://img.example.test/l.png', logo_dark_url: null }, [CLIENT2]: { id: CLIENT2, name: 'River Works', logo_url: null, logo_dark_url: null } },
    projects: {
      [PROJECT]: { id: PROJECT, name: 'Bakery rebuild', client_id: CLIENT, internal: false, done: { done: 3, total: 9 }, date: null },
      [OWN]: { id: OWN, name: 'Our own tool', client_id: null, internal: true, done: { done: 1, total: 2 }, date: null },
    },
    states: {}, incident_sites: {}, arrivals: [], new_refs: [], now: NOW, timezone: 'America/New_York',
    ...o,
  };
}

const T = (n: number) => `task:${id(n)}`;

describe('container kinds (4.2, first match wins)', () => {
  it('a site down and a crisis task for the same site fold into one incident card under now', () => {
    const units = [
      unit(0, `item:site:${SITE}`, [`site:${SITE}`], { rung: 'crisis', site_id: SITE, client_id: CLIENT }),
      unit(1, `item:${T(1)}`, [T(1)], { rung: 'crisis', site_id: SITE, client_id: CLIENT }),
    ];
    const out = buildContainers(input(units, [item(`site:${SITE}`, { type: 'site', site_id: SITE, client_id: CLIENT }), item(T(1), { site_id: SITE, client_id: CLIENT })], { incident_sites: { [SITE]: 'bakery.example.test' } }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: `c:incident:site:${SITE}`, kind: 'incident', title: 'bakery.example.test is down', group: 'now', order: 0, status: { word: 'Down', shape: 'down' } });
    expect(out[0].item_refs).toEqual([`site:${SITE}`, T(1)]);
  });

  it('a crisis task whose site has no open incident is not an incident card', () => {
    const out = buildContainers(input([unit(0, `item:${T(1)}`, [T(1)], { rung: 'crisis', site_id: SITE, client_id: CLIENT })], [item(T(1), { site_id: SITE, client_id: CLIENT })]));
    expect(out[0].kind).toBe('client');
  });

  it('a lead, a paid ask, a quote or a task with a deal is a deal card', () => {
    const units = [
      unit(0, 'person:email:lead@example.test', ['thread:a@example.test:t1'], { rung: 'fresh_lead', kind: 'person' }),
      unit(1, `item:${T(2)}`, [T(2)], { rung: 'internal_other' }),
    ];
    const out = buildContainers(input(units, [item('thread:a@example.test:t1'), item(T(2), { accord_id: id(5) })]));
    expect(out.filter((c) => c.kind === 'deal').map((c) => c.key)).toEqual(['c:deal:unit:person:email:lead@example.test', `c:deal:unit:item:${T(2)}`]);
  });

  it('admin: an admin tagged move, an admin email, the Triage pile, a sender with no client writing admin mail', () => {
    const triage = `note:${id(60)}`;
    const units = [
      unit(0, `item:${T(3)}`, [T(3)]),
      unit(1, 'item:thread:a@example.test:bill', ['thread:a@example.test:bill']),
      unit(2, `item:${triage}`, [triage]),
      unit(3, 'person:email:vendor@example.test', ['thread:a@example.test:v'], { kind: 'person' }),
    ];
    const items = [item(T(3), { tags: ['business-admin'] }), item('thread:a@example.test:bill', { email_intent: 'admin' }), item(triage, { triage: true }), item('thread:a@example.test:v', { email_intent: 'admin' })];
    const out = buildContainers(input(units, items));
    const admin = out.filter((c) => c.kind === 'admin');
    expect(admin).toHaveLength(1);
    expect(admin[0].title).toBe('Admin');
    expect(admin[0].item_refs).toEqual([T(3), 'thread:a@example.test:bill', triage, 'thread:a@example.test:v']);
  });

  it('project, client, person and item cards, each with its marks', () => {
    const units = [
      unit(0, `project:${PROJECT}`, [T(4)], { client_id: CLIENT }),
      unit(1, `project:${OWN}`, [T(5)]),
      unit(2, `person:client:${CLIENT2}`, [T(6)], { client_id: CLIENT2, kind: 'person' }),
      unit(3, 'person:email:sam@example.test', ['thread:a@example.test:s'], { kind: 'person', title: 'Sam Rivera' }),
      unit(4, `item:${T(7)}`, [T(7)], { title: 'A loose task' }),
    ];
    const out = buildContainers(input(units, [item(T(4)), item(T(5)), item(T(6)), item('thread:a@example.test:s'), item(T(7))]));
    const byKey = Object.fromEntries(out.map((c) => [c.key, c]));
    expect(byKey[`c:project:${PROJECT}`]).toMatchObject({ kind: 'project', title: 'Bakery rebuild', internal: false, done: { done: 3, total: 9 }, citadel_url: `/projects/${PROJECT}` });
    expect(byKey[`c:project:${PROJECT}`].mark).toEqual({ logo_url: 'https://img.example.test/l.png', logo_dark_url: null, monogram: null, icon: 'project' });
    expect(byKey[`c:project:${OWN}`]).toMatchObject({ internal: true, mark: { logo_url: null, monogram: null, icon: 'project' } });
    expect(byKey[`c:client:${CLIENT2}`]).toMatchObject({ kind: 'client', title: 'River Works', mark: { monogram: 'RW', logo_url: null } });
    expect(byKey['c:person:email:sam@example.test']).toMatchObject({ kind: 'person', title: 'Sam Rivera', mark: { monogram: 'SR' } });
    expect(byKey[`c:item:${T(7)}`]).toMatchObject({ kind: 'item', title: 'A loose task', citadel_url: `/tasks/${id(7)}` });
  });
});

describe('order, today and folding (4.3)', () => {
  it('two today units of one client fold into one card, so fewer than five show and nothing tops it up', () => {
    const units = [0, 1, 2, 3, 4, 5, 6].map((i) => unit(i, `item:${T(10 + i)}`, [T(10 + i)], { client_id: i < 2 ? CLIENT : null }));
    const out = buildContainers(input(units, units.map((u) => item(u.line.members[0]))));
    const today = out.filter((c) => c.group === 'today');
    expect(today.map((c) => c.order)).toEqual([0, 2, 3, 4]);
    expect(today[0].unit_keys).toHaveLength(2);
    expect(out.filter((c) => c.group === 'counted').map((c) => c.order)).toEqual([5, 6]);
  });

  it('today is capped at five in run order', () => {
    const units = [0, 1, 2, 3, 4, 5].map((i) => unit(i, `item:${T(20 + i)}`, [T(20 + i)]));
    const groups: PriorityGroup[] = [{ key: 'today', label: 'Today', unit_keys: units.map((u) => u.line.unit_key) }];
    const out = buildContainers(input(units, units.map((u) => item(u.line.members[0])), { groups }));
    expect(out.filter((c) => c.group === 'today')).toHaveLength(5);
    expect(out.find((c) => c.order === 5)!.group).toBe('counted');
  });

  it('a card\'s order is its best unit, and the cards come back in run order', () => {
    const units = [unit(3, `item:${T(31)}`, [T(31)], { client_id: CLIENT }), unit(1, `item:${T(30)}`, [T(30)]), unit(0, `item:${T(32)}`, [T(32)], { client_id: CLIENT })];
    const out = buildContainers(input(units, units.map((u) => item(u.line.members[0]))));
    expect(out.map((c) => [c.key, c.order])).toEqual([[`c:client:${CLIENT}`, 0], [`c:item:${T(30)}`, 1]]);
  });

  it('an incident arriving at once breaks through to now; other arrivals only count as new', () => {
    const units = [unit(0, `item:${T(40)}`, [T(40)])];
    const out = buildContainers(input(units, [item(T(40)), item(`site:${SITE}`, { type: 'site', site_id: SITE })], { arrivals: [`site:${SITE}`, T(40)], new_refs: [T(40)], incident_sites: { [SITE]: 'mill.example.test' } }));
    const inc = out.find((c) => c.kind === 'incident')!;
    expect(inc).toMatchObject({ group: 'now', order: null, item_refs: [`site:${SITE}`] });
    expect(out.find((c) => c.key === `c:item:${T(40)}`)!.new_count).toBe(1);
  });
});

describe('one item, one row (4.4) and hiding', () => {
  const units = [unit(0, `project:${PROJECT}`, [T(50), 'thread:a@example.test:p1'], { client_id: CLIENT }), unit(1, `person:client:${CLIENT2}`, ['thread:a@example.test:c1'], { client_id: CLIENT2, kind: 'person' })];
  const items = [item(T(50)), item('thread:a@example.test:p1'), item('thread:a@example.test:c1')];

  it('an email lives in its own card and in Emails, and both counts follow', () => {
    const out = buildContainers(input(units, items));
    const emails = out.find((c) => c.key === 'c:emails')!;
    expect(emails.item_refs).toEqual(['thread:a@example.test:p1', 'thread:a@example.test:c1']);
    expect(out.find((c) => c.key === `c:project:${PROJECT}`)!.inside).toEqual({ tasks: 1, questions: 0, emails: 1 });
    const cells = Object.fromEntries(countCells(out).map((c) => [c.key, c.count]));
    expect(cells).toMatchObject({ clientproject: 1, client: 1, emails: 2, deal: 0, own: 0, admin: 0 });
  });

  it('a Not now on an email clears it in both places; a closed item is gone; a card with nothing left leaves', () => {
    const out = buildContainers(input(units, [item(T(50)), item('thread:a@example.test:p1'), item('thread:a@example.test:c1', { open: false })], {
      states: { 'thread:a@example.test:p1': { return_at: '2027-01-15T10:00:00Z', wrong_at: null, new_cleared_at: null, bumps: 1 } },
    }));
    expect(out.map((c) => c.key)).toEqual([`c:project:${PROJECT}`]);
    expect(out[0].item_refs).toEqual([T(50)]);
  });

  it('a past return shows again; a Wrong hides until undone; a card key put off hides the card only', () => {
    const states = {
      [T(50)]: { return_at: '2027-01-14T10:00:00Z', wrong_at: null, new_cleared_at: null, bumps: 1 },
      'thread:a@example.test:p1': { return_at: null, wrong_at: '2027-01-14T14:00:00Z', new_cleared_at: null, bumps: 0 },
      [`c:client:${CLIENT2}`]: { return_at: '2027-01-20T10:00:00Z', wrong_at: null, new_cleared_at: null, bumps: 1 },
    };
    const out = buildContainers(input(units, items, { states }));
    expect(out.map((c) => c.key)).toEqual([`c:project:${PROJECT}`]);
    expect(out[0].item_refs).toEqual([T(50)]);
  });
});

describe('status, move and facts (4.5, 4.6)', () => {
  it('waiting on the client, stuck, moving; quiet since only past seven days; the move skips a closed member', () => {
    const units = [
      unit(0, `item:${T(60)}`, [T(60)], { waits_on: { who: 'client', name: 'Dana', since: null } }),
      unit(1, `item:${T(61)}`, [T(61)], { waits_on: { who: 'nobody', name: null, since: null }, still: { since: '2026-12-26T12:00:00Z', days: 19, basis: 'movement' } }),
      unit(2, `project:${PROJECT}`, [T(62), T(63)], { waits_on: { who: 'staff', name: null, since: null } }),
    ];
    const out = buildContainers(input(units, [item(T(60)), item(T(61)), item(T(62), { open: false }), item(T(63))]));
    expect(out[0].status).toEqual({ word: 'Waiting on client', shape: 'wait' });
    expect(out[0].person_waiting).toBe('Dana');
    expect(out[1]).toMatchObject({ status: { word: 'Stuck', shape: 'stuck' }, quiet_since: 'Dec 26' });
    expect(out[2]).toMatchObject({ status: { word: 'Moving', shape: 'plain' }, quiet_since: null, move: null, item_refs: [T(63)] });
  });

  it('a card shows the earliest real date of its items and its project', () => {
    const units = [unit(0, `project:${PROJECT}`, [T(70), T(71)])];
    const d1 = { at: '2027-02-01T17:00:00Z', label: 'Feb 1', source: 'Client email, Jan 3' };
    const d2 = { at: '2027-01-25T17:00:00Z', label: 'Jan 25', source: 'Signed SOW' };
    const out = buildContainers(input(units, [item(T(70), { date: d1 }), item(T(71))], {
      projects: { [PROJECT]: { id: PROJECT, name: 'Bakery rebuild', client_id: CLIENT, internal: false, done: null, date: d2 } },
    }));
    expect(out[0].date).toEqual(d2);
  });

  it('monograms', () => {
    expect(monogram('Lakeside Bakery')).toBe('LB');
    expect(monogram('acme')).toBe('AC');
    expect(monogram('  ')).toBeNull();
  });
});
