import type { ReactElement } from 'react';
import type { ColorKey, FontKey, MarkKey } from '@/lib/quest-board/pool/format';

/**
 * The Quest Board's finishing marks (task 792d7a14; spec 6.4). Our own inline SVG, one per MARK_KEYS entry, drawn in a
 * 100 by 100 box so they scale to any card. No image files, no remote URLs. A new mark is a key in MARK_KEYS plus a
 * drawing here; the type below makes a missing drawing a compile error.
 */

export const COLOR_HEX: Record<ColorKey, string> = {
  red: '#dc2626',
  gold: '#eab308',
  ink: '#111827',
  blue: '#2563eb',
  green: '#16a34a',
  purple: '#7c3aed',
  orange: '#ea580c',
};

export const FONT_STACK: Record<FontKey, string> = {
  impact: 'Impact, Haettenschweiler, "Arial Narrow Bold", "Franklin Gothic Bold", sans-serif',
  comic: '"Comic Sans MS", "Comic Neue", "Chalkboard SE", "Marker Felt", cursive',
  brush: '"Brush Script MT", "Segoe Script", "Lucida Handwriting", cursive',
};

/** Points of a star polygon centred at 50,50. */
export function starPoints(points: number, outer: number, inner: number, rotateDeg = 0): string {
  const out: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((Math.PI * i) / points) + (rotateDeg * Math.PI) / 180 - Math.PI / 2;
    out.push(`${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`);
  }
  return out.join(' ');
}

/** A tapered blade stroke from (x1,y1) to (x2,y2), widest in the middle. */
function blade(x1: number, y1: number, x2: number, y2: number, width: number): string {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (width / 2);
  const ny = (dx / len) * (width / 2);
  const f = (n: number) => n.toFixed(2);
  return `M${f(x1)},${f(y1)} Q${f(mx + nx * 2)},${f(my + ny * 2)} ${f(x2)},${f(y2)} Q${f(mx - nx * 2)},${f(my - ny * 2)} ${f(x1)},${f(y1)} Z`;
}

type MarkDrawing = (color: string) => ReactElement;

export const MARK_DRAWINGS: Record<MarkKey, MarkDrawing> = {
  x: (c) => (
    <g stroke={c} strokeWidth={14} strokeLinecap="round" fill="none">
      <line x1={14} y1={14} x2={86} y2={86} />
      <line x1={86} y1={14} x2={14} y2={86} />
    </g>
  ),
  claws: (c) => (
    <g fill={c}>
      <path d={blade(22, 8, 52, 92, 7)} />
      <path d={blade(38, 6, 68, 94, 7)} />
      <path d={blade(54, 8, 84, 92, 7)} />
    </g>
  ),
  slash: (c) => <path fill={c} d={blade(8, 88, 92, 12, 12)} />,
  cross_slash: (c) => (
    <g fill={c}>
      <path d={blade(8, 88, 92, 12, 11)} />
      <path d={blade(8, 12, 92, 88, 11)} />
    </g>
  ),
  burst: (c) => (
    <g>
      <polygon fill={c} opacity={0.35} points={starPoints(16, 48, 30)} />
      <polygon fill={c} points={starPoints(12, 38, 22, 15)} />
      <circle cx={50} cy={50} r={13} fill="#ffffff" opacity={0.85} />
    </g>
  ),
  shuriken: (c) => (
    <g>
      <polygon fill={c} points={starPoints(4, 46, 12, 45)} />
      <circle cx={50} cy={50} r={6} fill="#ffffff" />
    </g>
  ),
  sai_cross: (c) => (
    <g stroke={c} strokeLinecap="round" fill="none">
      <g transform="rotate(35 50 50)">
        <line x1={50} y1={6} x2={50} y2={94} strokeWidth={5} />
        <path d="M38,30 Q38,46 50,48 Q62,46 62,30" strokeWidth={4.5} />
        <line x1={50} y1={70} x2={50} y2={94} strokeWidth={10} />
      </g>
      <g transform="rotate(-35 50 50)">
        <line x1={50} y1={6} x2={50} y2={94} strokeWidth={5} />
        <path d="M38,30 Q38,46 50,48 Q62,46 62,30" strokeWidth={4.5} />
        <line x1={50} y1={70} x2={50} y2={94} strokeWidth={10} />
      </g>
    </g>
  ),
  boom: (c) => (
    <g>
      <polygon fill={c} points="50,2 58,26 82,10 72,36 98,40 76,54 94,78 66,70 62,98 48,74 30,94 30,68 4,74 22,52 2,32 28,32 20,8 42,24" />
      <polygon fill="#facc15" points={starPoints(9, 24, 12, 10)} />
    </g>
  ),
  beam: (c) => (
    <g transform="rotate(-12 50 50)">
      <rect x={-10} y={34} width={120} height={32} fill={c} opacity={0.3} />
      <rect x={-10} y={41} width={120} height={18} fill={c} opacity={0.7} />
      <rect x={-10} y={46} width={120} height={8} fill="#ffffff" opacity={0.9} />
    </g>
  ),
  fist: (c) => (
    <g>
      <g stroke={c} strokeWidth={4} strokeLinecap="round">
        <line x1={8} y1={20} x2={22} y2={30} />
        <line x1={4} y1={50} x2={20} y2={50} />
        <line x1={8} y1={80} x2={22} y2={70} />
      </g>
      <rect x={30} y={30} width={50} height={44} fill={c} />
      <circle cx={36} cy={30} r={8} fill={c} />
      <circle cx={50} cy={28} r={8} fill={c} />
      <circle cx={64} cy={28} r={8} fill={c} />
      <circle cx={78} cy={30} r={8} fill={c} />
      <rect x={24} y={52} width={30} height={14} fill={c} />
      <g stroke="#ffffff" strokeWidth={2} opacity={0.6}>
        <line x1={43} y1={32} x2={43} y2={48} />
        <line x1={57} y1={30} x2={57} y2={48} />
        <line x1={71} y1={32} x2={71} y2={48} />
      </g>
    </g>
  ),
};
