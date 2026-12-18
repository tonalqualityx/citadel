/**
 * The hub changed from the front session chat, against a scratch Postgres (task 181b9b49): a card put on Today at a place
 * stays there past the run's five, lifts a Not now, and goes with Undo; taking it off and Undo; a group made by hand holds its
 * items, moves an item from another group, and every group change goes back with Undo; Mike's words ride on every event.
 * Skips unless DATABASE_URL names the scratch database. It removes everything it seeds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import type { RankedUnit } from '@/lib/priority/types';
import { changeGroup, makeGroup, pin, unpin } from '../chat';
import { loadContainer, loadHub, loadPins, pinKeysShowingAs } from '../load';
import { notNow, type HubActor } from '../not-now';
import { undo } from '../wrong';

const NY = 'America/New_York';
const NOW = new Date('2031-04-09T15:00:00Z'); // Wed 11:00 New York
const RUN_DATE = '2031-04-09';
const WORDS = "Ok, let's make sure this is on my board for today.";
const FRONT: HubActor = { ownerId: MIKE_USER_ID, actor: 'bast', lane: 'front-session', words: WORDS };
const tag = `hubchat-${randomUUID().slice(0, 8)}`;

let clientId = '';
let projectId = '';
const tasks: string[] = [];
let loose = '';
let runId = '';

function unit(position: number, key: string, members: string[]): RankedUnit {
  const kind = key.startsWith('project:') ? 'project' : 'item';
  return {
    rung: 'client_waiting', tier: null, shifted_index: 0, sort_key: [], position, why: [],
    line: {
      unit_key: key, kind, title: `Unit ${position}`, client_id: null, project_id: kind === 'project' ? key.slice(8) : null, site_id: null,
      money: { amount: null, basis: 'none', at_finish: false }, still: { since: null, days: 0, basis: 'movement' },
      waits_on: { who: 'mike', name: null, since: null },
      move: { ref: members[0], text: `Next on unit ${position}`, ask_kind: 'do', minutes: 20, minutes_basis: 'estimate', real_action: true },
      members, checked_at: NOW.toISOString(),
    },
  };
}

async function cleanHub() {
  await prisma.hubPin.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubGroup.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubItemState.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubEvent.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubHandoff.deleteMany({ where: { user_id: MIKE_USER_ID } });
  await prisma.hubSettings.deleteMany({ where: { user_id: MIKE_USER_ID } });
}

const todayKeys = async () => {
  const s = await loadHub(prisma, MIKE_USER_ID, NOW);
  return s.containers.filter((c) => c.group === 'today').sort((a, b) => a.today_place! - b.today_place!).map((c) => c.key);
};

describe.skipIf(!SCRATCH)('the hub changed from chat (real database)', () => {
  beforeAll(async () => {
    await cleanHub();
    clientId = (await prisma.client.create({ data: { name: `Hub ${tag} Co`, type: 'direct', status: 'active' } })).id;
    projectId = (await prisma.project.create({ data: { name: `Hub ${tag} launch`, client_id: clientId, status: 'in_progress' } })).id;
    for (let i = 0; i < 7; i++) {
      tasks.push((await prisma.task.create({ data: { title: `Step ${i + 1}`, client_id: clientId, assignee_id: MIKE_USER_ID, status: 'not_started' } })).id);
    }
    loose = (await prisma.task.create({ data: { title: 'Get the Stripe test key', assignee_id: MIKE_USER_ID, status: 'not_started', project_id: projectId } })).id;
    const units = tasks.map((t, i) => unit(i, `item:task:${t}`, [`task:${t}`]));
    runId = (
      await prisma.priorityRun.create({
        data: {
          owner_user_id: MIKE_USER_ID, date: new Date(`${RUN_DATE}T00:00:00.000Z`), kind: 'morning', ruleset: 'test', built_at: new Date('2031-04-09T09:00:00Z'),
          units: units as never, groups: [{ key: 'now', label: 'Now', unit_keys: [] }, { key: 'today', label: 'Today', unit_keys: units.map((u) => u.line.unit_key) }] as never,
          day: {} as never, counts: { waiting_on_others: 0, moving_without_you: 0, held_for_admin_day: 0 } as never,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (!SCRATCH) return;
    await cleanHub();
    await prisma.priorityRun.deleteMany({ where: { id: runId } });
    await prisma.task.deleteMany({ where: { id: { in: [...tasks, loose] } } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
  });

  it('a card put on Today shows at the place named beyond the five, with his words; off and Undo put it back', async () => {
    expect(await todayKeys()).toEqual(tasks.slice(0, 5).map((t) => `c:item:task:${t}`));
    const p = await pin(prisma, FRONT, { key: `task:${loose}`, place: 2 }, NOW, NY);
    expect(await todayKeys()).toEqual([`c:item:task:${tasks[0]}`, `c:item:task:${loose}`, ...tasks.slice(1, 5).map((t) => `c:item:task:${t}`)]);
    const ev = await prisma.hubEvent.findUnique({ where: { id: p.event_id } });
    expect(ev).toMatchObject({ action: 'pin', words: WORDS, actor: 'bast', lane: 'front-session' });
    expect((await loadPins(prisma, MIKE_USER_ID, NOW)).pins).toEqual([expect.objectContaining({ key: `task:${loose}`, card_key: `c:item:task:${loose}`, shown: true, today_place: 2, words: WORDS })]);
    expect(await pinKeysShowingAs(prisma, MIKE_USER_ID, `c:item:task:${loose}`, NOW)).toEqual([`task:${loose}`]);

    const off = await unpin(prisma, FRONT, `c:item:task:${loose}`, [`task:${loose}`], NOW, NY);
    expect(off.removed).toEqual([`task:${loose}`]);
    expect(await todayKeys()).not.toContain(`c:item:task:${loose}`);
    await undo(prisma, FRONT, off.event_ids, NOW);
    expect(await todayKeys()).toContain(`c:item:task:${loose}`);
    await undo(prisma, FRONT, [p.event_id], NOW);
    expect(await todayKeys()).not.toContain(`c:item:task:${loose}`);
    const undone = await prisma.hubEvent.findFirst({ where: { undo_of: p.event_id } });
    expect(undone?.words).toBe(WORDS);
  });

  it('a card the run put past the five moves up; a pin lifts a Not now and Undo brings the Not now back', async () => {
    const key = `c:item:task:${tasks[6]}`;
    const put = await notNow(prisma, FRONT, { keys: [key] }, NOW, NY);
    expect((await prisma.hubEvent.findUnique({ where: { id: put.event_ids[0] } }))?.words).toBe(WORDS);
    const p = await pin(prisma, FRONT, { key, place: 1 }, NOW, NY);
    expect((await todayKeys())[0]).toBe(key);
    await undo(prisma, FRONT, [p.event_id], NOW);
    const state = await prisma.hubItemState.findUnique({ where: { user_id_key: { user_id: MIKE_USER_ID, key } } });
    expect(state?.return_at?.getTime()).toBeGreaterThan(NOW.getTime());
    expect(await todayKeys()).not.toContain(key);
    await undo(prisma, FRONT, put.event_ids, NOW);
  });

  it('moving an older pin to the place a newer one holds puts it on top; Undo puts the order back', async () => {
    const [a, b] = [`c:item:task:${tasks[5]}`, `c:item:task:${tasks[6]}`];
    const t = (m: number) => new Date(NOW.getTime() - m * 60_000);
    const pa = await pin(prisma, FRONT, { key: a, place: 1 }, t(30), NY);
    const pb = await pin(prisma, FRONT, { key: b, place: 1 }, t(20), NY);
    expect((await todayKeys()).slice(0, 2)).toEqual([b, a]);
    const moved = await pin(prisma, FRONT, { key: a, place: 1 }, t(10), NY);
    expect((await todayKeys()).slice(0, 2)).toEqual([a, b]);
    await undo(prisma, FRONT, [moved.event_id], NOW);
    expect((await todayKeys()).slice(0, 2)).toEqual([b, a]);
    await undo(prisma, FRONT, [pb.event_id, pa.event_id], NOW);
  });

  it('a pinned project shows his work on it; taking the card off finds the pin', async () => {
    await pin(prisma, FRONT, { key: `c:project:${projectId}`, place: 1 }, NOW, NY);
    const s = await loadHub(prisma, MIKE_USER_ID, NOW);
    const card = s.containers.find((c) => c.key === `c:project:${projectId}`)!;
    expect(card.group).toBe('today');
    expect(card.item_refs).toEqual([`task:${loose}`]);
    await unpin(prisma, FRONT, `c:project:${projectId}`, [], NOW, NY);
    expect(await todayKeys()).not.toContain(`c:project:${projectId}`);
    await expect(unpin(prisma, FRONT, `c:project:${projectId}`, [], NOW, NY)).rejects.toMatchObject({ code: 'not_pinned' });
  });

  it('a group holds its items under one card; an item moves between groups; every change goes back with Undo', async () => {
    const a = await makeGroup(prisma, FRONT, { title: 'Launch bundle', refs: [`task:${tasks[0]}`, `task:${tasks[1]}`] });
    let s = await loadHub(prisma, MIKE_USER_ID, NOW);
    const g = s.containers.find((c) => c.key === a.key)!;
    expect(g).toMatchObject({ kind: 'group', title: 'Launch bundle', item_refs: [`task:${tasks[0]}`, `task:${tasks[1]}`], group: 'today' });
    expect(g.client?.id).toBe(clientId);
    expect(s.containers.some((c) => c.key === `c:item:task:${tasks[0]}`)).toBe(false);
    const inside = await loadContainer(prisma, MIKE_USER_ID, a.key, NOW);
    expect(inside.items.map((i) => i.title)).toEqual(['Step 1', 'Step 2']);

    const b = await makeGroup(prisma, FRONT, { title: 'Second', refs: [`task:${tasks[1]}`, `task:${loose}`] });
    expect((await prisma.hubGroup.findUnique({ where: { id: a.id } }))?.refs).toEqual([`task:${tasks[0]}`]);
    const renamed = await changeGroup(prisma, FRONT, a.id, { title: 'Renamed', add: [`task:${tasks[2]}`], remove: [`task:${tasks[0]}`] }, NOW);
    expect(renamed.refs).toEqual([`task:${tasks[2]}`]);
    await expect(changeGroup(prisma, FRONT, a.id, { remove: [`task:${tasks[2]}`] }, NOW)).rejects.toMatchObject({ code: 'empty_group' });
    await undo(prisma, FRONT, [renamed.event_id], NOW);
    expect(await prisma.hubGroup.findUnique({ where: { id: a.id } })).toMatchObject({ title: 'Launch bundle', refs: [`task:${tasks[0]}`] });
    await undo(prisma, FRONT, [b.event_id], NOW);
    expect((await prisma.hubGroup.findUnique({ where: { id: b.id } }))?.closed_at).not.toBeNull();
    expect((await prisma.hubGroup.findUnique({ where: { id: a.id } }))?.refs).toEqual([`task:${tasks[0]}`, `task:${tasks[1]}`]);

    const closed = await changeGroup(prisma, FRONT, a.id, { close: true }, NOW);
    s = await loadHub(prisma, MIKE_USER_ID, NOW);
    expect(s.containers.some((c) => c.key === a.key)).toBe(false);
    expect(s.containers.some((c) => c.key === `c:item:task:${tasks[0]}`)).toBe(true);
    await undo(prisma, FRONT, [closed.event_id], NOW);
    expect((await prisma.hubGroup.findUnique({ where: { id: a.id } }))?.closed_at).toBeNull();
    const events = await prisma.hubEvent.findMany({ where: { user_id: MIKE_USER_ID, key: a.key } });
    expect(events.every((e) => e.words === WORDS)).toBe(true);
  });
});
