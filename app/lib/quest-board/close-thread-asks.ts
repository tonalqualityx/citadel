import type { Prisma } from '@prisma/client';
import { isSecurityTagged } from '@/lib/work/ask-closure';
import { parseBoardRef } from './ref';

/**
 * Task 4c1f4d87: Mike marks an email card done on the board, and the email asks behind it close with it.
 *
 * A board card for an email thread (ref home:thread, "Answer Ashlei") is built from the thread's open email asks. A finishing tap used to
 * finish the card only, so the asks stayed open and the next board build raised the same card again. Mike's finish is his word that
 * the thread needs nothing more from him, so the open asks on it close as his (closed_reason mike, closed_by mike), the same close
 * the front-session lane writes. A security-tagged task's asks stay open, as everywhere else asks close.
 *
 * Returns the ids it closed. Idempotent: only asks still open are touched.
 */
export type ThreadAskDb = Pick<Prisma.TransactionClient, 'emailAsk'>;

export async function closeThreadAsksForFinish(db: ThreadAskDb, refKey: string, now: Date): Promise<string[]> {
  const ref = parseBoardRef(refKey);
  if (!ref || ref.kind !== 'home' || ref.item.kind !== 'thread') return [];
  const { account, thread_id: threadId } = ref.item;
  const open = await db.emailAsk.findMany({
    where: { account, state: 'open', OR: [{ thread_id: threadId }, { thread_id: null, message_id: threadId }] },
    select: { id: true, task: { select: { tags: true } } },
  });
  const ids = open.filter((a) => !(a.task && isSecurityTagged(a.task.tags))).map((a) => a.id);
  if (ids.length === 0) return [];
  await db.emailAsk.updateMany({
    where: { id: { in: ids }, state: 'open' },
    data: { state: 'handled', closed_at: now, closed_reason: 'mike', closed_by: 'mike', draft_started_at: null, draft_url: null },
  });
  return ids;
}
