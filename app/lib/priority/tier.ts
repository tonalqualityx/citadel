/**
 * Tiers (project 76f2a754; spec ~/Documents/projects/priority-rework/spec.md, 3.1 and 4.6). Task aa974f63.
 *
 * Every client and every site carries a tier, 1 highest to 3 lowest, default 2. `tier_reviewed_at` null means nobody has
 * set it yet: the default is in force and the monthly admin day still has to look at it. Pure: no clock, no database.
 */

export type Tier = 1 | 2 | 3;

export const DEFAULT_TIER: Tier = 2;
export const TIERS: readonly Tier[] = [1, 2, 3];

/** The tier columns a client or site row carries. */
export interface TierHolder {
  tier: number | null | undefined;
  tier_reviewed_at: Date | string | null | undefined;
}

export interface EffectiveTierInput {
  site?: TierHolder | null;
  client?: TierHolder | null;
  /** The client's `parent_agency` (Nerd Herd sub-clients take the agency's tier when theirs is unreviewed). */
  parentAgency?: TierHolder | null;
  /** Internal work: project type `internal`, or the client is Indelible itself. */
  internal?: boolean;
}

export interface EffectiveTier {
  tier: Tier | null; // null for internal and personal work
  reviewed: boolean;
}

/** A stored value as a tier; anything outside 1 to 3 (or missing) reads as the default. */
export function asTier(value: number | null | undefined): Tier {
  return value === 1 || value === 2 || value === 3 ? value : DEFAULT_TIER;
}

function isReviewed(h: TierHolder | null | undefined): h is TierHolder {
  return !!h && h.tier_reviewed_at != null;
}

/**
 * The tier that applies to a piece of work (spec 4.6). Internal work has none. Otherwise the first reviewed of the
 * site, the client and the client's parent agency. When none is reviewed: the site's stored tier if there is a site,
 * else the client's, else the default, with `reviewed: false`.
 */
export function effectiveTier({ site, client, parentAgency, internal }: EffectiveTierInput): EffectiveTier {
  if (internal) return { tier: null, reviewed: false };
  for (const h of [site, client, parentAgency]) {
    if (isReviewed(h)) return { tier: asTier(h.tier), reviewed: true };
  }
  if (site) return { tier: asTier(site.tier), reviewed: false };
  if (client) return { tier: asTier(client.tier), reviewed: false };
  return { tier: DEFAULT_TIER, reviewed: false };
}

/** The columns a PATCH writes beside a tier it sets (spec 3.1: setting a tier marks it reviewed by the caller). */
export function tierReviewStamp(
  tier: number | undefined,
  userId: string,
  now: Date = new Date(),
): { tier_reviewed_at: Date; tier_reviewed_by_id: string } | Record<string, never> {
  return tier === undefined ? {} : { tier_reviewed_at: now, tier_reviewed_by_id: userId };
}

/** How a client or site page names its tier: "Tier 2, not yet reviewed" until someone sets it, then "Tier 2". */
export function tierLabel(tier: number | null | undefined, reviewed: boolean): string {
  const t = asTier(tier);
  return reviewed ? `Tier ${t}` : `Tier ${t}, not yet reviewed`;
}
