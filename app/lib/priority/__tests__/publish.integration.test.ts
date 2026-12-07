/**
 * The morning run writes today's Quest Board (spec ~/Documents/projects/priority-rework/spec.md 8.6; task 67eb8b4b), against
 * a scratch Postgres: build a run, publish it, read the board, and its sections hold the run's groups in the run's order,
 * with the closing line from the run's counts. A carried card the run does not hold is dropped by the rule; a card Mike
 * added or tapped stays as he set it; a forced rebuild the same day writes the new run; an at-once addition is marked new.
 * Skips unless DATABASE_URL names the scratch database. It removes Mike's scratch boards and everything it seeds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { readBoard } from '@/lib/quest-board/board';
import { actOnItem, addItem, setBoard, type Writer } from '@/lib/quest-board/service';
import type { QuestBoardResponse } from '@/lib/quest-board/types';
import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { cardLabel, publishMorningRun } from '../publish';
import { toRunDto, type PriorityRunDto } from '../run';
import type { PriorityGroup, RankedUnit } from '../types';

const MIKE: Writer = { ownerId: MIKE_USER_ID, actor: 'mike', lane: null, setBy: 'mike' };
const FRONT: Writer = { ownerId: MIKE_USER_ID, actor: 'bast', lane: 'front-session', setBy: 'front-session' };
const DAY0 = new Date('2027-02-09T15:00:00Z');
const DAY1 = new Date('2027-02-10T10:00:00Z'); // 5:00 New York
const LATER = new Date('2027-02-10T16:00:00Z');
const tag = `pub-${randomUUID().slice(0, 8)}`;

let clientId = '';
const tasks: Record<string, string> = {};
const runs: string[] = [];
const mikeNote = `note:${randomUUID()}`;

function unit(key: string, ref: string, title: string, minutes: number, position: number): RankedUnit {
  return {
    line: {
      unit_key: key,
      kind: 'item',
      title,
      client_id: clientId,
      project_id: null,
      site_id: null,
      money: { amount: null, basis: 'none', at_finish: false },
      still: { since: null, days: 3, basis: 'created' },
      waits_on: { who: 'mike', name: null, since: null },
      move: { ref, text: `Do the ${title.toLowerCase()} step`, ask_kind: 'do', minutes, minutes_basis: 'estimate', real_action: true },
      members: [ref],
      checked_at: DAY1.toISOString(),
    },
    rung: 'client_waiting',
    tier: 2,
    shifted_index: 0,
    sort_key: [position],
    position,
    why: [],
  } as RankedUnit;
}

async function storeRun(groups: PriorityGroup[], units: RankedUnit[], builtAt: Date, date = '2027-02-10'): Promise<PriorityRunDto> {
  const row = await prisma.priorityRun.create({
    data: {
      owner_user_id: MIKE_USER_ID,
      date: new Date(`${date}T00:00:00.000Z`),
      kind: 'morning',
      ruleset: 'test',
      built_at: builtAt,
      units: units as never,
      groups: groups as never,
      day: { date, timezone: 'America/New_York', free_minutes: 240, leave_at: null, meetings: [], deep_unit_key: null } as never,
      counts: { moving_without_you: 4, waiting_on_others: 6, held_for_admin_day: 1 } as never,
    },
  });
  runs.push(row.id);
  return toRunDto(row);
}

const mine = () => new Set(Object.values(tasks).map((id) => `task:${id}`).concat(mikeNote));
const sectionsOf = (b: QuestBoardResponse) => {
  const ours = mine();
  const byId = new Map(b.items.map((c) => [c.id, c]));
  return (b.sections ?? []).map((s) => [s.key, s.item_ids.map((id) => byId.get(id)!).filter((c) => ours.has(c.ref_key)).map((c) => c.ref_key)] as const).filter(([, r]) => r.length > 0);
};

describe.skipIf(!SCRATCH)('the morning run publishes to the Quest Board (real database)', () => {
  beforeAll(async () => {
    await prisma.questBoardDay.deleteMany({ where: { owner_user_id: MIKE_USER_ID } });
    const client = await prisma.client.create({ data: { name: `${tag} client` } });
    clientId = client.id;
    for (const k of ['now', 'today1', 'today2', 'quick', 'old', 'hi', 'carried', 't3']) {
      const t = await prisma.task.create({ data: { title: `${tag} ${k}`, client_id: clientId, status: 'not_started', assignee_id: MIKE_USER_ID } });
      tasks[k] = t.id;
    }
  });

  afterAll(async () => {
    await prisma.questBoardDay.deleteMany({ where: { owner_user_id: MIKE_USER_ID } });
    if (runs.length) await prisma.priorityRun.deleteMany({ where: { id: { in: runs } } });
    await prisma.task.deleteMany({ where: { client_id: clientId } });
    if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
  });

  it('writes the run\'s groups as the board\'s sections, in order, and drops a carried card the run does not hold', async () => {
    await setBoard(prisma, FRONT, { items: [{ ref: `task:${tasks.old}` }] }, DAY0);
    await addItem(prisma, MIKE, { ref: mikeNote, label: 'Call the bank' }, DAY1);

    const units = [
      unit('item:now', `task:${tasks.now}`, 'Now', 15, 0),
      unit('item:today1', `task:${tasks.today1}`, 'First', 60, 1),
      unit('item:today2', `task:${tasks.today2}`, 'Second', 30, 2),
      unit('item:quick', `task:${tasks.quick}`, 'Quick', 5, 3),
    ];
    const groups: PriorityGroup[] = [
      { key: 'now', label: 'Needs you now', unit_keys: ['item:now'] },
      { key: 'today', label: 'Today', unit_keys: ['item:today1', 'item:today2'] },
      { key: 'quick', label: 'Quick ones', unit_keys: ['item:quick'] },
    ];
    const run = await storeRun(groups, units, DAY1);
    const res = await publishMorningRun(prisma, run);
    expect(res.board).toBe('written');

    const b = (await readBoard(prisma, MIKE_USER_ID, DAY1)) as QuestBoardResponse;
    expect(sectionsOf(b)).toEqual([
      ['now', [`task:${tasks.now}`]],
      ['today', [`task:${tasks.today1}`, `task:${tasks.today2}`]],
      ['quick', [`task:${tasks.quick}`]],
      ['other', [mikeNote]],
    ]);
    // The run's groups, read back off the board, are the run's own groups in the run's order.
    const fromBoard = sectionsOf(b).filter(([k]) => k !== 'other').map(([k, refs]) => [k, refs.map((r) => units.find((u) => u.line.move!.ref === r)!.line.unit_key)]);
    expect(fromBoard).toEqual(groups.map((g) => [g.key, g.unit_keys]));
    expect(b.closing).toBe('Everything else is moving without you (4) or waiting on someone else (6). 1 more is held for the admin day.');
    const first = b.items.find((c) => c.ref_key === `task:${tasks.today1}`)!;
    expect(first).toMatchObject({ group: 'today', unit_key: 'item:today1', title: 'Do the first step', minutes: 60, reason: 'Open 3 days' });
    expect(b.items.find((c) => c.ref_key === `task:${tasks.old}`)).toBeUndefined();
    const old = await prisma.questBoardItem.findFirst({ where: { day: { owner_user_id: MIKE_USER_ID, date: new Date('2027-02-10T00:00:00.000Z') }, ref_key: `task:${tasks.old}` } });
    expect(old).toMatchObject({ state: 'dropped', state_by: 'rule' });
    const day = await prisma.questBoardDay.findFirst({ where: { owner_user_id: MIKE_USER_ID, date: new Date('2027-02-10T00:00:00.000Z') } });
    expect(day?.set_by).toBe('priority');
  });

  it('a forced rebuild keeps Mike\'s taps and writes the new run; an at-once addition is marked new', async () => {
    let b = (await readBoard(prisma, MIKE_USER_ID, LATER)) as QuestBoardResponse;
    const second = b.items.find((c) => c.ref_key === `task:${tasks.today2}`)!;
    await actOnItem(prisma, MIKE, second.id, { action: 'not_today' }, LATER);

    const units = [unit('item:today2', `task:${tasks.today2}`, 'Second', 30, 0), unit('item:quick', `task:${tasks.quick}`, 'Quick', 5, 1)];
    const run = await storeRun(
      [{ key: 'today', label: 'Today', unit_keys: ['item:today2'] }, { key: 'quick', label: 'Quick ones', unit_keys: ['item:quick'] }],
      units,
      LATER,
    );
    await publishMorningRun(prisma, run);
    b = (await readBoard(prisma, MIKE_USER_ID, LATER)) as QuestBoardResponse;
    expect(b.items.find((c) => c.ref_key === `task:${tasks.today2}`)?.state).toBe('not_today');
    expect(b.items.find((c) => c.ref_key === `task:${tasks.now}`)).toBeUndefined();
    expect(b.items.find((c) => c.ref_key === mikeNote)?.state).toBe('open');

    b = await addItem(prisma, FRONT, { ref: `task:${tasks.now}`, group_key: 'new', unit_key: 'item:now', position: 0 }, LATER);
    expect(b.items.find((c) => c.ref_key === `task:${tasks.now}`)).toMatchObject({ group: 'new', unit_key: 'item:now', state: 'open' });
    expect(sectionsOf(b).map(([k]) => k)).toEqual(['new', 'today', 'quick', 'other']);
  });

  it('reads two crises in the run order, a carried crisis second, the same order as the rendered message', async () => {
    const before = new Date('2027-03-01T15:00:00Z');
    const at = new Date('2027-03-02T10:00:00Z'); // 5:00 New York
    // Yesterday the carried crisis was flagged an emergency; the flag comes over with the carry and is older than any today.
    await addItem(prisma, FRONT, { ref: `task:${tasks.carried}`, emergency: true }, before);
    const units = [
      unit('item:hi', `task:${tasks.hi}`, 'Higher', 15, 0),
      unit('item:carried', `task:${tasks.carried}`, 'Carried', 15, 1),
      unit('item:t3', `task:${tasks.t3}`, 'Third', 30, 2),
    ];
    const run = await storeRun(
      [{ key: 'now', label: 'Needs you now', unit_keys: ['item:hi', 'item:carried'] }, { key: 'today', label: 'Today', unit_keys: ['item:t3'] }],
      units,
      at,
      '2027-03-02',
    );
    await publishMorningRun(prisma, run);
    const b = (await readBoard(prisma, MIKE_USER_ID, at)) as QuestBoardResponse;
    const ours = [`task:${tasks.hi}`, `task:${tasks.carried}`, `task:${tasks.t3}`];
    // The board's own order (the order the screen numbers and shows the cards) and its sections.
    expect(b.items.map((c) => c.ref_key).filter((r) => ours.includes(r))).toEqual(ours);
    expect(sectionsOf(b)).toEqual([['now', ours.slice(0, 2)], ['today', ours.slice(2)]]);

    const renderer = join(homedir(), '.claude/tools/front-session/priority_message.py');
    if (!existsSync(renderer)) return;
    const file = join(mkdtempSync(join(tmpdir(), 'priority-publish-')), 'run.json');
    writeFileSync(file, JSON.stringify(run));
    const message = execFileSync('python3', [renderer, 'render', file], { encoding: 'utf8' });
    const at_ = (u: RankedUnit) => message.indexOf(`- ${cardLabel(u)}`);
    const inMessage = [...units].filter((u) => at_(u) >= 0).sort((x, y) => at_(x) - at_(y)).map((u) => u.line.move!.ref);
    expect(inMessage).toEqual(b.items.map((c) => c.ref_key).filter((r) => ours.includes(r)));
  });
});
