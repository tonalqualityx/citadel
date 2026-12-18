/**
 * Not now (spec 7.1): Mike's one put-off button. The system picks the return; a third Not now on a key hands it to Dox (7.3).
 * A Not now on a New spot row (`scope: 'new'`) only takes it out of the New spot (5.4). Every key is its own transaction: the
 * state row, the event, and a handoff when one is made. `returnFor` is the pure rule; `notNow` writes it.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { addHours } from '@/lib/waits/business-days';
import { createHandoff, postHandoffNotice, type HandoffCreated } from './handoffs';
import { isIncidentKey, keyTarget } from './keys';
import { taskRealDate } from './dates';
import { HANDOFF_BUMP, HANDOFF_HOLD_BUSINESS_DAYS, INCIDENT_RETURN_HOURS, RETURN_BUSINESS_DAYS, RETURN_HOUR } from './rules';
import { atLocalHour, businessDayBeforeYmd, returnDay, ymdIn } from './time';
import type { HubNotNowResult, NotNowReason } from './types';

export interface ReturnRule {
  return_at: Date;
  handoff: boolean;
  held_by_date: boolean;
}

/**
 * When a key put off for the `bump`th time comes back (7.1): 05:00 the next business day, then three business days later,
 * then handed to Dox and held at most ten business days. An incident comes back two hours later. A real date pulls the return
 * to 05:00 on the business day before it, however soon that is.
 */
export function returnFor(bump: number, now: Date, timezone: string, opts: { incident?: boolean; realDate?: Date | null } = {}): ReturnRule {
  const handoff = bump >= HANDOFF_BUMP;
  let at = opts.incident
    ? addHours(now, INCIDENT_RETURN_HOURS)
    : handoff
      ? returnDay(now, HANDOFF_HOLD_BUSINESS_DAYS, timezone)
      : returnDay(now, RETURN_BUSINESS_DAYS[bump === 1 ? 1 : 2], timezone);
  let held = false;
  if (opts.realDate) {
    const cap = atLocalHour(businessDayBeforeYmd(ymdIn(opts.realDate, timezone)), RETURN_HOUR, timezone);
    if (cap.getTime() < at.getTime()) {
      at = cap;
      held = true;
    }
  }
  return { return_at: at, handoff, held_by_date: held };
}

/** The row as an event stores it (before and after). */
export type StateSnapshot = {
  bumps: number;
  not_now_at: string | null;
  return_at: string | null;
  not_now_reasons: string[];
  not_now_note: string | null;
  wrong_at: string | null;
  wrong_reason: string | null;
  wrong_note: string | null;
  new_cleared_at: string | null;
};

type StateRow = {
  bumps: number;
  not_now_at: Date | null;
  return_at: Date | null;
  not_now_reasons: string[];
  not_now_note: string | null;
  wrong_at: Date | null;
  wrong_reason: string | null;
  wrong_note: string | null;
  new_cleared_at: Date | null;
};

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function snapshot(row: StateRow | null): StateSnapshot | null {
  if (!row) return null;
  return {
    bumps: row.bumps,
    not_now_at: iso(row.not_now_at),
    return_at: iso(row.return_at),
    not_now_reasons: row.not_now_reasons,
    not_now_note: row.not_now_note,
    wrong_at: iso(row.wrong_at),
    wrong_reason: row.wrong_reason,
    wrong_note: row.wrong_note,
    new_cleared_at: iso(row.new_cleared_at),
  };
}

export function fromSnapshot(s: StateSnapshot) {
  const d = (v: string | null) => (v ? new Date(v) : null);
  return {
    bumps: s.bumps,
    not_now_at: d(s.not_now_at),
    return_at: d(s.return_at),
    not_now_reasons: s.not_now_reasons,
    not_now_note: s.not_now_note,
    wrong_at: d(s.wrong_at),
    wrong_reason: s.wrong_reason,
    wrong_note: s.wrong_note,
    new_cleared_at: d(s.new_cleared_at),
  };
}

export interface HubActor {
  ownerId: string;
  actor: 'mike' | 'bast' | 'dox';
  lane: string | null;
  /** Mike's exact words when the change came from the front session chat on his word (task 181b9b49). */
  words?: string | null;
}

export type Tx = Prisma.TransactionClient;

/** The real date a key carries (7.5), for the return cap: the date its task or its question's card shows (`taskRealDate`). */
async function realDateOf(db: Tx, key: string): Promise<Date | null> {
  const t = keyTarget(key);
  const shown = (d: { hard_due_at: Date | null; hard_due_source: string | null } | null | undefined) => {
    const real = d ? taskRealDate(d) : null;
    return real ? new Date(real.at) : null;
  };
  if (t.kind === 'task') return shown(await db.task.findUnique({ where: { id: t.id }, select: { hard_due_at: true, hard_due_source: true } }));
  if (t.kind === 'question') {
    const q = await db.taskQuestion.findUnique({ where: { id: t.id }, select: { task: { select: { hard_due_at: true, hard_due_source: true } } } });
    return shown(q?.task);
  }
  return null;
}

export interface NotNowBody {
  keys: string[];
  scope?: 'item' | 'new';
  reasons?: NotNowReason[];
  note?: string;
}

/**
 * `cardDates` carries the real date each container key shows (`containerRealDates` in load.ts), so a whole-card Not now is
 * capped by the same date the card displays. Item keys read their own.
 */
export async function notNow(db: PrismaClient, who: HubActor, body: NotNowBody, now: Date, timezone: string, cardDates: Record<string, Date | null> = {}): Promise<HubNotNowResult> {
  const results: HubNotNowResult['results'] = [];
  const eventIds: string[] = [];
  const notices: HandoffCreated[] = [];
  const reasons = [...new Set(body.reasons ?? [])];
  const note = body.note?.trim() || null;
  for (const key of [...new Set(body.keys)]) {
    const out = await db.$transaction(async (tx) => {
      const row = await tx.hubItemState.findUnique({ where: { user_id_key: { user_id: who.ownerId, key } } });
      const before = snapshot(row);
      if (body.scope === 'new') {
        const saved = await tx.hubItemState.upsert({
          where: { user_id_key: { user_id: who.ownerId, key } },
          create: { user_id: who.ownerId, key, new_cleared_at: now },
          update: { new_cleared_at: now },
        });
        const ev = await tx.hubEvent.create({
          data: { user_id: who.ownerId, key, action: 'new_cleared', before: (before ?? undefined) as never, after: snapshot(saved) as never, reasons, note, words: who.words ?? null, actor: who.actor, lane: who.lane },
        });
        return { ev: ev.id, result: { key, return_at: iso(saved.return_at), bumps: saved.bumps, handed_to_dox: false, new_cleared: true, held_by_date: false }, handoff: null };
      }
      const bump = (row?.bumps ?? 0) + 1;
      const rule = returnFor(bump, now, timezone, { incident: isIncidentKey(key), realDate: key in cardDates ? cardDates[key] : await realDateOf(tx, key) });
      const saved = await tx.hubItemState.upsert({
        where: { user_id_key: { user_id: who.ownerId, key } },
        create: { user_id: who.ownerId, key, bumps: bump, not_now_at: now, return_at: rule.return_at, not_now_reasons: reasons, not_now_note: note },
        update: { bumps: bump, not_now_at: now, return_at: rule.return_at, not_now_reasons: reasons, not_now_note: note },
      });
      let handoff: HandoffCreated | null = null;
      if (rule.handoff) {
        const open = await tx.hubHandoff.findFirst({ where: { user_id: who.ownerId, key, state: 'open' }, select: { id: true } });
        if (!open) {
          const earlier = await tx.hubEvent.findMany({ where: { user_id: who.ownerId, key, action: 'not_now' }, orderBy: { created_at: 'asc' }, select: { reasons: true } });
          handoff = await createHandoff(tx, who.ownerId, key, { kind: 'third_not_now', reason: null, reasons: [...earlier.flatMap((e) => e.reasons), ...reasons], note });
        }
      }
      const ev = await tx.hubEvent.create({
        data: {
          user_id: who.ownerId, key, action: 'not_now', before: (before ?? undefined) as never,
          after: { ...snapshot(saved), ...(handoff ? { handoff_id: handoff.id } : {}) } as never,
          reasons, note, words: who.words ?? null, actor: who.actor, lane: who.lane,
        },
      });
      return {
        ev: ev.id,
        result: { key, return_at: rule.return_at.toISOString(), bumps: bump, handed_to_dox: rule.handoff, new_cleared: false, held_by_date: rule.held_by_date },
        handoff,
      };
    });
    results.push(out.result);
    eventIds.push(out.ev);
    if (out.handoff) notices.push(out.handoff);
  }
  for (const h of notices) await postHandoffNotice(db, h, now);
  return { results, event_ids: eventIds };
}
