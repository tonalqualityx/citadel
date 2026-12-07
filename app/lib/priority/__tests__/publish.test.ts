/**
 * The dashboard shows the same groups as the daily message (spec ~/Documents/projects/priority-rework/spec.md 8.6; task
 * 67eb8b4b). A run built from the scenarios is turned into the board list the morning run writes, the board's sections are
 * read from it, and they hold the run's groups in the run's order. The 5am message is rendered from the same run by its own
 * renderer (the machine's priority_message.py) and again from the board's groups: the two messages are the same text.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { buildLines } from '../line';
import { ladderItemOrder, rankUnits } from '../rank';
import { buildDay } from '../day';
import { boardListFromRun, cardLabel, cardReason, isMikesCard, BOARD_GROUP_ORDER } from '../publish';
import type { PriorityRunDto } from '../run';
import type { Pool, RankedUnit, RankFacts } from '../types';
import { boardSections, orderBySections } from '@/lib/quest-board/sections';
import { parseBoardRef } from '@/lib/quest-board/ref';
import { CLIENTS, SCENARIOS, SITES, TZ, type Scenario } from './fixtures/scenarios';

const RENDERER = join(homedir(), '.claude/tools/front-session/priority_message.py');

function fakeUuid(seed: string): string {
  const h = createHash('sha1').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Scenario refs are short names; the board takes only real refs, so tasks and questions get a stable uuid. */
function realRef(ref: string): string {
  if (parseBoardRef(ref)) return ref;
  const kind = ref.startsWith('question:') ? 'question' : 'task';
  return `${kind}:${fakeUuid(ref)}`;
}

function runOf(s: Scenario): PriorityRunDto {
  const at = new Date(s.now);
  const items = Object.fromEntries(s.items.map((i) => [i.ref, i]));
  const pool: Pool = { owner_id: 'mike', checked_at: s.now, items: s.items, projects: s.projects, item_money: {}, held_for_admin_day: s.held_for_admin_day ?? 0 };
  const facts: RankFacts = { timezone: TZ, items, projects: s.projects, clients: CLIENTS, sites: SITES, upcoming_meeting_emails: s.upcoming_meeting_emails };
  const ranked = rankUnits(buildLines(pool, at, { order: ladderItemOrder(facts, at) }), facts, at);
  const day = buildDay(ranked, s.calendar, at, TZ, { items, sites: SITES });
  const units: RankedUnit[] = day.units.map((u) => ({
    ...u,
    line: { ...u.line, move: u.line.move ? { ...u.line.move, ref: realRef(u.line.move.ref) } : null, members: u.line.members.map(realRef) },
  }));
  return {
    id: fakeUuid(`run-${s.id}`),
    owner_user_id: '3ecfb7be-20bb-43cb-9b4d-31c44337dc81',
    date: day.day.date,
    kind: 'morning',
    ruleset: 'test',
    built_at: s.now,
    units,
    groups: day.groups,
    day: day.day,
    counts: { moving_without_you: 3, waiting_on_others: 4, held_for_admin_day: s.held_for_admin_day ?? 0 },
    message_text: null,
    delivered_at: null,
    delivery: null,
    created_at: s.now,
    updated_at: s.now,
  };
}

/** The run's groups as the message lists them: group order, then each group's units that have a move. */
function messageGroups(run: PriorityRunDto): { key: string; unit_keys: string[] }[] {
  const withMove = new Set(run.units.filter((u) => u.line.move).map((u) => u.line.unit_key));
  const byKey = new Map(run.groups.map((g) => [g.key, g]));
  return BOARD_GROUP_ORDER.flatMap((key) => {
    const keys = (byKey.get(key)?.unit_keys ?? []).filter((k) => withMove.has(k));
    return keys.length ? [{ key, unit_keys: keys }] : [];
  });
}

/** What the dashboard shows: the board's sections, from cards built in the board list's order, read back as unit keys. */
function dashboardGroups(run: PriorityRunDto): { key: string; unit_keys: string[] }[] {
  const list = boardListFromRun(run);
  const cards = list.items.map((it, position) => ({ id: it.ref, slot: 'open' as const, group: list.fields.get(it.ref)!.group_key as 'now' | 'today' | 'quick' | 'new', position }));
  const sections = boardSections(cards) ?? [];
  return sections.map((s) => ({ key: s.key, unit_keys: s.item_ids.map((ref) => list.fields.get(ref)!.unit_key) }));
}

function render(run: PriorityRunDto): string {
  const dir = mkdtempSync(join(tmpdir(), 'priority-publish-'));
  const file = join(dir, 'run.json');
  writeFileSync(file, JSON.stringify(run));
  return execFileSync('python3', [RENDERER, 'render', file], { encoding: 'utf8' });
}

describe('the dashboard groups are the daily message groups (spec 8.6)', () => {
  for (const s of SCENARIOS) {
    it(`scenario ${s.id}: the board holds the run's groups in the run's order`, () => {
      const run = runOf(s);
      const dash = dashboardGroups(run);
      expect(dash).toEqual(messageGroups(run));
      expect(dash.length).toBeGreaterThan(0);
    });
  }

  it.skipIf(!existsSync(RENDERER))('the 5am message rendered from the run and from the dashboard groups is the same text', () => {
    for (const s of SCENARIOS) {
      const run = runOf(s);
      const fromRun = render(run);
      const dash = dashboardGroups(run);
      const fromBoard = render({ ...run, groups: dash.map((g) => ({ key: g.key as 'now', label: run.groups.find((r) => r.key === g.key)!.label, unit_keys: g.unit_keys })) });
      expect(fromBoard, `scenario ${s.id}`).toBe(fromRun);
      expect(fromRun).toContain('Today');
    }
  });
});

describe('the board list a run writes', () => {
  const run = runOf(SCENARIOS[0]);
  const list = boardListFromRun(run);

  it('writes one card per unit, the move ref, the group, the unit, the run and the line facts', () => {
    const placed = list.groups.flatMap((g) => g.unit_keys);
    expect(list.items).toHaveLength(placed.length);
    expect(new Set(list.items.map((i) => i.ref)).size).toBe(list.items.length);
    for (const it of list.items) {
      const f = list.fields.get(it.ref)!;
      const unit = run.units.find((u) => u.line.unit_key === f.unit_key)!;
      expect(it.ref).toBe(unit.line.move!.ref);
      expect(f.run_id).toBe(run.id);
      expect(['now', 'today', 'quick']).toContain(f.group_key);
      expect(f.line).toMatchObject({ money: unit.line.money, still: unit.line.still, waits_on: unit.line.waits_on, minutes: unit.line.move!.minutes });
      expect(it.ask_kind).toBe(unit.line.move!.ask_kind);
      expect(it.size_minutes).toBeGreaterThanOrEqual(1);
      expect(it.label!.length).toBeLessThanOrEqual(300);
    }
  });

  it('labels a card with the line title and the move, and gives the still and waits words as its reason', () => {
    const unit = run.units.find((u) => u.line.move)!;
    const label = cardLabel(unit);
    expect(label).toContain(unit.line.move!.text);
    const reason = cardReason(unit) ?? '';
    expect(reason).not.toMatch(/[–—]/);
    expect(reason).not.toContain('Waits on you');
  });

  it('leaves out a unit with no move and a ref the board cannot read', () => {
    const noMove = { ...run.units[0], line: { ...run.units[0].line, unit_key: 'item:nomove', move: null } };
    const badRef = { ...run.units[0], line: { ...run.units[0].line, unit_key: 'item:bad', move: { ...run.units[0].line.move!, ref: 'task:not-a-uuid' } } };
    const out = boardListFromRun({ id: run.id, units: [noMove, badRef], groups: [{ key: 'today', label: 'Today', unit_keys: ['item:nomove', 'item:bad'] }] });
    expect(out.items).toEqual([]);
    expect(out.groups).toEqual([]);
  });
});

describe('which cards are Mike\'s and stay as he set them', () => {
  const base = { id: 'x', ref_key: 'task:x', state: 'open', state_version: 1, position: 0, emergency_at: null };
  it('his adds, taps and flags, and today\'s chat adds, stay', () => {
    expect(isMikesCard({ ...base, added_by: 'mike' })).toBe(true);
    expect(isMikesCard({ ...base, added_by: 'carry', state_by: 'mike' })).toBe(true);
    expect(isMikesCard({ ...base, added_by: 'carry', emergency_by: 'mike' })).toBe(true);
    expect(isMikesCard({ ...base, added_by: 'bast', group_key: null })).toBe(true);
  });
  it('carried cards and an earlier run\'s cards follow the run', () => {
    expect(isMikesCard({ ...base, added_by: 'carry', state_by: 'rule' })).toBe(false);
    expect(isMikesCard({ ...base, added_by: 'bast', group_key: 'today', state_by: 'bast' })).toBe(false);
  });
});

describe('the board sections', () => {
  it('are null when no run placed a card, so the screen keeps its one row', () => {
    expect(boardSections([{ id: 'a', slot: 'open', group: null, position: 0 }])).toBeNull();
  });
  it('follow the run order, put an unplaced emergency in Needs you now and the rest last', () => {
    const s = boardSections([
      { id: 'e', slot: 'emergency', group: null, position: 9 },
      { id: 'q', slot: 'open', group: 'quick', position: 2 },
      { id: 't', slot: 'open', group: 'today', position: 1 },
      { id: 'm', slot: 'open', group: null, position: 5 },
      { id: 'f', slot: 'finished', group: 'today', position: 0 },
    ])!;
    expect(s.map((x) => [x.key, x.item_ids])).toEqual([['now', ['e']], ['today', ['t', 'f']], ['quick', ['q']], ['other', ['m']]]);
    expect(s.map((x) => x.label)).toEqual(['Needs you now', 'Today', 'Quick ones', 'Also on your board']);
  });

  it('keep two morning crises in the run order, not in the order they were flagged (a carried crisis comes second)', () => {
    // The board reads emergencies oldest flag first, so the carried crisis arrives first; the run placed it second.
    const s = boardSections([
      { id: 'carried', slot: 'emergency', group: 'now', position: 1 },
      { id: 'higher', slot: 'emergency', group: 'now', position: 0 },
      { id: 't', slot: 'open', group: 'today', position: 2 },
    ])!;
    expect(s[0]).toMatchObject({ key: 'now', item_ids: ['higher', 'carried'] });
  });

  it('show a card Mike flags an emergency in Needs you now, after the run\'s own crises, keeping its group', () => {
    const s = boardSections([
      { id: 'flagged', slot: 'emergency', group: 'quick', position: 3 },
      { id: 'crisis', slot: 'open', group: 'now', position: 0 },
      { id: 't', slot: 'open', group: 'today', position: 1 },
      { id: 'q', slot: 'open', group: 'quick', position: 2 },
    ])!;
    expect(s.map((x) => [x.key, x.item_ids])).toEqual([['now', ['crisis', 'flagged']], ['today', ['t']], ['quick', ['q']]]);
  });

  it('order the board\'s cards by section so the numbers run through the sections as shown', () => {
    const cards = [{ id: 'carried' }, { id: 'higher' }, { id: 't' }, { id: 'stray' }];
    const out = orderBySections(cards, [{ key: 'now', label: 'Needs you now', item_ids: ['higher', 'carried'] }, { key: 'today', label: 'Today', item_ids: ['t'] }]);
    expect(out.map((c) => c.id)).toEqual(['higher', 'carried', 't', 'stray']);
  });
});
