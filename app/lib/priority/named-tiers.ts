/**
 * The tiers Mike named (interview question 19, 2026-12-06; spec 3.1, task aa974f63). Pure: the script
 * `scripts/priority/set-named-tiers.ts` loads the clients and sites and applies what this returns.
 *
 * Each target names a Citadel record by its exact name (case-insensitive). A name with no match, or more than one,
 * is refused and reported; nothing is guessed. Everything not listed keeps the default tier 2, unreviewed, for the
 * monthly admin day.
 */
import type { Tier } from './tier';

export interface NamedTierTarget {
  kind: 'client' | 'site';
  name: string; // the record's name in Citadel
  tier: Tier;
  said: string; // what Mike named, for the dry run
  /** For a client: also set every sub-client whose parent agency it is. */
  withSubClients?: boolean;
}

export const NAMED_TIERS: readonly NamedTierTarget[] = [
  // Tier 1
  { kind: 'client', name: 'Nerd Herd', tier: 1, said: 'Nerd Herd and its sub-clients', withSubClients: true },
  { kind: 'site', name: 'griswoldcontrols.com', tier: 1, said: 'Griswold (Nerd Herd)' },
  { kind: 'site', name: 'thermalnetics.com', tier: 1, said: 'Thermalnetics (Nerd Herd)' },
  // LONG (LONG Parts Pro) has no client or site record in Citadel (checked 2026-12-07): its cards sit on client Nerd Herd,
  // so they take tier 1 from it. Not Long Trail Multi-Sport (ltmsvt.com), a different client. Add LONG as a Nerd Herd
  // sub-client and it takes tier 1 through the parent agency (effectiveTier).
  { kind: 'client', name: 'Herba Re-Leaf', tier: 1, said: 'Herba Pumps' },
  { kind: 'site', name: 'herbapumps.com', tier: 1, said: 'herbapumps.com' },
  { kind: 'client', name: 'Bootleggers', tier: 1, said: 'Bootleggers' },
  { kind: 'client', name: 'VT Standard', tier: 1, said: 'VT Standard' },
  { kind: 'client', name: 'North Star Health', tier: 1, said: 'North Star' },
  // Tier 2
  { kind: 'site', name: 'Stronghold Stuff store', tier: 2, said: 'Stronghold' },
  { kind: 'client', name: 'Jack Gaughan', tier: 2, said: 'Jack Gaughan' },
  { kind: 'client', name: 'Valley Court Diversion Programs', tier: 2, said: 'VCDP' },
  { kind: 'client', name: 'Lifeline Vascular Access', tier: 2, said: 'Lifeline' },
  { kind: 'client', name: 'MN Title Solutions', tier: 2, said: 'MN Title' },
  // Tier 3
  { kind: 'client', name: 'Gallery At The Vault', tier: 3, said: 'the Vault' },
  { kind: 'site', name: 'bearridgebooks.com', tier: 3, said: 'Bearridge Books' },
  { kind: 'client', name: 'Red House Press', tier: 3, said: 'Red House Press' },
  { kind: 'site', name: 'Botanical Dream (domain TBD)', tier: 3, said: 'the Botanical Dream site' },
];

export interface NamedRecord {
  id: string;
  name: string;
  tier: number;
  tier_reviewed: boolean;
  parent_agency_id?: string | null;
}

export interface NamedTierChange {
  kind: 'client' | 'site';
  id: string;
  name: string;
  from: number;
  fromReviewed: boolean;
  to: Tier;
  said: string;
  /** Already at this tier and reviewed: nothing to write. */
  unchanged: boolean;
}

export interface NamedTierProblem {
  target: NamedTierTarget;
  reason: 'missing' | 'ambiguous';
  matches: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

export function resolveNamedTiers(
  clients: NamedRecord[],
  sites: NamedRecord[],
  targets: readonly NamedTierTarget[] = NAMED_TIERS,
): { changes: NamedTierChange[]; problems: NamedTierProblem[] } {
  const changes: NamedTierChange[] = [];
  const problems: NamedTierProblem[] = [];
  const seen = new Set<string>();
  const add = (kind: 'client' | 'site', r: NamedRecord, to: Tier, said: string) => {
    const key = `${kind}:${r.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    changes.push({ kind, id: r.id, name: r.name, from: r.tier, fromReviewed: r.tier_reviewed, to, said, unchanged: r.tier === to && r.tier_reviewed });
  };

  for (const t of targets) {
    const pool = t.kind === 'client' ? clients : sites;
    const matches = pool.filter((r) => norm(r.name) === norm(t.name));
    if (matches.length !== 1) {
      problems.push({ target: t, reason: matches.length ? 'ambiguous' : 'missing', matches: matches.map((m) => m.id) });
      continue;
    }
    add(t.kind, matches[0], t.tier, t.said);
    if (t.kind === 'client' && t.withSubClients) {
      for (const sub of clients.filter((c) => c.parent_agency_id === matches[0].id)) add('client', sub, t.tier, `${t.said} (sub-client)`);
    }
  }
  return { changes, problems };
}
