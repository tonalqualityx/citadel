import { describe, it, expect } from 'vitest';
import { resolveNamedTiers, NAMED_TIERS, type NamedRecord } from '../named-tiers';

const rec = (id: string, name: string, over: Partial<NamedRecord> = {}): NamedRecord => ({ id, name, tier: 2, tier_reviewed: false, ...over });

describe('resolveNamedTiers (spec 3.1)', () => {
  it('sets a client and every sub-client of an agency', () => {
    const clients = [rec('nh', 'Nerd Herd'), rec('g', 'Griswold Controls', { parent_agency_id: 'nh' }), rec('x', 'Other')];
    const { changes, problems } = resolveNamedTiers(clients, [], [{ kind: 'client', name: 'nerd herd', tier: 1, said: 'Nerd Herd', withSubClients: true }]);
    expect(problems).toEqual([]);
    expect(changes.map((c) => [c.id, c.to])).toEqual([['nh', 1], ['g', 1]]);
  });

  it('refuses a missing or ambiguous name and guesses nothing', () => {
    const sites = [rec('p1', 'pokerpatio.com'), rec('p2', 'pokerpatio.com')];
    const { changes, problems } = resolveNamedTiers([], sites, [
      { kind: 'site', name: 'pokerpatio.com', tier: 3, said: 'x' },
      { kind: 'site', name: 'LONG', tier: 1, said: 'LONG' },
    ]);
    expect(changes).toEqual([]);
    expect(problems.map((p) => [p.target.name, p.reason])).toEqual([['pokerpatio.com', 'ambiguous'], ['LONG', 'missing']]);
  });

  it('marks a record already at the tier and reviewed as unchanged', () => {
    const { changes } = resolveNamedTiers([rec('b', 'Bootleggers', { tier: 1, tier_reviewed: true })], [], [{ kind: 'client', name: 'Bootleggers', tier: 1, said: 'b' }]);
    expect(changes[0].unchanged).toBe(true);
  });

  it('carries Mike\'s split for Herba: the client and herbapumps.com tier 1, Botanical Dream tier 3', () => {
    const t = (name: string) => NAMED_TIERS.find((x) => x.name === name)?.tier;
    expect(t('Herba Re-Leaf')).toBe(1);
    expect(t('herbapumps.com')).toBe(1);
    expect(t('Botanical Dream (domain TBD)')).toBe(3);
    expect(t('North Star Health')).toBe(1);
  });
});

describe('NAMED_TIERS', () => {
  it('names no LONG record (none exists; its cards take tier 1 from client Nerd Herd)', () => {
    expect(NAMED_TIERS.some((t) => /^long\b/i.test(t.name))).toBe(false);
    expect(NAMED_TIERS.find((t) => t.name === 'Nerd Herd')).toMatchObject({ tier: 1, withSubClients: true });
  });
});
