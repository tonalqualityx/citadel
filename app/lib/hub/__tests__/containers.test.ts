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
// Our own mailboxes (HUB_DEAL_MAILBOX_DOMAINS): made-up local parts, no real address.
const OUR_THREAD = 'thread:desk@becomeindelible.com:t1';
const OUR_THREAD2 = 'thread:desk@whoismikedion.com:t2';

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
      unit(0, 'person:email:lead@example.test', [OUR_THREAD], { rung: 'fresh_lead', kind: 'person' }),
      unit(1, `item:${T(2)}`, [T(2)], { rung: 'internal_other' }),
    ];
    const out = buildContainers(input(units, [item(OUR_THREAD), item(T(2), { accord_id: id(5) })]));
    expect(out.filter((c) => c.kind === 'deal').map((c) => c.key)).toEqual(['c:deal:unit:person:email:lead@example.test', `c:deal:unit:item:${T(2)}`]);
  });

  it('step 4: a unit that resolves to an open deal is that deal\'s card, by task, thread or source unit, titled by the deal', () => {
    const DEAL = id(500);
    const DEAL2 = id(501);
    const DEAL3 = id(502);
    const units = [
      unit(0, `item:${T(3)}`, [T(3)], { rung: 'client_waiting', client_id: CLIENT }),
      unit(1, 'person:email:lead@example.test', [OUR_THREAD], { rung: 'fresh_lead', kind: 'person' }),
      unit(2, 'person:email:quote@example.test', [OUR_THREAD2], { rung: 'quote_new', kind: 'person' }),
    ];
    const deals = [
      { id: DEAL, name: 'Bakery rebuild deal', client_id: CLIENT, source_unit_key: null, source_thread_key: null },
      { id: DEAL2, name: 'New lead deal', client_id: null, source_unit_key: null, source_thread_key: OUR_THREAD },
      { id: DEAL3, name: 'Quote deal', client_id: CLIENT2, source_unit_key: 'person:email:quote@example.test', source_thread_key: null },
    ];
    const out = buildContainers(input(units, [item(T(3), { accord_id: DEAL, client_id: CLIENT }), item(OUR_THREAD), item(OUR_THREAD2)], { deals }));
    const byKey = Object.fromEntries(out.filter((c) => c.kind === 'deal').map((c) => [c.key, c]));
    expect(Object.keys(byKey)).toEqual([`c:deal:${DEAL}`, `c:deal:${DEAL2}`, `c:deal:${DEAL3}`]);
    expect(byKey[`c:deal:${DEAL}`]).toMatchObject({ title: 'Bakery rebuild deal', client: { id: CLIENT }, citadel_url: `/deals/${DEAL}` });
    expect(byKey[`c:deal:${DEAL3}`]).toMatchObject({ title: 'Quote deal', client: { id: CLIENT2 } });
  });

  it('step 4: a sales unit whose mail came into a publication mailbox is never a deal; one in our own mailbox is', () => {
    const PUB = 'thread:editor@publication.example.test:p1';
    const units = [
      unit(0, 'person:email:pitch@example.test', [PUB], { rung: 'fresh_lead', kind: 'person' }),
      unit(1, 'person:email:lead@example.test', [OUR_THREAD], { rung: 'fresh_lead', kind: 'person' }),
      unit(2, 'person:email:both@example.test', [PUB, OUR_THREAD2], { rung: 'client_paid_ask', kind: 'person' }),
    ];
    const out = buildContainers(input(units, [item(PUB), item(OUR_THREAD), item(OUR_THREAD2)]));
    expect(out.find((c) => c.unit_keys.includes('person:email:pitch@example.test'))?.kind).toBe('person');
    expect(out.find((c) => c.unit_keys.includes('person:email:lead@example.test'))?.kind).toBe('deal');
    expect(out.find((c) => c.unit_keys.includes('person:email:both@example.test'))?.kind).toBe('deal');
  });

  it('step 4: publication mail or a pitch from an open deal\'s sender stays off that deal\'s card', () => {
    const PUB = 'thread:editor@publication.example.test:p1';
    const DEAL4 = id(84);
    const deals = [{ id: DEAL4, name: 'Lead deal', client_id: null, source_unit_key: 'person:email:lead@example.test', source_thread_key: null }];
    const units = [
      unit(0, 'person:email:lead@example.test', [PUB], { rung: 'fresh_lead', kind: 'person' }),
      unit(1, 'person:email:lead@example.test', [OUR_THREAD], { rung: 'client_waiting', kind: 'person' }),
    ];
    const out = buildContainers(input(units, [item(PUB), item(OUR_THREAD)], { deals }));
    expect(out.find((c) => c.key === `c:deal:${DEAL4}`)).toBeUndefined();
    expect(out.some((c) => c.kind === 'deal')).toBe(false);
  });

  it('step 4: a publication thread grouped with our own mail from the same sender stays off the deal card and never gives its move', () => {
    const PUB = 'thread:editor@publication.example.test:p1';
    const DEAL5 = id(85);
    const deals = [{ id: DEAL5, name: 'Lead deal', client_id: null, source_unit_key: 'person:email:lead@example.test', source_thread_key: null }];
    for (const members of [[PUB, OUR_THREAD], [OUR_THREAD, PUB]]) {
      const u = unit(0, 'person:email:lead@example.test', members, { rung: 'fresh_lead', kind: 'person' });
      u.line.move = { ref: PUB, text: 'Reply to the editor', minutes: 5 } as typeof u.line.move;
      const out = buildContainers(input([u], [item(PUB), item(OUR_THREAD)], { deals }));
      const card = out.find((c) => c.key === `c:deal:${DEAL5}`);
      expect(card?.item_refs).toEqual([OUR_THREAD]);
      expect(card?.move?.ref ?? null).not.toBe(PUB);
      const other = out.find((c) => c.item_refs.includes(PUB));
      expect(other?.kind).toBe('person');
    }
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

// Task 181b9b49: Mike's own changes from chat. A card he put on Today stays there at his place; a group made by hand holds its items.
describe('cards put on Today and groups made by hand', () => {
  const T = (n: number) => `task:${id(n)}`;
  const seven = Array.from({ length: 7 }, (_, i) => unit(i + 1, `item:${T(i + 1)}`, [T(i + 1)]));
  const sevenItems = Array.from({ length: 7 }, (_, i) => item(T(i + 1)));
  const todayOf = (out: ReturnType<typeof buildContainers>) => out.filter((c) => c.group === 'today').sort((a, b) => a.today_place! - b.today_place!).map((c) => c.key);

  it('a pinned card the run put past the five shows at the place named, and the run keeps its five', () => {
    const out = buildContainers(input(seven, sevenItems, { groups: [{ key: 'now', label: 'Now', unit_keys: [] }, { key: 'today', label: 'Today', unit_keys: seven.map((u) => u.line.unit_key) }], pins: [{ key: T(7), place: 1, placed_at: NOW.toISOString() }] }));
    expect(todayOf(out)).toEqual([`c:item:${T(7)}`, ...[1, 2, 3, 4, 5].map((n) => `c:item:${T(n)}`)]);
    expect(out.find((c) => c.key === `c:item:${T(7)}`)!.pinned).toBe(true);
    expect(out.find((c) => c.key === `c:item:${T(6)}`)!.group).toBe('counted');
  });

  it('a pinned card the run put under now goes where Mike put it; a site that is down stays under now', () => {
    const units = [unit(1, `item:${T(1)}`, [T(1)]), unit(2, `item:${T(2)}`, [T(2)]), unit(3, `item:site:${SITE}`, [`site:${SITE}`], { rung: 'crisis' })];
    const items = [item(T(1)), item(T(2)), item(`site:${SITE}`)];
    const groups: PriorityGroup[] = [{ key: 'now', label: 'Now', unit_keys: [`item:${T(1)}`, `item:site:${SITE}`] }, { key: 'today', label: 'Today', unit_keys: [`item:${T(2)}`] }];
    const out = buildContainers(input(units, items, { groups, incident_sites: { [SITE]: 'lakeside.example' }, pins: [{ key: T(1), place: 2, placed_at: NOW.toISOString() }, { key: `c:incident:site:${SITE}`, place: 1, placed_at: NOW.toISOString() }] }));
    expect(todayOf(out)).toEqual([`c:item:${T(2)}`, `c:item:${T(1)}`]);
    const site = out.find((c) => c.key === `c:incident:site:${SITE}`)!;
    expect(site.group).toBe('now');
    expect(site.pinned).toBe(true);
  });

  it('a one-item card pinned by its card key stays at its place when the run no longer names the item', () => {
    const out = buildContainers(input(seven.slice(0, 2), sevenItems, { pins: [{ key: `c:item:${T(6)}`, place: 1, placed_at: NOW.toISOString() }] }));
    expect(todayOf(out)).toEqual([`c:item:${T(6)}`, `c:item:${T(1)}`, `c:item:${T(2)}`]);
    expect(out.find((c) => c.key === `c:item:${T(6)}`)!.item_refs).toEqual([T(6)]);
  });

  it('at an equal place the newest placement shows on top', () => {
    const pins = [{ key: T(1), place: 1, placed_at: '2027-01-14T13:00:00Z' }, { key: T(2), place: 1, placed_at: '2027-01-14T14:00:00Z' }];
    let out = buildContainers(input(seven.slice(0, 3), sevenItems, { pins }));
    expect(todayOf(out).slice(0, 2)).toEqual([`c:item:${T(2)}`, `c:item:${T(1)}`]);
    // Mike moves the first one up again later: the loader sends pins oldest placement first.
    out = buildContainers(input(seven.slice(0, 3), sevenItems, { pins: [pins[1], { ...pins[0], placed_at: '2027-01-14T14:30:00Z' }] }));
    expect(todayOf(out).slice(0, 2)).toEqual([`c:item:${T(1)}`, `c:item:${T(2)}`]);
  });

  it('a one-item card pinned by its key stays hidden when the card now holding its item is put off or marked wrong after the pin', () => {
    const units = [unit(1, `project:${PROJECT}`, [T(1), T(2)])];
    const pins = [{ key: `c:item:${T(1)}`, place: 1, placed_at: '2027-01-14T13:00:00Z' }];
    expect(todayOf(buildContainers(input(units, sevenItems, { pins })))).toEqual([`c:project:${PROJECT}`]);
    const later = '2027-01-14T14:00:00Z';
    for (const st of [
      { return_at: '2027-01-15T10:00:00Z', wrong_at: null, new_cleared_at: null, bumps: 1, not_now_at: later },
      { return_at: null, wrong_at: later, new_cleared_at: null, bumps: 0, not_now_at: null },
    ]) {
      expect(todayOf(buildContainers(input(units, sevenItems, { pins, states: { [`c:project:${PROJECT}`]: st } })))).toEqual([]);
    }
  });

  it('a pin by the task comes after a Not now on its one-item card: his newer word shows it', () => {
    const putOff = { return_at: '2027-01-15T10:00:00Z', wrong_at: null, new_cleared_at: null, bumps: 1, not_now_at: '2027-01-14T14:00:00Z' };
    const states = { [`c:item:${T(1)}`]: putOff };
    let out = buildContainers(input(seven.slice(0, 2), sevenItems, { pins: [{ key: T(1), place: 1, placed_at: '2027-01-14T15:00:00Z' }], states }));
    expect(todayOf(out)).toEqual([`c:item:${T(1)}`, `c:item:${T(2)}`]);
    out = buildContainers(input(seven.slice(0, 2), sevenItems, { pins: [{ key: T(1), place: 1, placed_at: '2027-01-14T13:00:00Z' }], states }));
    expect(todayOf(out)).toEqual([`c:item:${T(2)}`]);
  });

  it('an item the run never named gets a card of its own on Today; no place is the end', () => {
    const extra = item(T(50), { title: 'Stripe test key' });
    const out = buildContainers(input(seven.slice(0, 2), [...sevenItems, extra], { pins: [{ key: T(50), place: 99, placed_at: NOW.toISOString() }] }));
    expect(todayOf(out)).toEqual([`c:item:${T(1)}`, `c:item:${T(2)}`, `c:item:${T(50)}`]);
    const c = out.find((x) => x.key === `c:item:${T(50)}`)!;
    expect(c.title).toBe('Stripe test key');
    expect(c.citadel_url).toBe(`/tasks/${id(50)}`);
  });

  it('an item inside a card pins that card; a pinned project the run does not hold shows his work on it', () => {
    const units = [unit(1, `project:${PROJECT}`, [T(1), T(2)]), unit(2, `item:${T(3)}`, [T(3)])];
    const items = [item(T(1), { client_id: CLIENT, project_id: PROJECT }), item(T(2)), item(T(3)), item(T(4), { project_id: OWN })];
    const groups: PriorityGroup[] = [{ key: 'now', label: 'Now', unit_keys: [] }, { key: 'today', label: 'Today', unit_keys: [`item:${T(3)}`] }];
    const out = buildContainers(input(units, items, { groups, pins: [{ key: T(2), place: 1, placed_at: NOW.toISOString() }, { key: `c:project:${OWN}`, place: 2, placed_at: NOW.toISOString() }], pin_project_refs: { [`c:project:${OWN}`]: [T(4)] } }));
    expect(todayOf(out)).toEqual([`c:project:${PROJECT}`, `c:project:${OWN}`, `c:item:${T(3)}`]);
    expect(out.find((c) => c.key === `c:project:${OWN}`)!.item_refs).toEqual([T(4)]);
  });

  it('a Not now hides a pinned card; a pin made after a card was put off shows the item on its own', () => {
    const at = '2027-01-14T14:00:00Z';
    const putOff = { return_at: '2027-01-15T10:00:00Z', wrong_at: null, new_cleared_at: null, bumps: 1, not_now_at: at };
    let out = buildContainers(input(seven.slice(0, 2), sevenItems, { pins: [{ key: `c:item:${T(1)}`, place: 1, placed_at: '2027-01-14T13:00:00Z' }], states: { [`c:item:${T(1)}`]: putOff } }));
    expect(todayOf(out)).toEqual([`c:item:${T(2)}`]);
    const units = [unit(1, `project:${PROJECT}`, [T(1), T(2)])];
    const hidden = { [`c:project:${PROJECT}`]: putOff };
    out = buildContainers(input(units, sevenItems, { pins: [{ key: T(1), place: 1, placed_at: '2027-01-14T13:00:00Z' }], states: hidden }));
    expect(todayOf(out)).toEqual([]);
    out = buildContainers(input(units, sevenItems, { pins: [{ key: T(1), place: 1, placed_at: '2027-01-14T14:30:00Z' }], states: hidden }));
    expect(todayOf(out)).toEqual([`c:item:${T(1)}`]);
  });

  it('a group takes its items out of the cards they would join, keeps the run order, and its client when all share one', () => {
    const G = id(600);
    const units = [unit(1, `project:${PROJECT}`, [T(1), T(2)]), unit(2, `item:${T(3)}`, [T(3)])];
    const items = [item(T(1), { client_id: CLIENT }), item(T(2), { client_id: CLIENT }), item(T(3), { client_id: CLIENT }), item(T(9), { client_id: CLIENT })];
    const out = buildContainers(input(units, items, { made_groups: [{ id: G, title: 'ThermalNetics launch', refs: [T(2), T(3), T(9)] }] }));
    const g = out.find((c) => c.key === `c:group:${G}`)!;
    expect(g.kind).toBe('group');
    expect(g.title).toBe('ThermalNetics launch');
    expect(g.item_refs).toEqual([T(2), T(3), T(9)]);
    expect(g.order).toBe(1);
    expect(g.group).toBe('today');
    expect(g.client?.name).toBe('Lakeside Bakery');
    expect(out.find((c) => c.key === `c:project:${PROJECT}`)!.item_refs).toEqual([T(1)]);
    expect(out.some((c) => c.key === `c:item:${T(3)}`)).toBe(false);
    expect(countCells(out).find((c) => c.key === 'client')!.count).toBeGreaterThan(0);
  });

  it('a group the run never named shows only when put on Today, and a Not now on it hides it', () => {
    const G = id(601);
    const made = [{ id: G, title: 'Loose ends', refs: [T(20), T(21)] }];
    const items = [item(T(20)), item(T(21), { client_id: CLIENT })];
    let out = buildContainers(input([], items, { made_groups: made }));
    expect(out.find((c) => c.key === `c:group:${G}`)!.order).toBeNull();
    expect(out.find((c) => c.key === `c:group:${G}`)!.client).toBeNull();
    out = buildContainers(input([], items, { made_groups: made, pins: [{ key: `c:group:${G}`, place: 1, placed_at: NOW.toISOString() }] }));
    expect(todayOf(out)).toEqual([`c:group:${G}`]);
    const putOff = { return_at: '2027-01-15T10:00:00Z', wrong_at: null, new_cleared_at: null, bumps: 1, not_now_at: NOW.toISOString() };
    out = buildContainers(input([], items, { made_groups: made, pins: [{ key: `c:group:${G}`, place: 1, placed_at: NOW.toISOString() }], states: { [`c:group:${G}`]: putOff } }));
    expect(out.some((c) => c.key === `c:group:${G}`)).toBe(false);
  });
});
