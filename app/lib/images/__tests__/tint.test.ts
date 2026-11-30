import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { fnv1a32, tintFor, LOGO_TINT_COUNT } from '../tint';

describe('tintFor', () => {
  it('is stable and in range', () => {
    const id = 'e137b696-6a4a-41a7-b0d3-86dd88c7f871';
    expect(tintFor(id)).toBe(tintFor(id));
    for (let i = 0; i < 200; i += 1) {
      const n = Number(tintFor(`id-${i}`).replace('--logo-tint-', ''));
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(LOGO_TINT_COUNT);
    }
  });

  it('uses FNV-1a 32-bit', () => {
    // Known FNV-1a 32-bit values.
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
    expect(tintFor('a')).toBe(`--logo-tint-${(0xe40c292c % 8) + 1}`);
  });

  it('spreads ids over all eight tints', () => {
    const seen = new Set(Array.from({ length: 400 }, (_, i) => tintFor(`client-${i}`)));
    expect(seen.size).toBe(8);
  });
});

// Spec 4.5: each tint keeps at least 4.5:1 contrast with --text-primary in its own theme.
function luminance(hex: string): number {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

describe('the tint variables in globals.css', () => {
  const css = readFileSync(join(__dirname, '../../../app/globals.css'), 'utf8');
  const block = (selector: string) => {
    const i = css.indexOf(`${selector} {\n  --logo-tint-1`);
    expect(i, selector).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf('}', i));
  };
  const tints = (text: string) => [...text.matchAll(/--logo-tint-(\d): (#[0-9A-Fa-f]{6});/g)].map((m) => m[2]);

  it.each([
    ['.theme-light', '#2D2D2D'],
    ['.theme-dark', '#D4D2CF'],
    ['.theme-dark', '#E8E8E8'],
  ])('%s tints read with text %s', (selector, text) => {
    const list = tints(block(selector));
    expect(list).toHaveLength(8);
    expect(new Set(list).size).toBe(8);
    for (const t of list) expect(contrast(t, text), `${t} on ${text}`).toBeGreaterThanOrEqual(4.5);
  });
});
