/**
 * This shouldn't be here (spec 7.2) and Undo (5.4). Wrong hides the key at once. An email's open asks close so the email
 * classifier learns, with no handoff; a report leaves the New spot; anything else is a handoff to Dox. Undo puts the state
 * row back as it was before the event, voids a handoff the event made, and reopens the asks a Wrong closed.
 */
import type { PrismaClient } from '@prisma/client';
import { ApiError } from '@/lib/api/errors';
import { wrongEmailNote } from './copy';
import { CHAT_UNDO_ACTIONS, undoChatEvent } from './chat';
import { createHandoff, postHandoffNotice, voidHandoff, type HandoffCreated } from './handoffs';
import { isReportRef, keyTarget } from './keys';
import { fromSnapshot, snapshot, type HubActor, type StateSnapshot } from './not-now';
import type { HubWrongResult, WrongReason } from './types';

export interface WrongBody {
  keys: string[];
  reason: WrongReason;
  note?: string;
}

export async function wrong(db: PrismaClient, who: HubActor, body: WrongBody, now: Date): Promise<HubWrongResult> {
  const results: HubWrongResult['results'] = [];
  const eventIds: string[] = [];
  const notices: HandoffCreated[] = [];
  const note = body.note?.trim() || null;
  for (const key of [...new Set(body.keys)]) {
    const out = await db.$transaction(async (tx) => {
      const row = await tx.hubItemState.findUnique({ where: { user_id_key: { user_id: who.ownerId, key } } });
      const before = snapshot(row);
      const target = keyTarget(key);
      let closedAskIds: string[] = [];
      let handoff: HandoffCreated | null = null;
      const report = isReportRef(key);
      const saved = await tx.hubItemState.upsert({
        where: { user_id_key: { user_id: who.ownerId, key } },
        create: { user_id: who.ownerId, key, wrong_at: now, wrong_reason: body.reason, wrong_note: note, ...(report ? { new_cleared_at: now } : {}) },
        update: { wrong_at: now, wrong_reason: body.reason, wrong_note: note, ...(report ? { new_cleared_at: now } : {}) },
      });
      if (target.kind === 'thread') {
        const asks = await tx.emailAsk.findMany({ where: { account: target.account, thread_id: target.thread_id, state: 'open' }, select: { id: true } });
        closedAskIds = asks.map((a) => a.id);
        if (closedAskIds.length) {
          await tx.emailAsk.updateMany({
            where: { id: { in: closedAskIds } },
            data: { state: 'dismissed', closed_at: now, closed_reason: 'mike', closed_by: 'mike', training_note: wrongEmailNote(body.reason, note) },
          });
        }
      } else if (!report) {
        handoff = await createHandoff(tx, who.ownerId, key, { kind: 'wrong', reason: body.reason, reasons: [body.reason], note });
      }
      const ev = await tx.hubEvent.create({
        data: {
          user_id: who.ownerId, key, action: 'wrong', before: (before ?? undefined) as never,
          after: { ...snapshot(saved), ...(handoff ? { handoff_id: handoff.id } : {}), ...(closedAskIds.length ? { closed_ask_ids: closedAskIds } : {}) } as never,
          reasons: [body.reason], note, words: who.words ?? null, actor: who.actor, lane: who.lane,
        },
      });
      return { ev: ev.id, result: { key, handoff_id: handoff?.id ?? null, closed: closedAskIds.length > 0 }, handoff };
    });
    results.push(out.result);
    eventIds.push(out.ev);
    if (out.handoff) notices.push(out.handoff);
  }
  for (const h of notices) await postHandoffNotice(db, h, now);
  return { results, event_ids: eventIds };
}

const UNDOABLE = ['not_now', 'new_cleared', 'wrong', ...CHAT_UNDO_ACTIONS];

type EventAfter = StateSnapshot & { handoff_id?: string; closed_ask_ids?: string[] };

/**
 * Undo Mike's own taps (5.4), and the changes the front session made on his word (task 181b9b49): only events on his hub,
 * each once. A pin or group event goes back through `undoChatEvent`; the undo event carries his words when it came from chat.
 */
export async function undo(db: PrismaClient, who: HubActor, eventIds: string[], now: Date): Promise<{ restored: string[] }> {
  const restored: string[] = [];
  const voids: string[] = [];
  for (const id of [...new Set(eventIds)]) {
    const ev = await db.hubEvent.findUnique({ where: { id } });
    if (!ev || ev.user_id !== who.ownerId || !UNDOABLE.includes(ev.action)) throw new ApiError('Nothing to undo for that event', 404, 'not_found');
    const done = await db.hubEvent.findFirst({ where: { undo_of: id }, select: { id: true } });
    if (done) continue;
    if ((CHAT_UNDO_ACTIONS as readonly string[]).includes(ev.action)) {
      await db.$transaction(async (tx) => {
        await undoChatEvent(tx, who.ownerId, ev, now);
        await tx.hubEvent.create({ data: { user_id: who.ownerId, key: ev.key, action: 'undo', before: (ev.after ?? undefined) as never, after: (ev.before ?? undefined) as never, words: who.words ?? null, actor: who.actor, lane: who.lane, undo_of: id } });
      });
      restored.push(ev.key);
      continue;
    }
    const after = (ev.after ?? null) as EventAfter | null;
    const before = (ev.before ?? null) as StateSnapshot | null;
    await db.$transaction(async (tx) => {
      const row = await tx.hubItemState.findUnique({ where: { user_id_key: { user_id: who.ownerId, key: ev.key } } });
      if (before) {
        await tx.hubItemState.upsert({
          where: { user_id_key: { user_id: who.ownerId, key: ev.key } },
          create: { user_id: who.ownerId, key: ev.key, ...fromSnapshot(before) },
          update: fromSnapshot(before),
        });
      } else if (row) {
        await tx.hubItemState.update({ where: { id: row.id }, data: fromSnapshot({ bumps: 0, not_now_at: null, return_at: null, not_now_reasons: [], not_now_note: null, wrong_at: null, wrong_reason: null, wrong_note: null, new_cleared_at: null }) });
      }
      if (after?.closed_ask_ids?.length) {
        await tx.emailAsk.updateMany({ where: { id: { in: after.closed_ask_ids }, state: 'dismissed', closed_by: 'mike' }, data: { state: 'open', closed_at: null, closed_reason: null, closed_by: null } });
      }
      await tx.hubEvent.create({ data: { user_id: who.ownerId, key: ev.key, action: 'undo', before: snapshot(row) as never, after: (before ?? undefined) as never, words: who.words ?? null, actor: who.actor, lane: who.lane, undo_of: id } });
    });
    if (after?.handoff_id) voids.push(after.handoff_id);
    restored.push(ev.key);
  }
  for (const h of voids) await voidHandoff(db, h, now);
  return { restored };
}
