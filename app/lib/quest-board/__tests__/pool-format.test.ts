import { describe, it, expect } from 'vitest';
import seed from '../pool/seed.json';
import {
  COLOR_KEYS,
  FONT_KEYS,
  MARK_KEYS,
  contentHashInput,
  finisherArtSchema,
  newFlourishSchema,
  plainTextProblem,
  type NewFlourish,
} from '../pool/format';
import { contentHash } from '../pool/hash';

const entries = (seed as { entries: NewFlourish[] }).entries;

describe('pool format', () => {
  it('exports the closed mark, color and font lists from the spec', () => {
    expect([...MARK_KEYS]).toEqual(['x', 'claws', 'slash', 'cross_slash', 'burst', 'shuriken', 'sai_cross', 'boom', 'beam', 'fist']);
    expect([...COLOR_KEYS]).toEqual(['red', 'gold', 'ink', 'blue', 'green', 'purple', 'orange']);
    expect([...FONT_KEYS]).toEqual(['impact', 'comic', 'brush']);
  });

  it('art needs a mark or a stamp, and keeps stamp text short and the angle within 35 degrees', () => {
    expect(finisherArtSchema.safeParse({ mark: 'x', stamp: null }).success).toBe(true);
    expect(finisherArtSchema.safeParse({ mark: null, stamp: { text: 'K.O.', angle_deg: -18, color: 'red', font: 'impact' } }).success).toBe(true);
    expect(finisherArtSchema.safeParse({ mark: null, stamp: null }).success).toBe(false);
    expect(finisherArtSchema.safeParse({ mark: 'laser', stamp: null }).success).toBe(false);
    expect(finisherArtSchema.safeParse({ mark: null, stamp: { text: 'A'.repeat(25), angle_deg: 0, color: 'red', font: 'impact' } }).success).toBe(false);
    expect(finisherArtSchema.safeParse({ mark: null, stamp: { text: 'K.O.', angle_deg: 36, color: 'red', font: 'impact' } }).success).toBe(false);
    expect(finisherArtSchema.safeParse({ mark: null, stamp: { text: 'K.O.', angle_deg: 0, color: 'pink', font: 'impact' } }).success).toBe(false);
    expect(finisherArtSchema.safeParse({ mark: 'x', stamp: null, svg: '<svg/>' }).success).toBe(false);
  });

  it('a finisher is scope card with art; a celebration has a line and no art', () => {
    const fin = { kind: 'finisher', scope: 'card', text: 'SNIKT!', character: 'Wolverine', art: { mark: 'claws', stamp: null }, source: 'weekly' };
    expect(newFlourishSchema.safeParse(fin).success).toBe(true);
    expect(newFlourishSchema.safeParse({ ...fin, scope: 'board_cleared' }).success).toBe(false);
    expect(newFlourishSchema.safeParse({ ...fin, art: null }).success).toBe(false);
    const cel = { kind: 'celebration', scope: 'card', text: 'Hell yes. Next.', source: 'bast' };
    expect(newFlourishSchema.safeParse(cel).success).toBe(true);
    expect(newFlourishSchema.safeParse({ ...cel, text: '  ' }).success).toBe(false);
    expect(newFlourishSchema.safeParse({ ...cel, art: { mark: 'x', stamp: null } }).success).toBe(false);
    expect(newFlourishSchema.safeParse({ ...cel, text: 'A'.repeat(201) }).success).toBe(false);
    expect(newFlourishSchema.safeParse({ ...cel, weight: 6 }).success).toBe(false);
    expect(newFlourishSchema.safeParse({ ...cel, source: 'someone' }).success).toBe(false);
  });

  it('pool text is plain: no angle brackets, web address or control character', () => {
    expect(plainTextProblem('Hell yes. Next.')).toBeNull();
    expect(plainTextProblem('K.O.')).toBeNull();
    expect(plainTextProblem('<b>hi</b>')).not.toBeNull();
    expect(plainTextProblem('see https://example.test')).not.toBeNull();
    expect(plainTextProblem('visit www.example')).not.toBeNull();
    expect(plainTextProblem('go to evil.com now')).not.toBeNull();
    expect(plainTextProblem('line\nbreak')).not.toBeNull();
    expect(newFlourishSchema.safeParse({ kind: 'celebration', scope: 'card', text: 'click https://x.test', source: 'weekly' }).success).toBe(false);
  });

  it('content_hash normalizes case, spaces, character and mark (spec 6.5)', () => {
    const a = { kind: 'finisher', scope: 'card', text: '  SNIKT!   now ', character: ' Wolverine ', art: { mark: 'claws' as const, stamp: null } };
    const b = { kind: 'finisher', scope: 'card', text: 'snikt! now', character: 'wolverine', art: { mark: 'claws' as const, stamp: null } };
    expect(contentHashInput(a)).toBe('finisher|card|snikt! now|wolverine|claws');
    expect(contentHash(a)).toBe(contentHash(b));
    expect(contentHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash({ ...b, art: { mark: 'slash', stamp: null } })).not.toBe(contentHash(b));
    expect(contentHash({ kind: 'celebration', scope: 'card', text: 'Hell yes.' })).not.toBe(contentHash({ kind: 'celebration', scope: 'board_cleared', text: 'Hell yes.' }));
  });
});

describe('the seed', () => {
  const finishers = entries.filter((e) => e.kind === 'finisher');
  const cardLines = entries.filter((e) => e.kind === 'celebration' && e.scope === 'card');
  const clearedLines = entries.filter((e) => e.kind === 'celebration' && e.scope === 'board_cleared');

  it('fits in one add call and every entry passes the add route schema as source seed', () => {
    expect(entries.length).toBeLessThanOrEqual(100);
    for (const e of entries) {
      const parsed = newFlourishSchema.safeParse(e);
      expect(parsed.success, JSON.stringify(e)).toBe(true);
      expect(e.source).toBe('seed');
    }
  });

  it('has no repeats by content_hash', () => {
    const hashes = entries.map((e) => contentHash(e));
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('holds the big red X and an angled K.O.', () => {
    expect(finishers.some((f) => f.art?.mark === 'x' && f.art.stamp === null && (f.art.mark_color ?? 'red') === 'red')).toBe(true);
    const ko = finishers.find((f) => f.art?.stamp?.text === 'K.O.');
    expect(ko).toBeDefined();
    expect(Math.abs(ko!.art!.stamp!.angle_deg)).toBeGreaterThanOrEqual(10);
  });

  it('holds Ryu, the four Turtles, Wolverine\'s claw marks and other X-Men, plus at least six more characters', () => {
    const chars = new Set(finishers.map((f) => f.character).filter(Boolean));
    expect(finishers.some((f) => f.character === 'Wolverine' && f.art?.mark === 'claws')).toBe(true);
    expect(finishers.some((f) => f.character === 'Ryu')).toBe(true);
    for (const t of ['Leonardo', 'Raphael', 'Donatello', 'Michelangelo']) expect(chars.has(t), t).toBe(true);
    expect(finishers.some((f) => f.character === 'Raphael' && f.art?.mark === 'sai_cross')).toBe(true);
    expect(finishers.some((f) => f.character === 'Cyclops' && f.art?.mark === 'beam')).toBe(true);
    expect(finishers.some((f) => f.character === 'Colossus' && f.art?.mark === 'fist')).toBe(true);
    expect(chars.has('Storm')).toBe(true);
    const named = new Set(['Ryu', 'Leonardo', 'Raphael', 'Donatello', 'Michelangelo', 'Wolverine', 'Cyclops', 'Storm', 'Colossus']);
    const more = [...chars].filter((c) => !named.has(c as string));
    expect(more.length).toBeGreaterThanOrEqual(6);
  });

  it('every mark key is used at least once', () => {
    const used = new Set(finishers.map((f) => f.art?.mark).filter(Boolean));
    for (const m of MARK_KEYS) expect(used.has(m), m).toBe(true);
  });

  it('has at least 30 card celebrations and 5 bigger board cleared ones, with no dashes', () => {
    expect(cardLines.length).toBeGreaterThanOrEqual(30);
    expect(clearedLines.length).toBeGreaterThanOrEqual(5);
    for (const c of [...cardLines, ...clearedLines]) expect(c.text).not.toMatch(/[‒-―]| - /);
    const avg = (xs: NewFlourish[]) => xs.reduce((s, x) => s + x.text.length, 0) / xs.length;
    expect(avg(clearedLines)).toBeGreaterThan(avg(cardLines));
  });
});
