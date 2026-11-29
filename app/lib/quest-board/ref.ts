import { ITEM_KEY_MAX_LENGTH, parseItemKey, type ParsedItemKey } from '@/lib/home/item-key';

/**
 * What a board card points at (task 95cfe4ed; spec 2.5). A ref is one of:
 *   task:<uuid>      a task, read live
 *   question:<uuid>  a card or project question, read live
 *   note:<uuid>      a free line Mike asked for in chat, snapshot fields only
 *   any other key `parseItemKey` accepts (thread:, session:, site:, wait: ...), snapshot fields only
 * Keys are canonical: lowercase uuids, no whitespace, at most 300 characters. The board never adds prefixes to the home
 * screen's own grammar (ITEM_KEY_PREFIXES); `question:` and `note:` are the board's own.
 */

export const BOARD_REF_MAX_LENGTH = ITEM_KEY_MAX_LENGTH;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BAD_CHAR_RE = /[\s\u0000-\u001f\u007f]/;

export type BoardRef =
  | { kind: 'task'; id: string }
  | { kind: 'question'; id: string }
  | { kind: 'note'; id: string }
  | { kind: 'home'; item: Exclude<ParsedItemKey, { kind: 'task' }> };

export function parseBoardRef(key: unknown): BoardRef | null {
  if (typeof key !== 'string') return null;
  if (key.length === 0 || key.length > BOARD_REF_MAX_LENGTH || BAD_CHAR_RE.test(key)) return null;
  const colon = key.indexOf(':');
  if (colon <= 0) return null;
  const prefix = key.slice(0, colon);
  const rest = key.slice(colon + 1);
  if (prefix === 'question') return UUID_RE.test(rest) ? { kind: 'question', id: rest } : null;
  if (prefix === 'note') return UUID_RE.test(rest) ? { kind: 'note', id: rest } : null;
  const item = parseItemKey(key);
  if (!item) return null;
  if (item.kind === 'task') return { kind: 'task', id: item.id };
  return { kind: 'home', item };
}

export function buildBoardRef(ref: { kind: 'task' | 'question' | 'note'; id: string }): string {
  return `${ref.kind}:${ref.id.toLowerCase()}`;
}

/** The site id a home key names by itself (site:<uuid>), so a site card gets its site without the writer repeating it. */
export function siteIdOfRef(ref: BoardRef): string | null {
  return ref.kind === 'home' && ref.item.kind === 'site' ? ref.item.id : null;
}
