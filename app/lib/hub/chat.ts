/**
 * Changes to Mike's hub that the front session makes on his word in chat, and that his own screen can make too (task 181b9b49):
 * put a card on Today at a place he names, take it off again, and make, change or close a group of items under one card. Every
 * change is one event with what was there before, so Undo (wrong.ts) puts it back, and with his exact words when it came from chat.
 */
import type { PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { groupKey } from './containers';
import { fromSnapshot, snapshot, type HubActor, type StateSnapshot, type Tx } from './not-now';
import { ymdIn } from './time';

/** The day row a pin carries: his local day at midnight UTC, as the board's days are stored. */
export function pinDay(now: Date, timezone: string): Date {
  return new Date(`${ymdIn(now, timezone)}T00:00:00.000Z`);
}

/** No place means the end of Today: the screen puts a place past the last card at the end. */
const END_PLACE = 99;

export interface PinResult {
  key: string;
  place: number;
  event_id: string;
}

/** What a group looked like before a change, for Undo. */
interface GroupSnap {
  id: string;
  title: string;
  refs: string[];
  closed_at: string | null;
}

async function eventFor(tx: Tx, who: HubActor, key: string, action: string, before: unknown, after: unknown): Promise<string> {
  const ev = await tx.hubEvent.create({
    data: { user_id: who.ownerId, key, action, before: (before ?? undefined) as never, after: (after ?? undefined) as never, words: who.words ?? null, actor: who.actor, lane: who.lane },
  });
  return ev.id;
}

/**
 * Put a card on Today for today. A key already pinned today moves to the new place. A Not now or a Wrong on that key is lifted,
 * since his newest word is to see it; Undo brings both back.
 */
export async function pin(db: PrismaClient, who: HubActor, body: { key: string; place?: number }, now: Date, timezone: string): Promise<PinResult> {
  const day = pinDay(now, timezone);
  const place = body.place ?? END_PLACE;
  return db.$transaction(async (tx) => {
    const open = await tx.hubPin.findFirst({ where: { user_id: who.ownerId, day, key: body.key, removed_at: null } });
    const row = await tx.hubItemState.findUnique({ where: { user_id_key: { user_id: who.ownerId, key: body.key } } });
    const hidden = !!row && (!!row.wrong_at || (!!row.return_at && row.return_at.getTime() > now.getTime()));
    let state: StateSnapshot | null = snapshot(row);
    if (hidden && row) {
      const saved = await tx.hubItemState.update({ where: { id: row.id }, data: { return_at: null, wrong_at: null, wrong_reason: null, wrong_note: null } });
      state = snapshot(saved);
    }
    const saved = open
      ? await tx.hubPin.update({ where: { id: open.id }, data: { place, placed_at: now, words: who.words ?? open.words, actor: who.actor, lane: who.lane } })
      : await tx.hubPin.create({ data: { user_id: who.ownerId, day, key: body.key, place, placed_at: now, words: who.words ?? null, actor: who.actor, lane: who.lane } });
    const eventId = await eventFor(
      tx, who, body.key, 'pin',
      { pin_id: open?.id ?? null, place: open?.place ?? null, placed_at: open?.placed_at.toISOString() ?? null, ...(hidden ? { state: snapshot(row) } : {}) },
      { pin_id: saved.id, place, ...(hidden ? { state } : {}) },
    );
    return { key: body.key, place, event_id: eventId };
  });
}

/**
 * Take a card Mike put on Today off it. `pinKeys` are the pins of today that show as that card (the route reads them); the key
 * itself counts too. Nothing pinned is 404.
 */
export async function unpin(db: PrismaClient, who: HubActor, key: string, pinKeys: string[], now: Date, timezone: string): Promise<{ removed: string[]; event_ids: string[] }> {
  const day = pinDay(now, timezone);
  const keys = [...new Set([key, ...pinKeys])];
  const pins = await db.hubPin.findMany({ where: { user_id: who.ownerId, day, key: { in: keys }, removed_at: null } });
  if (!pins.length) throw new ApiError('That card was not put on Today. Use Not now to put off a card the morning run chose.', 404, 'not_pinned');
  const eventIds: string[] = [];
  for (const p of pins) {
    eventIds.push(
      await db.$transaction(async (tx) => {
        await tx.hubPin.update({ where: { id: p.id }, data: { removed_at: now } });
        return eventFor(tx, who, p.key, 'unpin', { pin_id: p.id, place: p.place }, { pin_id: p.id, removed_at: now.toISOString() });
      }),
    );
  }
  return { removed: pins.map((p) => p.key), event_ids: eventIds };
}

function groupSnap(g: { id: string; title: string; refs: string[]; closed_at: Date | null }): GroupSnap {
  return { id: g.id, title: g.title, refs: [...g.refs], closed_at: g.closed_at ? g.closed_at.toISOString() : null };
}

/** Take refs out of every other open group, so an item sits in one group only. Returns those groups as they were. */
async function takeFromOthers(tx: Tx, ownerId: string, keepId: string | null, refs: string[]): Promise<GroupSnap[]> {
  if (!refs.length) return [];
  const others = await tx.hubGroup.findMany({ where: { user_id: ownerId, closed_at: null, refs: { hasSome: refs }, ...(keepId ? { NOT: { id: keepId } } : {}) } });
  for (const o of others) await tx.hubGroup.update({ where: { id: o.id }, data: { refs: o.refs.filter((r) => !refs.includes(r)) } });
  return others.map(groupSnap);
}

export interface GroupResult {
  id: string;
  key: string;
  title: string;
  refs: string[];
  closed: boolean;
  event_id: string;
}

/** Make a group: several items under one card with the name Mike gave it. An item in another group moves here. */
export async function makeGroup(db: PrismaClient, who: HubActor, body: { title: string; refs: string[] }): Promise<GroupResult> {
  const refs = [...new Set(body.refs)];
  return db.$transaction(async (tx) => {
    const moved = await takeFromOthers(tx, who.ownerId, null, refs);
    const g = await tx.hubGroup.create({ data: { user_id: who.ownerId, title: body.title, refs, words: who.words ?? null, actor: who.actor, lane: who.lane } });
    const eventId = await eventFor(tx, who, groupKey(g.id), 'group_made', { groups: moved }, { groups: [groupSnap(g)] });
    return { id: g.id, key: groupKey(g.id), title: g.title, refs: g.refs, closed: false, event_id: eventId };
  });
}

/** Rename a group, add items to it, take items out, or close it (its items go back to their own cards). */
export async function changeGroup(
  db: PrismaClient,
  who: HubActor,
  id: string,
  body: { title?: string; add?: string[]; remove?: string[]; close?: true },
  now: Date,
): Promise<GroupResult> {
  return db.$transaction(async (tx) => {
    const g = await tx.hubGroup.findFirst({ where: { id, user_id: who.ownerId } });
    if (!g) throw new ApiError('No such group', 404, 'not_found');
    if (g.closed_at) throw new ApiError('That group is closed', 409, 'closed');
    const add = [...new Set(body.add ?? [])];
    const remove = new Set(body.remove ?? []);
    const moved = await takeFromOthers(tx, who.ownerId, g.id, add);
    const refs = [...g.refs.filter((r) => !remove.has(r)), ...add.filter((r) => !g.refs.includes(r) && !remove.has(r))];
    if (!body.close && refs.length === 0) throw new ApiError('A group needs at least one item; close it instead', 400, 'empty_group');
    const saved = await tx.hubGroup.update({
      where: { id: g.id },
      data: { title: body.title ?? g.title, refs, ...(body.close ? { closed_at: now } : {}) },
    });
    const eventId = await eventFor(tx, who, groupKey(g.id), body.close ? 'group_closed' : 'group_changed', { groups: [groupSnap(g), ...moved] }, { groups: [groupSnap(saved)] });
    return { id: saved.id, key: groupKey(saved.id), title: saved.title, refs: saved.refs, closed: !!saved.closed_at, event_id: eventId };
  });
}

export const CHAT_UNDO_ACTIONS = ['pin', 'unpin', 'group_made', 'group_changed', 'group_closed'] as const;

/** Put back what one pin or group event did (called by `undo` in wrong.ts, inside its transaction). */
export async function undoChatEvent(tx: Tx, ownerId: string, ev: { action: string; key: string; before: unknown; after: unknown }, now: Date): Promise<void> {
  const before = (ev.before ?? {}) as { pin_id?: string | null; place?: number | null; placed_at?: string | null; state?: StateSnapshot | null; groups?: GroupSnap[] };
  const after = (ev.after ?? {}) as { pin_id?: string; state?: StateSnapshot | null; groups?: GroupSnap[] };
  if (ev.action === 'pin') {
    if (before.pin_id) {
      await tx.hubPin.update({ where: { id: before.pin_id }, data: { place: before.place ?? END_PLACE, ...(before.placed_at ? { placed_at: new Date(before.placed_at) } : {}) } });
    } else if (after.pin_id) {
      await tx.hubPin.update({ where: { id: after.pin_id }, data: { removed_at: now } });
    }
    if (before.state) {
      await tx.hubItemState.update({ where: { user_id_key: { user_id: ownerId, key: ev.key } }, data: fromSnapshot(before.state) });
    }
    return;
  }
  if (ev.action === 'unpin') {
    if (before.pin_id) await tx.hubPin.update({ where: { id: before.pin_id }, data: { removed_at: null } });
    return;
  }
  // A group event: every group it touched goes back as it was; one it made is closed.
  const was = new Map((before.groups ?? []).map((g) => [g.id, g]));
  for (const g of was.values()) {
    await tx.hubGroup.update({ where: { id: g.id }, data: { title: g.title, refs: g.refs, closed_at: g.closed_at ? new Date(g.closed_at) : null } });
  }
  for (const g of after.groups ?? []) {
    if (!was.has(g.id)) await tx.hubGroup.update({ where: { id: g.id }, data: { closed_at: now } });
  }
}
