/**
 * Stable ids for priority items that have no row of their own (spec 5 and 8.7): a meeting's prep item, the Triage pile, the
 * inbox on the first day back. RFC 4122 version 5 (SHA-1, name based) under one fixed namespace, so the same name always
 * gives the same `note:<uuid>` ref.
 */
import { createHash } from 'crypto';

/** The priority rework's own namespace (a random v4 picked once, 2026-12-06). Never change it: refs would move. */
export const PRIORITY_NAMESPACE = '6f1e5d2a-3b7c-4e8f-9a1b-2c3d4e5f6a7b';

export function uuidV5(name: string, namespace: string = PRIORITY_NAMESPACE): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(Buffer.from(name, 'utf8')).digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** `note:<uuid v5 of name>`, the board ref of a priority item with no row. */
export function noteRef(name: string): string {
  return `note:${uuidV5(name)}`;
}
