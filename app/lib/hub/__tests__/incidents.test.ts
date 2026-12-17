/**
 * Incidents on the hub (dashboard version C step 3, task 8ba05a6f; spec 3.2, 4.2, 7.1, 9.1): one card per outage keyed by the
 * incident record, tasks inside it, the card shown even when the run does not hold it, a Not now that ends at the next timeline
 * line, the key grammar, and which tasks count as an outage of unknown cause. Synthetic fixtures only.
 */
import { describe, it, expect } from 'vitest';
import type { PriorityGroup, RankedUnit, RungId } from '@/lib/priority/types';
import { buildContainers, type ContainerInput, type HubIncidentRef, type HubLiveItem } from '../containers';
import { isContainerKey, isHubKey, isIncidentKey } from '../keys';
import { isOutageTask, isThreadKey, ADDRESS_RE } from '../incidents';
import { incidentEventsSchema } from '../schemas';
import * as copy from '../copy';

const NOW = new Date('2027-01-14T15:00:00Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CLIENT = id(900);
const SITE = id(700);
const SITE2 = id(701);
const INC = id(600);
const T = (n: number) => `task:${id(n)}`;

function unit(position: number, key: string, members: string[], o: Partial<RankedUnit['line']> & { rung?: RungId } = {}): RankedUnit {
  const { rung, ...line } = o;
  return {
    rung: rung ?? 'client_waiting', tier: null, shifted_index: 0, sort_key: [], position, why: [],
    line: {
      unit_key: key, kind: 'item', title: `Unit ${position}`, client_id: null, project_id: null, site_id: null,
      money: { amount: null, basis: 'none', at_finish: false }, still: { since: null, days: 0, basis: 'movement' },
      waits_on: { who: 'mike', name: null, since: null },
      move: { ref: members[0], text: `Do unit ${position}`, ask_kind: 'do', minutes: 15, minutes_basis: 'estimate', real_action: true },
      members, checked_at: NOW.toISOString(), ...line,
    },
  };
}

function item(ref: string, o: Partial<HubLiveItem> = {}): HubLiveItem {
  const type = ref.startsWith('task:') ? 'task' : ref.startsWith('site:') ? 'site' : 'note';
  return { ref, type, title: ref, open: true, client_id: CLIENT, project_id: null, site_id: null, tags: [], accord_id: null, email_intent: null, date: null, created_at: '2027-01-14T14:00:00Z', minutes: 10, triage: false, ...o };
}

const incident = (o: Partial<HubIncidentRef> = {}): HubIncidentRef => ({ id: INC, site_id: SITE, title: 'bakery.example.test is down', client_id: CLIENT, last_event_at: '2027-01-14T14:10:00Z', task_refs: [], ...o });

function input(units: RankedUnit[], items: HubLiveItem[], o: Partial<ContainerInput> = {}): ContainerInput {
  const groups: PriorityGroup[] = [
    { key: 'now', label: 'Needs you now', unit_keys: [] },
    { key: 'today', label: 'Today', unit_keys: units.map((u) => u.line.unit_key) },
  ];
  return {
    units, groups, items: Object.fromEntries(items.map((i) => [i.ref, i])),
    clients: { [CLIENT]: { id: CLIENT, name: 'Lakeside Bakery', logo_url: null, logo_dark_url: null } }, projects: {},
    states: {}, incident_sites: { [SITE]: 'bakery.example.test' }, incidents: [incident()], arrivals: [], new_refs: [], now: NOW, timezone: 'America/New_York',
    ...o,
  };
}

describe('one card per outage (4.2, 9.1.1)', () => {
  it('the site signal, a crisis task and a task inside the incident are one card keyed by the incident, under now', () => {
    const units = [
      unit(0, `item:site:${SITE}`, [`site:${SITE}`], { rung: 'crisis', site_id: SITE, client_id: CLIENT }),
      unit(1, `item:${T(1)}`, [T(1)], { rung: 'crisis', site_id: SITE, client_id: CLIENT }),
      unit(2, `item:${T(2)}`, [T(2)], { client_id: CLIENT }),
    ];
    const items = [item(`site:${SITE}`, { type: 'site', site_id: SITE }), item(T(1), { site_id: SITE }), item(T(2), { incident_id: INC })];
    const out = buildContainers(input(units, items, { incidents: [incident({ task_refs: [T(2)] })] }));
    const incidents = out.filter((c) => c.kind === 'incident');
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ key: `c:incident:${INC}`, title: 'bakery.example.test is down', group: 'now', status: { word: 'Down', shape: 'down' } });
    expect(incidents[0].item_refs).toEqual([`site:${SITE}`, T(1), T(2)]);
    expect(out.some((c) => c.key === `c:incident:site:${SITE}`)).toBe(false);
  });

  it('an open incident shows even when the run does not hold it, with its tasks inside', () => {
    const out = buildContainers(input([], [item(`site:${SITE}`, { type: 'site', site_id: SITE }), item(T(3), { incident_id: INC })], { incidents: [incident({ task_refs: [T(3)] })] }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: `c:incident:${INC}`, kind: 'incident', group: 'now', order: null });
    expect(out[0].item_refs).toEqual([`site:${SITE}`, T(3)]);
    expect(out[0].inside.tasks).toBe(1);
  });

  it('an open incident whose signals are all closed still shows, as the record', () => {
    const out = buildContainers(input([], [item(`site:${SITE}`, { type: 'site', site_id: SITE, open: false })]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: `c:incident:${INC}`, item_refs: [] });
  });

  it('an at-once arrival for the site joins the incident card, never a second one', () => {
    const out = buildContainers(input([], [item(`site:${SITE}`, { type: 'site', site_id: SITE })], { arrivals: [`site:${SITE}`] }));
    expect(out.filter((c) => c.kind === 'incident')).toHaveLength(1);
    expect(out[0].key).toBe(`c:incident:${INC}`);
  });

  it('an arriving known fix stays outside the incident while an arriving outage task joins it', () => {
    const items = [
      item(T(9), { title: 'Site down: domain expired', site_id: SITE, tags: ['priority:crisis'] }),
      item(T(10), { title: 'Site down: SSL certificate expired on bakery.example.test', site_id: SITE, tags: ['priority:crisis'] }),
      item(T(11), { title: 'bakery.example.test is down', site_id: SITE, tags: ['priority:crisis'] }),
    ];
    const out = buildContainers(input([], items, { arrivals: [T(9), T(10), T(11)] }));
    const inc = out.filter((c) => c.kind === 'incident');
    expect(inc).toHaveLength(1);
    const body = JSON.stringify(inc[0]);
    expect(body).toContain(id(11));
    expect(body).not.toContain(id(9));
    expect(body).not.toContain(id(10));
  });

  it('a site with a signal but no incident record keeps the step 1 card', () => {
    const units = [unit(0, `item:site:${SITE2}`, [`site:${SITE2}`], { rung: 'crisis', site_id: SITE2 })];
    const out = buildContainers(input(units, [item(`site:${SITE2}`, { type: 'site', site_id: SITE2 })], { incident_sites: { [SITE2]: 'mill.example.test' }, incidents: [] }));
    expect(out[0]).toMatchObject({ key: `c:incident:site:${SITE2}`, title: 'mill.example.test is down' });
  });

  it('a task inside a closed incident (not in the open list) falls back to the ordinary rules', () => {
    const out = buildContainers(input([unit(0, `item:${T(4)}`, [T(4)], { client_id: CLIENT })], [item(T(4), { incident_id: id(601) })], { incidents: [] }));
    expect(out[0].kind).toBe('client');
  });
});

describe('Not now on an incident (7.1)', () => {
  const key = `c:incident:${INC}`;
  const later = '2027-01-14T16:00:00Z';
  it('stays hidden while its return is ahead and nothing new reached the timeline', () => {
    const out = buildContainers(input([], [], { states: { [key]: { return_at: later, wrong_at: null, new_cleared_at: null, bumps: 1, not_now_at: '2027-01-14T14:30:00Z' } } }));
    expect(out).toHaveLength(0);
  });
  it('comes back at its next timeline line, before the two hours are up', () => {
    const out = buildContainers(
      input([], [], { incidents: [incident({ last_event_at: '2027-01-14T14:45:00Z' })], states: { [key]: { return_at: later, wrong_at: null, new_cleared_at: null, bumps: 1, not_now_at: '2027-01-14T14:30:00Z' } } }),
    );
    expect(out.map((c) => c.key)).toEqual([key]);
  });
  it('a Wrong stays hidden whatever the timeline does', () => {
    const out = buildContainers(input([], [], { incidents: [incident({ last_event_at: '2027-01-14T14:45:00Z' })], states: { [key]: { return_at: null, wrong_at: '2027-01-14T14:30:00Z', new_cleared_at: null, bumps: 0, not_now_at: null } } }));
    expect(out).toHaveLength(0);
  });
});

describe('keys and lines', () => {
  it('an incident record key is a card key and an incident key', () => {
    expect(isContainerKey(`c:incident:${INC}`)).toBe(true);
    expect(isHubKey(`c:incident:${INC}`)).toBe(true);
    expect(isIncidentKey(`c:incident:${INC}`)).toBe(true);
    expect(isContainerKey('c:incident:not-a-uuid')).toBe(false);
    expect(isContainerKey(`c:incident:site:${SITE}`)).toBe(true);
  });
  it('a thread key is the board thread ref', () => {
    expect(isThreadKey('thread:mike@example.test:18c0a1')).toBe(true);
    expect(isThreadKey('mike@example.test:18c0a1')).toBe(false);
    expect(isThreadKey(`task:${id(1)}`)).toBe(false);
  });
  it('a timeline line never carries an email address', () => {
    expect(ADDRESS_RE.test('Jill wrote from jill@bakery.example.test')).toBe(true);
    const bad = incidentEventsSchema.safeParse({ events: [{ kind: 'email_in', at: NOW.toISOString(), text: 'From jill@bakery.example.test: it is down', by: 'Jill', ref: '<a@b>' }] });
    expect(bad.success).toBe(false);
    const byAddress = incidentEventsSchema.safeParse({ events: [{ kind: 'email_in', at: NOW.toISOString(), text: 'It is down', by: 'jill@bakery.example.test', ref: '<a@b>' }] });
    expect(byAddress.success).toBe(false);
    const ok = incidentEventsSchema.safeParse({ events: [{ kind: 'email_in', at: NOW.toISOString(), text: 'Jill says the shop page will not load', by: 'Jill', ref: '<a@b>' }] });
    expect(ok.success).toBe(true);
  });
  it('the system only adds its own kinds; a post may not write opened, task or closed', () => {
    for (const kind of ['opened', 'task', 'closed']) {
      expect(incidentEventsSchema.safeParse({ events: [{ kind, at: NOW.toISOString(), text: 'x', by: 'bast', ref: 'r' }] }).success).toBe(false);
    }
  });
});

describe('an outage of unknown cause versus a known single step fix (9.1.1)', () => {
  it('a site down or crisis task is an outage task', () => {
    expect(isOutageTask({ title: 'bakery.example.test is down', tags: [] })).toBe(true);
    expect(isOutageTask({ title: 'Look into the shop', tags: ['priority:crisis'] })).toBe(true);
    expect(isOutageTask({ title: 'Site outage on the bakery site', tags: [] })).toBe(true);
  });
  it('an expired certificate or a plugin to switch off stays a single emergency task', () => {
    expect(isOutageTask({ title: 'Site down: SSL certificate expired on bakery.example.test', tags: ['site-down'] })).toBe(false);
    expect(isOutageTask({ title: 'Site down: deactivate the broken cache plugin', tags: ['site-down'] })).toBe(false);
    expect(isOutageTask({ title: 'Renew the domain, the site is offline', tags: ['site-down'] })).toBe(false);
    expect(isOutageTask({ title: 'Site down: domain expired', tags: ['site-down'] })).toBe(false);
    expect(isOutageTask({ title: 'Site down: the domain lapsed', tags: ['site-down'] })).toBe(false);
  });
  it('a known fix task for the site stays its own card beside the incident card, never inside it', () => {
    const units = [
      unit(0, `item:site:${SITE}`, [`site:${SITE}`], { rung: 'crisis', site_id: SITE, client_id: CLIENT }),
      unit(1, `item:${T(7)}`, [T(7)], { rung: 'crisis', site_id: SITE, client_id: CLIENT }),
      unit(2, `item:${T(8)}`, [T(8)], { rung: 'crisis', site_id: SITE, client_id: CLIENT }),
    ];
    const items = [
      item(`site:${SITE}`, { site_id: SITE }),
      item(T(7), { title: 'Site down: SSL certificate expired on bakery.example.test', site_id: SITE, tags: ['site-down'] }),
      item(T(8), { title: 'Site down: domain expired', site_id: SITE, tags: ['priority:crisis'] }),
    ];
    const out = buildContainers(input(units, items));
    const inc = out.find((c) => c.key === `c:incident:${INC}`)!;
    expect(inc).toBeTruthy();
    expect(out.filter((c) => c.kind === 'incident')).toHaveLength(1);
    const refsIn = JSON.stringify(inc);
    expect(refsIn).not.toContain(id(7));
    expect(refsIn).not.toContain(id(8));
    expect(out.some((c) => c.key !== inc.key && JSON.stringify(c).includes(id(7)))).toBe(true);
    expect(out.some((c) => c.key !== inc.key && JSON.stringify(c).includes(id(8)))).toBe(true);
  });
  it('an ordinary task is not an outage task', () => {
    expect(isOutageTask({ title: 'Update the footer', tags: [] })).toBe(false);
  });
});

describe('copy (spec 10, Words)', () => {
  it('the incident words carry no dash', () => {
    const words = [
      ...Object.values(copy.INCIDENT_UI).filter((v): v is string => typeof v === 'string'),
      copy.INCIDENT_UI.draftNote('Lakeside Bakery'),
      copy.INCIDENT_LINE.openedWatchdog('a.example.test'),
      copy.INCIDENT_LINE.openedMail('a.example.test'),
      copy.INCIDENT_LINE.answersAgain('a.example.test'),
      copy.INCIDENT_LINE.taskNotClosed('A task'),
      ...Object.values(copy.INCIDENT_LINE.closed),
      copy.CLOSED_WITH_INCIDENT_COMMENT,
    ];
    for (const w of words) expect(w).not.toMatch(/[‒-―−]| - /);
  });
});
