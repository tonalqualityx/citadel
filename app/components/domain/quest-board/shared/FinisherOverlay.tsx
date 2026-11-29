import type { CSSProperties } from 'react';
import type { FontKey, QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import { COLOR_HEX, FONT_STACK, MARK_DRAWINGS } from './marks';

/**
 * The defeated overlay on a finished Quest Board card (task 792d7a14; spec 3.15). Fills its positioned parent and scales to
 * any card size: the mark is inline SVG with a viewBox and preserveAspectRatio meet; the stamp sizes with container query
 * units, so the overlay is its own size container. No image files, no remote URLs, all text rendered as React text.
 * Every version of the board uses this; a version may wrap it but not replace it.
 */

export interface FinisherOverlayProps {
  entry: Pick<QuestFlourishEntry, 'text' | 'character' | 'art'> | null | undefined;
  className?: string;
}

/** How wide a glyph runs, as a share of the font size, for upper case in each stack (a little over the real width, to be safe). */
export const GLYPH_WIDTH: Record<FontKey, number> = { impact: 0.62, comic: 0.78, brush: 0.7 };
/** The share of the card the turned stamp may fill, each way. */
export const STAMP_FILL = 88;

/**
 * Stamp font size in container query units, so the stamp fits the card after it is turned: the turned box is
 * w cos + h sin wide and w sin + h cos tall, where w is about len x glyph width x size and h about the size.
 * Each limit is taken against the card's own width (cqw) and height (cqh); the smaller wins.
 */
export function stampSize(text: string, angleDeg = 0, font: FontKey = 'impact'): string {
  const len = Math.max(text.trim().length, 2);
  const theta = (Math.min(35, Math.abs(angleDeg)) * Math.PI) / 180;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const run = len * (GLYPH_WIDTH[font] ?? GLYPH_WIDTH.impact) * 1.04; // 1.04 for the letter spacing
  const round = (n: number) => Math.floor(n * 10) / 10;
  const byWidth = Math.min(32, round(STAMP_FILL / (run * c + s)));
  const byHeight = Math.min(60, round(STAMP_FILL / (run * s + c)));
  return `min(${byWidth}cqw, ${byHeight}cqh)`;
}

const clampAngle = (deg: number) => Math.max(-35, Math.min(35, Number.isFinite(deg) ? deg : 0));

export function FinisherOverlay({ entry, className }: FinisherOverlayProps) {
  const art = entry?.art;
  if (!art || (!art.mark && !art.stamp)) return null;
  const markColor = COLOR_HEX[art.mark_color ?? 'red'] ?? COLOR_HEX.red;
  const drawing = art.mark ? MARK_DRAWINGS[art.mark] : undefined;
  const stamp = art.stamp;

  const stampStyle: CSSProperties | undefined = stamp
    ? {
        color: COLOR_HEX[stamp.color] ?? COLOR_HEX.red,
        fontFamily: FONT_STACK[stamp.font] ?? FONT_STACK.impact,
        fontSize: stampSize(stamp.text, stamp.angle_deg, stamp.font),
        transform: `rotate(${clampAngle(stamp.angle_deg)}deg)`,
        WebkitTextStroke: '0.04em #ffffff',
        textShadow: '0 0.04em 0 rgba(0,0,0,0.35)',
      }
    : undefined;

  return (
    <div
      aria-hidden="true"
      data-testid="finisher-overlay"
      className={`pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden ${className ?? ''}`}
      style={{ containerType: 'size' }}
    >
      {drawing ? (
        <svg
          data-mark={art.mark ?? undefined}
          viewBox="0 0 100 100"
          preserveAspectRatio="xMidYMid meet"
          className="absolute inset-0 h-full w-full"
          style={{ opacity: 0.85 }}
          focusable="false"
        >
          {drawing(markColor)}
        </svg>
      ) : null}
      {stamp ? (
        <span
          data-testid="finisher-stamp"
          data-size={stampSize(stamp.text, stamp.angle_deg, stamp.font)}
          className="relative whitespace-nowrap font-black uppercase leading-none tracking-wide"
          style={stampStyle}
        >
          {stamp.text}
        </span>
      ) : null}
    </div>
  );
}

export default FinisherOverlay;
