import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { FinisherOverlay, stampSize } from '../FinisherOverlay';
import { Celebration, CELEBRATION_BIG_MS, CELEBRATION_MS } from '../Celebration';
import { MARK_DRAWINGS } from '../marks';
import { MARK_KEYS, type FinisherArt } from '@/lib/quest-board/pool/format';
import seed from '@/lib/quest-board/pool/seed.json';

const entry = (art: FinisherArt | null, text = '') => ({ text, character: null, art });

describe('FinisherOverlay', () => {
  it('draws every mark key as inline SVG that scales to any box', () => {
    for (const mark of MARK_KEYS) {
      expect(MARK_DRAWINGS[mark], mark).toBeTypeOf('function');
      const { container, unmount } = render(<div style={{ position: 'relative', width: 120, height: 60 }}><FinisherOverlay entry={entry({ mark, stamp: null })} /></div>);
      const svg = container.querySelector('svg');
      expect(svg, mark).not.toBeNull();
      expect(svg!.getAttribute('viewBox')).toBe('0 0 100 100');
      expect(svg!.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
      expect(svg!.getAttribute('data-mark')).toBe(mark);
      expect(container.querySelector('img, image, foreignObject')).toBeNull();
      unmount();
    }
  });

  it('fills its positioned parent, ignores the pointer, is hidden from screen readers and is its own size container', () => {
    render(<FinisherOverlay entry={entry({ mark: 'x', stamp: null })} />);
    const el = screen.getByTestId('finisher-overlay');
    expect(el.className).toContain('absolute');
    expect(el.className).toContain('inset-0');
    expect(el.className).toContain('pointer-events-none');
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.style.containerType).toBe('size');
  });

  it('sets the stamp at its angle, sized in container units, as plain text', () => {
    render(<FinisherOverlay entry={entry({ mark: null, stamp: { text: '<b>K.O.</b>', angle_deg: -18, color: 'red', font: 'impact' } })} />);
    const stamp = screen.getByTestId('finisher-stamp');
    expect(stamp.textContent).toBe('<b>K.O.</b>');
    expect(stamp.querySelector('b')).toBeNull();
    expect(stamp.style.transform).toBe('rotate(-18deg)');
    // jsdom drops container query units from style; the browser keeps them. The attribute carries the same value.
    expect(stamp.getAttribute('data-size')).toBe(stampSize('<b>K.O.</b>', -18, 'impact'));
    expect(stamp.getAttribute('data-size')).toContain('cqw');
  });

  it('clamps a wild angle and shrinks long stamps', () => {
    render(<FinisherOverlay entry={entry({ mark: null, stamp: { text: 'K.O.', angle_deg: 90, color: 'red', font: 'impact' } })} />);
    expect(screen.getByTestId('finisher-stamp').style.transform).toBe('rotate(35deg)');
    const num = (v: string, unit: string) => Number(new RegExp(`([\\d.]+)${unit}`).exec(v)![1]);
    expect(num(stampSize('YOU ARE ALREADY DEAD'), 'cqw')).toBeLessThan(num(stampSize('K.O.'), 'cqw'));
    // turning a stamp costs height: the same word at 30 degrees gets a smaller height limit than flat
    expect(num(stampSize('SHORYUKEN!', 30), 'cqh')).toBeLessThan(num(stampSize('SHORYUKEN!', 0), 'cqh'));
    expect(stampSize('K.O.', -90)).toBe(stampSize('K.O.', -35));
  });

  it('every seeded stamp fits inside the card after it is turned, by the same estimate, on wide, square and tall cards', () => {
    const finishers = (seed as { entries: { kind: string; art: FinisherArt | null }[] }).entries.filter((e) => e.kind === 'finisher' && e.art?.stamp);
    for (const [W, H] of [[240, 80], [390, 120], [160, 160], [120, 220]]) {
      for (const f of finishers) {
        const st = f.art!.stamp!;
        const m = /min\(([\d.]+)cqw, ([\d.]+)cqh\)/.exec(stampSize(st.text, st.angle_deg, st.font))!;
        const size = Math.min((Number(m[1]) * W) / 100, (Number(m[2]) * H) / 100);
        const t = (Math.abs(st.angle_deg) * Math.PI) / 180;
        const w = st.text.length * { impact: 0.62, comic: 0.78, brush: 0.7 }[st.font] * 1.04 * size;
        expect(w * Math.cos(t) + size * Math.sin(t), `${st.text} on ${W}x${H}`).toBeLessThanOrEqual(W);
        expect(w * Math.sin(t) + size * Math.cos(t), `${st.text} on ${W}x${H}`).toBeLessThanOrEqual(H);
      }
    }
  });

  it('renders nothing for a celebration or an empty entry', () => {
    const { container } = render(<><FinisherOverlay entry={entry(null, 'Hell yes.')} /><FinisherOverlay entry={null} /></>);
    expect(container.innerHTML).toBe('');
  });

  it('renders every seeded finisher', () => {
    const finishers = (seed as { entries: { kind: string; text: string; art: FinisherArt | null }[] }).entries.filter((e) => e.kind === 'finisher');
    for (const f of finishers) {
      const { unmount } = render(<FinisherOverlay entry={{ text: f.text, character: null, art: f.art }} />);
      expect(screen.getByTestId('finisher-overlay')).toBeTruthy();
      unmount();
    }
  });
});

describe('Celebration', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the line as a polite status and calls onDone after about 2.5 seconds', () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(<Celebration entry={{ id: 'c1', text: 'Hell yes. Next.' }} onDone={onDone} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Hell yes. Next.');
    expect(status.getAttribute('data-big')).toBe('false');
    act(() => { vi.advanceTimersByTime(CELEBRATION_MS - 1); });
    expect(onDone).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('the big one stays about 5 seconds', () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(<Celebration entry={{ id: 'b1', text: 'BOARD CLEARED.' }} big onDone={onDone} />);
    expect(screen.getByRole('status').getAttribute('data-big')).toBe('true');
    act(() => { vi.advanceTimersByTime(CELEBRATION_MS); });
    expect(onDone).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(CELEBRATION_BIG_MS - CELEBRATION_MS); });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('respects reduced motion through motion-safe classes only, and is square with no edge stripe', () => {
    render(<Celebration entry={{ id: 'c1', text: 'Done.' }} />);
    const cls = screen.getByRole('status').className;
    expect(cls).toMatch(/motion-safe:transition/);
    expect(cls).not.toMatch(/(^| )transition/);
    expect(cls).not.toMatch(/rounded/);
    expect(cls).not.toMatch(/border-l-|border-t-4|border-l-4/);
  });

  it('renders nothing with no entry', () => {
    const { container } = render(<Celebration entry={null} />);
    expect(container.innerHTML).toBe('');
  });
});
