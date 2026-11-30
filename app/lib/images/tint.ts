/**
 * The ground colour of an icon (project 976f672f; spec 4.5, ~/Documents/projects/citadel-client-logos/architecture.md).
 * Pure: the same id gives the same `--logo-tint-<n>` on every screen and machine, so a client's icon and every card of that
 * client share one colour. The eight variables live in app/globals.css for every theme.
 */

export const LOGO_TINT_COUNT = 8;

/** FNV-1a 32-bit hash of the string's UTF-16 code units. */
export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function tintFor(id: string): string {
  return `--logo-tint-${(fnv1a32(id) % LOGO_TINT_COUNT) + 1}`;
}
