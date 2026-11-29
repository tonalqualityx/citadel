'use client';

import { useEffect, useRef, useState } from 'react';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';

/**
 * A celebration line on screen when Mike finishes a card, or the bigger one when he clears the board (task 792d7a14;
 * spec 3.15). Shows for about 2.5 seconds (5 for big), then calls onDone. With reduced motion it appears and leaves
 * with no movement. Plain React text only. Square, no edge stripe (Indelible's card rule).
 */

export const CELEBRATION_MS = 2500;
export const CELEBRATION_BIG_MS = 5000;

export interface CelebrationProps {
  entry: Pick<QuestFlourishEntry, 'id' | 'text'> | null | undefined;
  big?: boolean;
  onDone?: () => void;
}

export function Celebration({ entry, big = false, onDone }: CelebrationProps) {
  const [shown, setShown] = useState(false);
  const doneRef = useRef(onDone);

  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (!entry) return;
    const raf = typeof window !== 'undefined' && window.requestAnimationFrame ? window.requestAnimationFrame(() => setShown(true)) : 0;
    const timer = setTimeout(() => doneRef.current?.(), big ? CELEBRATION_BIG_MS : CELEBRATION_MS);
    return () => {
      clearTimeout(timer);
      setShown(false);
      if (raf && typeof window !== 'undefined' && window.cancelAnimationFrame) window.cancelAnimationFrame(raf);
    };
  }, [entry, big]);

  if (!entry || !entry.text.trim()) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[18%] z-50 flex justify-center px-4" data-testid="quest-celebration">
      <div
        role="status"
        aria-live="polite"
        data-big={big ? 'true' : 'false'}
        className={[
          'max-w-[34rem] border border-border bg-surface text-center text-text-main shadow-lg',
          big ? 'px-8 py-6 text-2xl font-black sm:text-3xl' : 'px-5 py-3 text-lg font-bold sm:text-xl',
          'motion-safe:transition-all motion-safe:duration-300 motion-safe:ease-out',
          shown ? 'opacity-100 motion-safe:scale-100' : 'opacity-0 motion-safe:scale-75',
        ].join(' ')}
      >
        {entry.text}
      </div>
    </div>
  );
}

export default Celebration;
