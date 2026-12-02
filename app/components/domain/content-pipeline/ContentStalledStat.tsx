'use client';

import * as React from 'react';
import Link from 'next/link';
import { Workflow } from 'lucide-react';
import { useContentStalledCount } from '@/lib/hooks/use-content-pipeline';
import { STALLED_HREF } from '@/lib/content-pipeline/count-href';

/**
 * The classic Overlook's stalled content card (task 9e87ba96; spec 6.3): how many pieces in production are stalled, opening
 * the content pipeline screen filtered to them. A zero shows as a quiet 0, never hidden; when the count cannot be read the
 * card is left out. Square, with a full hairline (Indelible card rule).
 */
export function ContentStalledStat() {
  const count = useContentStalledCount();
  if (count.isError || count.data === undefined) return null;
  const n = count.data;
  return (
    <Link
      href={STALLED_HREF}
      className="flex items-center justify-between gap-3 border border-border-warm bg-surface px-4 py-3 text-text-main hover:bg-surface-alt"
      data-testid="content-stalled-stat"
    >
      <span className="flex items-center gap-2 text-sm text-text-sub">
        <Workflow className="h-4 w-4" aria-hidden="true" />
        Content stalled
      </span>
      <span className={n === 0 ? 'text-2xl font-medium text-text-muted' : 'text-2xl font-semibold text-warning'}>{n}</span>
    </Link>
  );
}
