/**
 * The hub's key grammar (spec 2 and 4.2): an item ref or a container key. A key from a request body is trusted only once it
 * parses here; anything else is 400.
 */
import { parseBoardRef } from '@/lib/quest-board/ref';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_RE = new RegExp(`^${UUID}$`);
const BAD_CHAR_RE = /[\s\u0000-\u001f\u007f]/;
export const HUB_KEY_MAX_LENGTH = 300;
const REPORT_RE = /^report:[A-Za-z0-9_.-]{1,200}$/;
const PERSON_RE = new RegExp(`^(contact:${UUID}|client:${UUID}|staff:${UUID}|agent:[A-Za-z0-9_.@-]{1,120}|email:[^\\s:]{3,250})$`);

export function isReportRef(key: string): boolean {
  return REPORT_RE.test(key);
}

/** An item ref: the board's grammar (task:, question:, note:, thread:, site: ...) or a report page. */
export function isItemRef(key: string): boolean {
  if (isReportRef(key)) return true;
  return parseBoardRef(key) !== null;
}

/** A run unit key: project:<uuid>, person:<person key>, item:<ref>. */
export function isUnitKey(key: string): boolean {
  if (key.startsWith('project:')) return UUID_RE.test(key.slice(8));
  if (key.startsWith('person:')) return PERSON_RE.test(key.slice(7));
  if (key.startsWith('item:')) return isItemRef(key.slice(5));
  return false;
}

/** A container key (4.2). */
export function isContainerKey(key: string): boolean {
  if (key === 'c:admin' || key === 'c:emails' || key === 'c:money') return true;
  // Step 3: an incident record's card (4.2).
  if (key.startsWith('c:incident:') && !key.startsWith('c:incident:site:')) return UUID_RE.test(key.slice('c:incident:'.length));
  // A group made by hand from chat (task 181b9b49).
  if (key.startsWith('c:group:')) return UUID_RE.test(key.slice('c:group:'.length));
  // Step 4: a deal record's card (4.2).
  if (key.startsWith('c:deal:') && !key.startsWith('c:deal:unit:')) return UUID_RE.test(key.slice('c:deal:'.length));
  const m = /^c:(incident:site|deal:unit|project|client|person|item):(.+)$/.exec(key);
  if (!m) return false;
  const [, kind, rest] = m;
  if (kind === 'incident:site' || kind === 'project' || kind === 'client') return UUID_RE.test(rest);
  if (kind === 'deal:unit') return isUnitKey(rest);
  if (kind === 'person') return PERSON_RE.test(rest);
  return isItemRef(rest);
}

export function isHubKey(key: unknown): key is string {
  if (typeof key !== 'string' || key.length === 0 || key.length > HUB_KEY_MAX_LENGTH || BAD_CHAR_RE.test(key)) return false;
  return key.startsWith('c:') ? isContainerKey(key) : isItemRef(key);
}

export function isIncidentKey(key: string): boolean {
  return key.startsWith('c:incident:') || key.startsWith('site:');
}

/** What a key points at, as far as the key alone says (7.3). The handoff code reads the rest from the database. */
export type KeyTarget =
  | { kind: 'task'; id: string }
  | { kind: 'question'; id: string }
  | { kind: 'project'; id: string }
  | { kind: 'thread'; account: string; thread_id: string; key: string }
  | { kind: 'report'; ref: string }
  | { kind: 'accord'; id: string }
  | { kind: 'none' };

export function keyTarget(key: string): KeyTarget {
  if (key.startsWith('c:project:')) return { kind: 'project', id: key.slice('c:project:'.length) };
  if (key.startsWith('c:deal:unit:')) {
    const unit = key.slice('c:deal:unit:'.length);
    if (unit.startsWith('project:')) return { kind: 'project', id: unit.slice(8) };
    if (unit.startsWith('item:')) return keyTarget(unit.slice(5));
    return { kind: 'none' };
  }
  if (key.startsWith('c:deal:')) return { kind: 'accord', id: key.slice('c:deal:'.length) };
  if (key.startsWith('c:item:')) return keyTarget(key.slice('c:item:'.length));
  if (key.startsWith('c:')) return { kind: 'none' };
  if (isReportRef(key)) return { kind: 'report', ref: key };
  const ref = parseBoardRef(key);
  if (!ref) return { kind: 'none' };
  if (ref.kind === 'task') return { kind: 'task', id: ref.id };
  if (ref.kind === 'question') return { kind: 'question', id: ref.id };
  if (ref.kind === 'home' && ref.item.kind === 'thread') return { kind: 'thread', account: ref.item.account, thread_id: ref.item.thread_id, key };
  return { kind: 'none' };
}
