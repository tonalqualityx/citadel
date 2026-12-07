import { describe, it, expect } from 'vitest';
import { effectiveTier, tierReviewStamp, tierLabel, asTier } from '../tier';
import { updateWindowAllows, updateWindowReviewStamp, updateWindowLabel, DEFAULT_UPDATE_WINDOW } from '../update-window';

const reviewed = (tier: number) => ({ tier, tier_reviewed_at: '2026-12-07T00:00:00Z' });
const unreviewed = (tier = 2) => ({ tier, tier_reviewed_at: null });

describe('effectiveTier (spec 4.6)', () => {
  it('gives internal work no tier', () => {
    expect(effectiveTier({ site: reviewed(1), client: reviewed(1), internal: true })).toEqual({ tier: null, reviewed: false });
  });

  it('takes a reviewed site over its client (Botanical Dream tier 3 under Herba tier 1)', () => {
    expect(effectiveTier({ site: reviewed(3), client: reviewed(1) })).toEqual({ tier: 3, reviewed: true });
  });

  it('falls to the reviewed client when the site is unreviewed', () => {
    expect(effectiveTier({ site: unreviewed(), client: reviewed(1) })).toEqual({ tier: 1, reviewed: true });
  });

  it('falls to the parent agency for a sub-client with nothing reviewed of its own', () => {
    expect(effectiveTier({ site: unreviewed(), client: unreviewed(), parentAgency: reviewed(1) })).toEqual({ tier: 1, reviewed: true });
    expect(effectiveTier({ client: unreviewed(), parentAgency: reviewed(1) })).toEqual({ tier: 1, reviewed: true });
  });

  it('uses the stored site tier, unreviewed, when nothing is reviewed', () => {
    expect(effectiveTier({ site: unreviewed(3), client: unreviewed(2) })).toEqual({ tier: 3, reviewed: false });
  });

  it('uses the client tier when there is no site, and the default with neither', () => {
    expect(effectiveTier({ client: unreviewed(2) })).toEqual({ tier: 2, reviewed: false });
    expect(effectiveTier({})).toEqual({ tier: 2, reviewed: false });
  });

  it('reads an out of range or missing stored tier as the default', () => {
    expect(asTier(7)).toBe(2);
    expect(asTier(null)).toBe(2);
    expect(effectiveTier({ site: { tier: 0, tier_reviewed_at: new Date() } })).toEqual({ tier: 2, reviewed: true });
  });
});

describe('tierReviewStamp and tierLabel', () => {
  const now = new Date('2026-12-07T05:00:00Z');
  it('stamps the reviewer only when a tier is set', () => {
    expect(tierReviewStamp(undefined, 'u1', now)).toEqual({});
    expect(tierReviewStamp(1, 'u1', now)).toEqual({ tier_reviewed_at: now, tier_reviewed_by_id: 'u1' });
  });
  it('says "not yet reviewed" until someone sets the tier', () => {
    expect(tierLabel(2, false)).toBe('Tier 2, not yet reviewed');
    expect(tierLabel(1, true)).toBe('Tier 1');
  });
});

describe('updateWindowAllows (spec 4.6)', () => {
  const tz = 'America/Chicago';
  // Wednesday 2026-12-09. Chicago is UTC-6 in December.
  const at = (hourLocal: number, minute = 0, day = 9) => new Date(Date.UTC(2026, 11, day, hourLocal + 6, minute));
  const off = { update_window: 'off_hours' };
  const any = { update_window: 'any_time' };

  it('always allows an any-time site', () => {
    expect(updateWindowAllows(any, at(12), tz)).toBe(true);
  });

  it('keeps an off-hours site closed from 08:00 to 17:59 on a weekday', () => {
    expect(updateWindowAllows(off, at(8), tz)).toBe(false);
    expect(updateWindowAllows(off, at(12), tz)).toBe(false);
    expect(updateWindowAllows(off, at(17, 59), tz)).toBe(false);
  });

  it('opens an off-hours site before 08:00 and from 18:00', () => {
    expect(updateWindowAllows(off, at(7, 59), tz)).toBe(true);
    expect(updateWindowAllows(off, at(18), tz)).toBe(true);
    expect(updateWindowAllows(off, at(23), tz)).toBe(true);
  });

  it('opens an off-hours site all day on Saturday and Sunday', () => {
    expect(updateWindowAllows(off, at(12, 0, 12), tz)).toBe(true); // Saturday
    expect(updateWindowAllows(off, at(12, 0, 13), tz)).toBe(true); // Sunday
  });

  it('reads the hour in the given time zone, not UTC', () => {
    const noonUtc = new Date(Date.UTC(2026, 11, 9, 12, 0)); // 06:00 in Chicago, 12:00 in London
    expect(updateWindowAllows(off, noonUtc, tz)).toBe(true);
    expect(updateWindowAllows(off, noonUtc, 'Europe/London')).toBe(false);
  });

  it('treats a missing window as the off-hours default', () => {
    expect(DEFAULT_UPDATE_WINDOW).toBe('off_hours');
    expect(updateWindowAllows({ update_window: null }, at(12), tz)).toBe(false);
  });
});

describe('updateWindowReviewStamp and updateWindowLabel', () => {
  const now = new Date('2026-12-07T05:00:00Z');
  it('stamps the review only when a window is set', () => {
    expect(updateWindowReviewStamp(undefined, now)).toEqual({});
    expect(updateWindowReviewStamp('any_time', now)).toEqual({ update_window_reviewed_at: now });
  });
  it('names each window', () => {
    expect(updateWindowLabel('any_time')).toBe('Updates any time');
    expect(updateWindowLabel('off_hours')).toBe('Updates off-hours only');
  });
});
