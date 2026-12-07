/**
 * The day (spec ~/Documents/projects/priority-rework/spec.md 8; task 6f6fe575): a site update on a site that is closed
 * to updates in the daytime goes to the quick group with "after 6pm", never today (spec 8.5).
 */
import { describe, it, expect } from 'vitest';
import { buildLines } from '../line';
import { ladderItemOrder, rankUnits, outranksRun } from '../rank';
import { buildDay, heldToAfterSix } from '../day';
import { AFTER_SIX_WORDS } from '../rules';
import type { Pool, PoolItem, RankFacts } from '../types';
import { CLIENTS, SITES, TZ, calendar, item } from './fixtures/scenarios';

const NOW = '2026-12-15T14:00:00.000Z'; // Tuesday 9:00 ET

function dayOf(items: PoolItem[], now = NOW) {
  const at = new Date(now);
  const byRef = Object.fromEntries(items.map((i) => [i.ref, i]));
  const pool: Pool = { owner_id: 'mike', checked_at: now, items, projects: {}, item_money: {}, held_for_admin_day: 0 };
  const facts: RankFacts = { timezone: TZ, items: byRef, projects: {}, clients: CLIENTS, sites: SITES, upcoming_meeting_emails: [] };
  const ranked = rankUnits(buildLines(pool, at, { order: ladderItemOrder(facts, at) }), facts, at);
  return { ranked, day: buildDay(ranked, calendar(), at, TZ, { items: byRef, sites: SITES }) };
}

const offHours = item(90, 'A', { title: 'Run the plugin updates on VT Standard', client_id: 'vtstandard', site_id: 'vt-site', tags: ['site-update'], minutes: 10, facts: { client_name: 'VT Standard' } });
const anyTime = item(90, 'B', { title: 'Run the plugin updates on the small site', client_id: 'smallsite', site_id: 'small-site', tags: ['site-update'], minutes: 10, facts: { client_name: 'A low traffic client' } });

function groupOf(day: ReturnType<typeof buildDay>, unitKeyPart: string) {
  return day.groups.find((g) => g.unit_keys.some((k) => k.includes(unitKeyPart)))?.key ?? null;
}

describe('site updates and the update window (spec 8.5)', () => {
  it('a site update on a site closed 09:00 to 17:00 goes to quick with "after 6pm", never today', () => {
    const { day } = dayOf([offHours, anyTime]);
    expect(groupOf(day, 's90-a')).toBe('quick');
    expect(day.after_six.some((k) => k.includes('s90-a'))).toBe(true);
    const unit = day.units.find((u) => u.line.members.includes(offHours.ref))!;
    expect(unit.line.move?.text).toContain(AFTER_SIX_WORDS);
    const today = day.groups.find((g) => g.key === 'today')!;
    expect(today.unit_keys.some((k) => k.includes('s90-a'))).toBe(false);
  });

  it('a site open to updates at any time stays where its rank puts it, with no after-6pm words', () => {
    const { day } = dayOf([offHours, anyTime]);
    expect(day.after_six.some((k) => k.includes('s90-b'))).toBe(false);
    const unit = day.units.find((u) => u.line.members.includes(anyTime.ref))!;
    expect(unit.line.move?.text ?? '').not.toContain(AFTER_SIX_WORDS);
    expect(groupOf(day, 's90-b')).not.toBeNull();
  });

  it('an emergency site update stays in now: a crisis is never held to the evening', () => {
    const down = item(90, 'C', { title: 'Run the plugin updates: the site is down after the host change', client_id: 'vtstandard', site_id: 'vt-site', tags: ['site-update', 'site-down'], minutes: 10, facts: { client_name: 'VT Standard' } });
    const { day } = dayOf([down]);
    expect(groupOf(day, 's90-c')).toBe('now');
    expect(day.after_six).toEqual([]);
  });

  it('heldToAfterSix reads the site window through updateWindowAllows (weekends are open)', () => {
    const saturday = '2026-12-19';
    const { ranked } = dayOf([offHours]);
    const input = { items: { [offHours.ref]: offHours }, sites: SITES };
    expect(heldToAfterSix(ranked[0], input, '2026-12-15', TZ)).toBe(true);
    expect(heldToAfterSix(ranked[0], input, saturday, TZ)).toBe(false);
  });
});

describe('the at-once compare (spec 9.3)', () => {
  const small = item(91, 'A', { title: 'Answer Kue on the product page', client_id: 'thermalnetics', minutes: 10, waiting_since: '2026-12-15T13:00:00.000Z', ask_kind: 'answer', facts: { client_name: 'Thermalnetics' } });
  const old = item(91, 'B', { title: 'Tidy the internal notes', minutes: 20, facts: { internal: true } });
  const urgent = item(91, 'C', { title: 'Rotate the exposed SendGrid key', minutes: 10, tags: ['security'], facts: { internal: true } });

  it('a new unit that ranks above everything still open outranks the run; one below it does not', () => {
    const { ranked } = dayOf([small, old]);
    const run = { units: ranked.filter((u) => u.line.members.includes(old.ref)), groups: [{ key: 'today', unit_keys: ranked.filter((u) => u.line.members.includes(old.ref)).map((u) => u.line.unit_key) }] };
    const out = outranksRun(ranked, run, []);
    expect(out.map((u) => u.line.move?.ref)).toEqual([small.ref]);
    // Once the open unit is finished on the board, nothing is left open, so a new unit still outranks the rest of the day.
    expect(outranksRun(ranked, run, [{ ref_key: old.ref, state: 'finished' }]).map((u) => u.line.move?.ref)).toEqual([small.ref]);
    // A unit already on today's board is never new.
    expect(outranksRun(ranked, run, [{ ref_key: small.ref, state: 'open' }])).toEqual([]);
  });

  it('only an at-once addition still open on the board holds back a lower arrival; a card no run placed does not (spec 9.3)', () => {
    const { ranked } = dayOf([small, old]);
    const run = { units: [], groups: [{ key: 'today', unit_keys: [] }] };
    // An earlier arrival (group new) still open holds back the lower unit; the same card added by Mike (no group) does not.
    expect(outranksRun(ranked, run, [{ ref_key: small.ref, state: 'open', group_key: 'new' }]).map((u) => u.line.move?.ref)).toEqual([]);
    expect(outranksRun(ranked, run, [{ ref_key: small.ref, state: 'open', group_key: null }]).map((u) => u.line.move?.ref)).toEqual([old.ref]);
  });

  it('a crisis or risk cut never appears in outranks: emergencies keep their own path', () => {
    const { ranked } = dayOf([urgent, old]);
    const oldUnit = ranked.find((u) => u.line.members.includes(old.ref))!;
    expect(ranked.find((u) => u.line.members.includes(urgent.ref))!.rung).toBe('risk_cut');
    const out = outranksRun(ranked, { units: [oldUnit], groups: [{ key: 'today', unit_keys: [oldUnit.line.unit_key] }] }, []);
    expect(out).toEqual([]);
  });
});
