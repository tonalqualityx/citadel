import { describe, it, expect } from 'vitest';
import { buildLines, defaultItemOrder, itemUrgency, moveFor, moveTitle, unitKeyOf } from '../line';
import type { Pool, PoolItem, PoolProject } from '../types';

const NOW = new Date('2026-12-07T14:00:00.000Z');
const P1 = '11111111-1111-4111-8111-111111111111';
const C1 = '22222222-2222-4222-8222-222222222222';

function item(over: Partial<PoolItem> = {}): PoolItem {
  return {
    ref: 'task:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    source: 'task',
    title: 'Do the thing',
    client_id: null,
    project_id: null,
    site_id: null,
    person: null,
    waiting_since: null,
    created_at: '2026-12-01T12:00:00.000Z',
    due: null,
    minutes: 15,
    minutes_basis: 'default',
    ask_kind: 'do',
    tags: [],
    facts: {},
    ...over,
  };
}

function project(over: Partial<PoolProject> = {}): PoolProject {
  return {
    project_id: P1,
    name: 'Stronghold',
    client_id: C1,
    money: { amount: 4500, basis: 'scheduled_invoice', at_finish: true },
    last_movement_at: '2026-11-25T14:00:00.000Z',
    waits_on: { who: 'client', name: 'Brian', since: '2026-11-30T14:00:00.000Z' },
    open_task_count: 2,
    ...over,
  };
}

function pool(items: PoolItem[], projects: Record<string, PoolProject> = {}, over: Partial<Pool> = {}): Pool {
  return { owner_id: 'mike', checked_at: NOW.toISOString(), items, projects, item_money: {}, held_for_admin_day: 0, ...over };
}

describe('unitKeyOf (spec 6.1)', () => {
  it('a project item is the project unit', () => {
    expect(unitKeyOf(item({ project_id: P1, person: { key: 'contact:x', name: 'Kue', type: 'contact' } }))).toBe(`project:${P1}`);
  });
  it('no project and a contact waits: the contact', () => {
    expect(unitKeyOf(item({ person: { key: 'contact:abc', name: 'Jess', type: 'contact' } }))).toBe('person:contact:abc');
  });
  it('no project and a sender address waits: the address', () => {
    expect(unitKeyOf(item({ person: { key: 'email:a@b.com', name: 'A', type: 'lead' } }))).toBe('person:email:a@b.com');
  });
  it('a staff member waits on a client item: the client', () => {
    expect(unitKeyOf(item({ client_id: C1, person: { key: 'staff:s1', name: 'Sabeen', type: 'staff' } }))).toBe(`person:client:${C1}`);
  });
  it('a client fallback person keys by the client', () => {
    expect(unitKeyOf(item({ client_id: C1, person: { key: `client:${C1}`, name: 'Herba', type: 'contact' } }))).toBe(`person:client:${C1}`);
  });
  it('nobody waits: the item alone', () => {
    expect(unitKeyOf(item())).toBe('item:task:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  });
});

describe('moveFor (spec 6.3)', () => {
  const jess = { key: 'contact:j', name: 'Jess', type: 'contact' as const };

  it('drops a leading "Mike, " from the title', () => {
    expect(moveTitle('Mike, switch the plugin')).toBe('Switch the plugin');
    expect(moveFor(item({ title: 'Mike, switch the plugin' })).text).toBe('Switch the plugin');
  });

  it('a send card with no closer tag is "check the draft", not a real action', () => {
    const m = moveFor(item({ title: 'Send Jess the drafted reply', person: jess }));
    expect(m.text).toBe('Check the draft answers Jess');
    expect(m.real_action).toBe(false);
    expect(m.ask_kind).toBe('review');
  });

  it('a send card proven by draft-ready is the send', () => {
    const m = moveFor(item({ title: 'Send Jess the drafted reply', person: jess, tags: ['draft-ready'], ask_kind: 'send' }));
    expect(m.text).toBe('Send Jess the drafted reply');
    expect(m.real_action).toBe(true);
    expect(m.ask_kind).toBe('send');
  });

  it('draft-ready is not proof when a placeholder is left in the card', () => {
    const m = moveFor(item({ title: 'Send Jess the drafted reply', person: jess, tags: ['draft-ready'], facts: { placeholder: true } }));
    expect(m.text).toBe('Check the draft answers Jess');
    expect(m.real_action).toBe(false);
  });

  it('draft-ready is not proof while a question on the card is open', () => {
    const m = moveFor(item({ title: 'Send Jess the drafted reply', person: jess, tags: ['draft-ready'], facts: { open_question: true } }));
    expect(m.real_action).toBe(false);
  });

  it('draft-incomplete becomes the missing answer the closer named', () => {
    const m = moveFor(
      item({ title: 'Send Jess the drafted reply', person: jess, tags: ['draft-incomplete'], facts: { missing_answer: 'Find out whether the form can collect social security numbers safely.' } }),
    );
    expect(m.text).toBe('Find out: whether the form can collect social security numbers safely');
    expect(m.real_action).toBe(true);
    expect(m.text.toLowerCase()).not.toContain('send');
  });

  it('draft-incomplete with no named answer still never says send', () => {
    const m = moveFor(item({ title: 'Send Jess the drafted reply', person: jess, tags: ['draft-incomplete'] }));
    expect(m.text).toBe('Find out what the draft for Jess is missing');
  });

  it('a send ask kind with a title that does not start "Send" is still checked', () => {
    expect(moveFor(item({ title: 'Reply to Dan about the calendar', ask_kind: 'send' })).real_action).toBe(false);
  });

  it('"Find out the status" shows the action the card names', () => {
    const m = moveFor(item({ title: 'Find out the status of the Events Calendar plugin', facts: { named_action: 'switch The Events Calendar Pro to the free version' } }));
    expect(m.text).toBe('Switch The Events Calendar Pro to the free version');
    expect(m.real_action).toBe(true);
  });

  it('"Find out the status" with no named action keeps its title', () => {
    expect(moveFor(item({ title: 'Find out the status of the DNS move' })).text).toBe('Find out the status of the DNS move');
  });

  it('carries the item minutes and basis', () => {
    const m = moveFor(item({ minutes: 20, minutes_basis: 'estimate' }));
    expect(m).toMatchObject({ minutes: 20, minutes_basis: 'estimate', ref: item().ref });
  });
});

describe('defaultItemOrder', () => {
  it('an outage comes before a quicker routine card in the same unit, then security, then a person waiting', () => {
    const routine = item({ ref: 'task:r', title: 'Re-enable updates in WPMU DEV', minutes: 5, project_id: P1 });
    const outage = item({ ref: 'site:s', source: 'site_incident', title: 'herbapumps.com is down', minutes: 20, project_id: P1, facts: { incident: true } });
    const security = item({ ref: 'task:k', title: 'Rotate the leaked key', minutes: 30 });
    const client = item({ ref: 'task:c', minutes: 60, person: { key: 'contact:x', name: 'Jess', type: 'contact' } });
    const agent = item({ ref: 'task:g', minutes: 1, person: { key: 'agent:d', name: 'Dox', type: 'agent' } });
    expect([routine, agent, client, security, outage].sort(defaultItemOrder).map((i) => i.ref)).toEqual(['site:s', 'task:k', 'task:c', 'task:g', 'task:r']);
    expect(itemUrgency(outage)).toBe(0);
    expect(buildLines(pool([routine, outage], { [P1]: project() }), NOW)[0].move?.ref).toBe('site:s');
  });

  it('a project task that says the live site is down comes before routine work in the same project', () => {
    const routine = item({ ref: 'task:r', title: 'Update the site plugins', minutes: 5, project_id: P1 });
    const down = item({ ref: 'task:d', title: 'Restore the live site. It is down', minutes: 30, project_id: P1 });
    const tagged = item({ ref: 'task:t', title: 'Look at the host', minutes: 30, project_id: P1, tags: ['outage'] });
    expect(buildLines(pool([routine, down], { [P1]: project() }), NOW)[0].move?.ref).toBe('task:d');
    expect(itemUrgency(tagged)).toBe(0);
    expect(itemUrgency(item({ title: 'Rotate the SendGrid key' }))).toBe(1);
  });

  it('an outside deadline first, nearest first, then the longest wait, then fewer minutes', () => {
    const a = item({ ref: 'task:a', minutes: 5 });
    const b = item({ ref: 'task:b', waiting_since: '2026-11-20T00:00:00.000Z' });
    const c = item({ ref: 'task:c', due: { at: '2026-12-20T00:00:00.000Z', outside: true, source: 'client' } });
    const d = item({ ref: 'task:d', due: { at: '2026-12-10T00:00:00.000Z', outside: true, source: 'client' } });
    const e = item({ ref: 'task:e', minutes: 60 });
    expect([a, b, c, d, e].sort(defaultItemOrder).map((i) => i.ref)).toEqual(['task:d', 'task:c', 'task:b', 'task:a', 'task:e']);
  });
});

describe('buildLines (spec 6)', () => {
  it('folds a project\'s cards into one line, with the project\'s live facts and his move', () => {
    const a = item({ ref: 'task:a', title: 'Look over the staged site before Brian sees it', project_id: P1, minutes: 20, waiting_since: '2026-12-01T00:00:00.000Z' });
    const b = item({ ref: 'question:b', source: 'question', title: 'Which hero image?', project_id: P1, minutes: 5, waiting_since: '2026-12-05T00:00:00.000Z' });
    const [line] = buildLines(pool([b, a], { [P1]: project() }), NOW);
    expect(line.unit_key).toBe(`project:${P1}`);
    expect(line.kind).toBe('project');
    expect(line.title).toBe('Stronghold');
    expect(line.client_id).toBe(C1);
    expect(line.money).toEqual({ amount: 4500, basis: 'scheduled_invoice', at_finish: true });
    expect(line.still).toEqual({ since: '2026-11-25T14:00:00.000Z', days: 12, basis: 'movement' });
    expect(line.move?.ref).toBe('task:a');
    expect(line.move?.minutes).toBe(20);
    expect(line.waits_on).toEqual({ who: 'mike', name: null, since: '2026-12-01T00:00:00.000Z' });
    expect(line.members).toEqual(['task:a', 'question:b']);
    expect(line.checked_at).toBe(NOW.toISOString());
  });

  it('a project with no item of his gets a line with no move, waiting on whoever the project waits on', () => {
    const [line] = buildLines(pool([], { [P1]: project() }), NOW);
    expect(line.move).toBeNull();
    expect(line.waits_on).toEqual({ who: 'client', name: 'Brian', since: '2026-11-30T14:00:00.000Z' });
    expect(line.members).toEqual([]);
  });

  it('a project with no recorded movement shows still as unknown, never a guessed number', () => {
    const [line] = buildLines(pool([item({ project_id: P1 })], { [P1]: project({ last_movement_at: null }) }), NOW);
    expect(line.still).toEqual({ since: null, days: null, basis: 'movement' });
  });

  it('a person line folds every item of that person and is still since the oldest wait', () => {
    const jess = { key: 'contact:j', name: 'Jess', type: 'contact' as const };
    const a = item({ ref: 'thread:mike@x.com:1', source: 'thread', title: 'Reply to Jess: forms', person: jess, waiting_since: '2026-12-03T14:00:00.000Z', client_id: C1 });
    const b = item({ ref: 'task:b', title: 'Send Jess the plugin note', person: jess, waiting_since: '2026-12-05T14:00:00.000Z', client_id: C1 });
    const [line] = buildLines(pool([a, b]), NOW);
    expect(line.unit_key).toBe('person:contact:j');
    expect(line.kind).toBe('person');
    expect(line.title).toBe('Jess');
    expect(line.still).toEqual({ since: '2026-12-03T14:00:00.000Z', days: 4, basis: 'waiting_since' });
    expect(line.waits_on.who).toBe('mike');
    expect(line.members).toHaveLength(2);
    expect(line.money).toEqual({ amount: null, basis: 'none', at_finish: false });
  });

  it('a person line by client is titled with the client name', () => {
    const a = item({ client_id: C1, person: { key: `client:${C1}`, name: 'Herba', type: 'contact' }, facts: { client_name: 'Herba Re-Leaf' } });
    expect(buildLines(pool([a]), NOW)[0].title).toBe('Herba Re-Leaf');
  });

  it('an item line is still since it was made when nobody waits', () => {
    const [line] = buildLines(pool([item({ title: 'Mike, rotate the key' })]), NOW);
    expect(line.kind).toBe('item');
    expect(line.title).toBe('Rotate the key');
    expect(line.still).toEqual({ since: '2026-12-01T12:00:00.000Z', days: 6, basis: 'created' });
  });

  it('an item that chases an unpaid invoice carries its balance', () => {
    const a = item({ ref: 'task:pay', client_id: C1, person: { key: 'contact:j', name: 'Jess', type: 'contact' } });
    const [line] = buildLines(pool([a], {}, { item_money: { 'task:pay': { amount: 1200, invoice_id: 'inv1' } } }), NOW);
    expect(line.money).toEqual({ amount: 1200, basis: 'unpaid_invoice', at_finish: false });
  });

  it('the move is the best item by the order given; the ranking task can pass its own', () => {
    const a = item({ ref: 'task:a', project_id: P1, minutes: 5 });
    const b = item({ ref: 'task:b', project_id: P1, minutes: 60 });
    expect(buildLines(pool([a, b], { [P1]: project() }), NOW)[0].move?.ref).toBe('task:a');
    const bigFirst = (x: PoolItem, y: PoolItem) => y.minutes - x.minutes;
    expect(buildLines(pool([a, b], { [P1]: project() }), NOW, { order: bigFirst })[0].move?.ref).toBe('task:b');
  });

  it('a site is set when the members name one site, and null when they name two', () => {
    const s = '33333333-3333-4333-8333-333333333333';
    const t = '44444444-4444-4444-8444-444444444444';
    expect(buildLines(pool([item({ ref: 'task:a', project_id: P1, site_id: s }), item({ ref: 'task:b', project_id: P1 })], { [P1]: project() }), NOW)[0].site_id).toBe(s);
    expect(buildLines(pool([item({ ref: 'task:a', project_id: P1, site_id: s }), item({ ref: 'task:b', project_id: P1, site_id: t })], { [P1]: project() }), NOW)[0].site_id).toBeNull();
  });

  it('lines come out in unit key order', () => {
    const lines = buildLines(pool([item({ ref: 'task:z' }), item({ ref: 'task:a' }), item({ ref: 'task:m', project_id: P1 })], { [P1]: project() }), NOW);
    expect(lines.map((l) => l.unit_key)).toEqual(['item:task:a', 'item:task:z', `project:${P1}`]);
  });
});
