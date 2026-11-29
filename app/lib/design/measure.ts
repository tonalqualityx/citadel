/**
 * The body text width a designer may set on the art direction (`container.measure_px`).
 *
 * Mike, 2026-11-28, text width decision (Citadel task ff16cb47): the designer portal allows a body text width "only
 * between the floor and the ceiling, 45 to 75 characters a line at the body size", in place of 200 to 1,400px; "We can
 * just take all of the recommendations from the text width findings".
 *
 * The designer sets it in characters a line. It is stored in px at the reference body of 18px, so existing records and
 * the JSON Schema shared byte for byte with the daemon stay as they are, and the build writes it in em (px / 18), so it
 * grows with the body size. The 34em body token sets 75 characters, so one character is 34/75em (8.16px at 18px).
 * A stored px passes when it reads as 45 to 75 whole characters, 364 to 616px, so what the form shows and what
 * sign-off checks never disagree. The daemon's refine checks the same range.
 */
export const MEASURE_BODY_PX = 18;
export const MEASURE_MIN_CHARS = 45;
export const MEASURE_MAX_CHARS = 75;
const PX_PER_CHAR = (34 / 75) * MEASURE_BODY_PX;

export const charsToPx = (chars: number): number => Math.round(chars * PX_PER_CHAR);
export const pxToChars = (px: number): number => Math.round(px / PX_PER_CHAR);

/** The px values that read as 45 to 75 whole characters: 364 to 616 at 18px. */
export const MEASURE_MIN_PX = Math.ceil((MEASURE_MIN_CHARS - 0.5) * PX_PER_CHAR);
export const MEASURE_MAX_PX = Math.ceil((MEASURE_MAX_CHARS + 0.5) * PX_PER_CHAR) - 1;

export const MEASURE_RANGE_TEXT = `${MEASURE_MIN_CHARS} to ${MEASURE_MAX_CHARS} characters a line`;

/** True when no measure is set, or the set measure is inside the floor and the ceiling. */
export function measureOk(measurePx: number | undefined | null): boolean {
  if (measurePx === undefined || measurePx === null) return true;
  return measurePx >= MEASURE_MIN_PX && measurePx <= MEASURE_MAX_PX;
}
