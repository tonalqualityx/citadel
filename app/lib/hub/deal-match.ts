/**
 * Which run units are deals (dashboard version C step 4, task baedf855; spec 9.2.2 and 4.2). Pure: the container builder and
 * the deal sync both use it.
 */
import type { RankedUnit } from '@/lib/priority/types';
import { DEAL_RUNGS, HUB_DEAL_MAILBOX_DOMAINS } from './rules';

/** The mailbox of a thread ref `thread:<account>:<thread id>`. */
export function threadAccount(ref: string): string | null {
  if (!ref.startsWith('thread:')) return null;
  const rest = ref.slice('thread:'.length);
  const i = rest.lastIndexOf(':');
  return i > 0 ? rest.slice(0, i) : null;
}

export function isDealMailbox(account: string | null): boolean {
  if (!account) return false;
  const domain = account.slice(account.lastIndexOf('@') + 1).toLowerCase();
  return HUB_DEAL_MAILBOX_DOMAINS.includes(domain);
}

/**
 * Publication mail: a unit whose sales item came into a mailbox not on `HUB_DEAL_MAILBOX_DOMAINS`. It has threads and none of
 * them is in one of our own mailboxes. A unit with no thread (a task) is judged by its rung alone.
 */
export function isPublicationUnit(members: string[]): boolean {
  const threads = members.filter((m) => m.startsWith('thread:'));
  return threads.length > 0 && !threads.some((t) => isDealMailbox(threadAccount(t)));
}

/** An open deal as the container builder needs it. */
export interface HubDealRef {
  id: string;
  name: string;
  client_id: string | null;
  source_unit_key: string | null;
  source_thread_key: string | null;
}

/**
 * The open deal a unit belongs to (9.2.2), in order: one carried by a member task's `accord_id`, else one whose
 * `source_thread_key` is a member thread, else one whose `source_unit_key` is the unit's key. Only a task's own accord link
 * holds for every unit; the thread and unit-key matches hold only for a sales unit that is not publication mail, so a pitch
 * or a publication letter from the same sender as an open deal never lands on that deal's card.
 */
export function resolveDealForUnit(
  unit: Pick<RankedUnit, 'rung' | 'line'>,
  taskAccord: (ref: string) => string | null,
  deals: readonly HubDealRef[],
): HubDealRef | null {
  const byId = new Map(deals.map((d) => [d.id, d]));
  for (const m of unit.line.members) {
    if (!m.startsWith('task:')) continue;
    const id = taskAccord(m);
    if (id && byId.has(id)) return byId.get(id)!;
  }
  if (!isDealUnit(unit)) return null;
  for (const m of unit.line.members) {
    if (!m.startsWith('thread:')) continue;
    const d = deals.find((x) => x.source_thread_key === m);
    if (d) return d;
  }
  return deals.find((x) => x.source_unit_key === unit.line.unit_key) ?? null;
}

/** A unit the run put on a sales rung that is not publication mail: it makes a deal (9.2.2). */
export function isDealUnit(unit: Pick<RankedUnit, 'rung' | 'line'>): boolean {
  return DEAL_RUNGS.includes(unit.rung) && !isPublicationUnit(unit.line.members);
}
