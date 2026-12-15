/**
 * The ladder against Mike's ten scenarios (spec ~/Documents/projects/priority-rework/spec.md 7.7; task 6f6fe575). Each
 * fixture runs the whole pure path: lines with the ladder's order inside a unit, the ranking, then the day. The order is
 * the day's: the `now` group, today in the order the day runs, then every other unit by rank.
 */
import { describe, it, expect } from 'vitest';
import { buildLines } from '../line';
import { ladderItemOrder, rankUnits, tierShift } from '../rank';
import { buildDay } from '../day';
import { rungIndex } from '../rules';
import type { Pool, RankFacts, RankedUnit } from '../types';
import { CLIENTS, SCENARIOS, SITES, TZ, item, type Scenario } from './fixtures/scenarios';

function run(s: Scenario) {
  const now = new Date(s.now);
  const items = Object.fromEntries(s.items.map((i) => [i.ref, i]));
  const pool: Pool = { owner_id: 'mike', checked_at: s.now, items: s.items, projects: s.projects, item_money: {}, held_for_admin_day: s.held_for_admin_day ?? 0 };
  const facts: RankFacts = { timezone: TZ, items, projects: s.projects, clients: CLIENTS, sites: SITES, upcoming_meeting_emails: s.upcoming_meeting_emails };
  const lines = buildLines(pool, now, { order: ladderItemOrder(facts, now) });
  const ranked = rankUnits(lines, facts, now);
  const day = buildDay(ranked, s.calendar, now, TZ, { items, sites: SITES });
  const letterOf = new Map(s.items.map((i) => [i.ref, i.letter]));
  const byKey = new Map<string, RankedUnit>([...ranked, ...day.extra_units].map((u) => [u.line.unit_key, u]));
  const label = (key: string) => {
    const u = byKey.get(key)!;
    if (day.extra_units.includes(u)) return 'INBOX';
    return u.line.members.map((m) => letterOf.get(m) ?? m).sort().join('');
  };
  return { ranked, day, order: day.order.map(label) };
}

describe('the ten scenarios rank the way Mike ranked them', () => {
  function expectOrder(s: Scenario, expected: string[][]) {
    const { order } = run(s);
    const floating = new Set(s.floating ?? []);
    const placed = order.filter((l) => !floating.has(l));
    // Every unit Mike placed is there, and nothing else is.
    expect([...placed].sort()).toEqual([...expected.flat()].sort());
    // Groups come in his order; inside a group the order is free.
    let at = 0;
    for (const group of expected) {
      const slice = placed.slice(at, at + group.length);
      expect({ scenario: s.id, at, got: [...slice].sort() }).toEqual({ scenario: s.id, at, got: [...group].sort() });
      at += group.length;
    }
    for (const letter of Object.keys(s.absent ?? {})) expect(order).not.toContain(letter);
  }

  for (const s of SCENARIOS) {
    if (s.pending) {
      // Ladder v2 disagrees with Mike here; Dox answers before the rung table changes (spec 7.7).
      it(`scenario ${s.id}: ${s.name} (the ladder's current order, pending Dox)`, () => expectOrder(s, s.pending!.ladder));
      it.todo(`scenario ${s.id}: Mike's order, once Dox answers: ${s.pending.question}`);
      continue;
    }
    it(`scenario ${s.id}: ${s.name}`, () => expectOrder(s, s.expected));
  }
});

describe('fixed points of the ladder', () => {
  it('a tier 1 unit sorts one rung higher and a tier 3 unit one lower, from rung 3 down only', () => {
    const cw = rungIndex('client_waiting');
    expect(tierShift(cw, 'client_waiting', 1)).toBe(cw - 1);
    expect(tierShift(cw, 'client_waiting', 3)).toBe(cw + 1);
    expect(tierShift(cw, 'client_waiting', 2)).toBe(cw);
    expect(tierShift(cw, 'client_waiting', null)).toBe(cw);
    // Never into the crisis rungs, never out of them.
    expect(tierShift(rungIndex('own_mistake'), 'own_mistake', 1)).toBe(rungIndex('own_mistake'));
    expect(tierShift(rungIndex('risk_cut'), 'risk_cut', 3)).toBe(rungIndex('risk_cut'));
  });

  it('an old low-value card never climbs because it is old (scenario 3, the Wild Beauty card ranks last)', () => {
    const { ranked } = run(SCENARIOS.find((s) => s.id === 3)!);
    expect(ranked[ranked.length - 1].rung).toBe('clutter');
  });

  it('cards of one project are one decision, and its move is the real next step (scenario 9, Stronghold)', () => {
    const { ranked } = run(SCENARIOS.find((s) => s.id === 9)!);
    const stronghold = ranked.find((u) => u.line.unit_key === 'project:p-stronghold')!;
    expect(stronghold.line.members).toHaveLength(3);
    expect(stronghold.line.move?.ref).toBe('task:s9-c');
    expect(stronghold.rung).toBe('finish_step');
  });

  it('the run carries reasons but never shows a score to Mike', () => {
    const { ranked } = run(SCENARIOS[0]);
    for (const u of ranked) {
      expect(u.why.length).toBeGreaterThan(0);
      expect(u.line.move?.text ?? '').not.toMatch(/rung|tier|score/i);
    }
  });
});

describe('an email turned into a task for Mike ranks as the email would (task e5780db3)', () => {
  // A 5-day-old paid-work email from an existing client, as a thread and as a task, among a pile of overdue client replies.
  const NOW = '2026-12-15T15:00:00.000Z';
  const WAITED = '2026-12-10T16:31:46.000Z';
  function placeOf(ref: string, mine: ReturnType<typeof item>[]) {
    const pile = Array.from({ length: 30 }, (_, n) =>
      item(90, `P${n}`, { title: `Reply about thing ${n}`, client_id: 'griswold', person: { key: `contact:p${n}`, name: `P${n}`, type: 'contact' }, waiting_since: '2026-11-20T15:00:00.000Z', facts: { task_source: 'email', client_name: 'Griswold Controls' }, due: { at: '2026-12-01T05:00:00.000Z', outside: true, source: 'client_email' } }),
    );
    const items = [...pile, ...mine];
    const now = new Date(NOW);
    const byRef = Object.fromEntries(items.map((i) => [i.ref, i]));
    const pool: Pool = { owner_id: 'mike', checked_at: NOW, items, projects: {}, item_money: {}, held_for_admin_day: 0 };
    const facts: RankFacts = { timezone: TZ, items: byRef, projects: {}, clients: CLIENTS, sites: SITES, upcoming_meeting_emails: [] };
    const ranked = rankUnits(buildLines(pool, now, { order: ladderItemOrder(facts, now) }), facts, now);
    return ranked.findIndex((u) => u.line.members.includes(ref)) + 1;
  }
  const lead = { type: 'lead' as const };

  it('puts the task in the same top place as the same email left as a thread', () => {
    const thread = item(91, 'T', { ref: 'thread:mike@becomeindelible.com:t1', source: 'thread', ask_kind: 'answer', title: 'Reply to Marcia: games page', client_id: 'griswold', person: { key: 'contact:marcia', name: 'Marcia', ...lead }, waiting_since: WAITED, created_at: WAITED, facts: { lead: true, existing_client: true } });
    const task = item(91, 'K', { ref: 'task:k1', title: 'Marcia: games on the site, reply ready for you', client_id: 'griswold', person: { key: 'contact:marcia', name: 'Marcia', ...lead }, waiting_since: WAITED, created_at: '2026-12-10T16:32:58.000Z', due: { at: '2026-12-12T05:00:00.000Z', outside: true, source: 'task' }, facts: { task_source: 'email', lead: true, existing_client: true, client_name: 'Griswold Controls' } });
    expect(placeOf(thread.ref, [thread])).toBe(1);
    expect(placeOf(task.ref, [task])).toBe(1);
  });
});
