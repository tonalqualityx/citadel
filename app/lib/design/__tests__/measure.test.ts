// @vitest-environment node
// Text width decision (Mike, 2026-11-28, task ff16cb47): the body text width a designer sets is held to 45 to 75
// characters a line at the body size, checked at sign-off and in the form.
import { describe, it, expect } from 'vitest';
import { MEASURE_MAX_PX, MEASURE_MIN_PX, charsToPx, measureOk, pxToChars } from '../measure';
import { signGaps, type DirectionBody } from '../track-direction';
import { signReasons } from '@/components/domain/design/direction/direction-model';

const ready = (measure_px?: number): DirectionBody => ({
  nav: { desktop: { pattern: 'inline' }, mobile: { pattern: 'drawer_right' } },
  container: { max_content_px: 1200, ...(measure_px === undefined ? {} : { measure_px }) },
});

describe('body text width range', () => {
  it('runs 45 to 75 characters a line, stored as 364 to 616px at the 18px reference body', () => {
    expect(MEASURE_MIN_PX).toBe(364);
    expect(MEASURE_MAX_PX).toBe(616);
    expect(charsToPx(75)).toBe(612);
    expect(pxToChars(612)).toBe(75);
    expect(pxToChars(367)).toBe(45);
    for (let c = 45; c <= 75; c += 1) expect(pxToChars(charsToPx(c))).toBe(c);
    // what the form shows and what sign-off checks agree for every stored px
    for (let px = 200; px <= 1400; px += 1) expect(measureOk(px)).toBe(pxToChars(px) >= 45 && pxToChars(px) <= 75);
  });

  it('accepts no measure and the two edges, refuses one past either edge and the old 1,400px', () => {
    expect(measureOk(undefined)).toBe(true);
    expect(measureOk(364)).toBe(true);
    expect(measureOk(616)).toBe(true);
    expect(measureOk(363)).toBe(false);
    expect(measureOk(617)).toBe(false);
    expect(measureOk(650)).toBe(false);
    expect(measureOk(1400)).toBe(false);
  });

  it('holds sign-off on a measure out of range and says so to the designer', () => {
    expect(signGaps(ready(600))).toEqual([]);
    expect(signGaps(ready())).toEqual([]);
    expect(signGaps(ready(1400))).toEqual(['container.measure_px']);
    expect(signReasons(ready(600), 0)).toEqual([]);
    expect(signReasons(ready(1400), 0)).toEqual(['Set the longest line of reading text to 45 to 75 characters a line.']);
  });
});

describe('the width hint in the form', () => {
  it('shows the band and the em width the build writes', async () => {
    const { measureHint } = await import('@/components/domain/design/direction/ContainerFields');
    expect(measureHint(612)).toBe('45 to 75. The build sets it in em (34em), so it grows with the body size.');
    expect(measureHint(undefined)).toContain('in em, so it grows with the body size');
  });
});
