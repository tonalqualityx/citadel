'use client';

import * as React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { useHub, isHubNotFound, useHubChangeWatch } from '@/lib/hooks/use-hub';
import type { HubContainer, HubCount, HubScreen } from '@/lib/hub/types';
import { HUB_TITLE, NO_RUN_YET, NOTHING_HERE, OLD_BOARD_LABEL, SECTION, restLine, todayLine, trustLine } from '@/lib/hub/copy';
import { containerTint, countTint } from '@/lib/hub/tint';
import { HubCard } from './HubCard';
import { HubFrame, HubLoadError, HubLoading } from './HubFrame';
import { KindTile } from './HubMarks';
import { HubNewSpot } from './HubNewSpot';
import './hub-tokens.css';

function byOrder(a: HubContainer, b: HubContainer): number {
  return (a.order ?? 9999) - (b.order ?? 9999);
}

function CountCard({ count }: { count: HubCount }) {
  const tint = countTint(count.key) ?? undefined;
  const body = (
    <>
      <span className="hub-count-lab">{count.label}</span>
      <span className="hub-count-num">{count.figure}</span>
      {count.line && <span className="text-sm hub-muted">{count.line}</span>}
    </>
  );
  return count.href && !count.failed ? (
    <Link className="hub-count" href={count.href} data-count={count.key} data-tint={tint}>
      {body}
    </Link>
  ) : (
    <div className="hub-count" data-count={count.key} data-tint={tint}>
      {body}
    </div>
  );
}

/** The screen itself, given its data (the page below fetches it). */
export function HubMainView({ data }: { data: HubScreen }) {
  const now = data.containers.filter((c) => c.group === 'now').sort(byOrder);
  // Today keeps the place each card was given, a card Mike put there included (task 181b9b49).
  const today = data.containers.filter((c) => c.group === 'today').sort((a, b) => (a.today_place ?? 9999) - (b.today_place ?? 9999) || byOrder(a, b));
  const cells = data.counted.filter((cell) => cell.count > 0);
  const nothing = now.length === 0 && today.length === 0 && data.run !== null;

  return (
    <>
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-semibold">{HUB_TITLE}</h1>
          <Link className="hub-ext text-sm inline-flex items-center min-h-[44px]" href="/dashboard?view=quest">
            {OLD_BOARD_LABEL}
          </Link>
        </div>
        <p className="text-sm hub-muted">{trustLine(data.run?.built_at ?? null, data.read_at, data.timezone)}</p>
      </header>

      <div className="hub-counts">
        {data.counts.map((c) => (
          <CountCard key={c.key} count={c} />
        ))}
      </div>

      {now.length > 0 && (
        <section className="hub-section" aria-label={SECTION.now}>
          <h2 className="hub-h">{SECTION.now}</h2>
          <div className="hub-stack">
            {now.map((c) => (
              <HubCard key={c.key} container={c} />
            ))}
          </div>
        </section>
      )}

      <section className="hub-section" aria-label={SECTION.today}>
        <h2 className="hub-h">{SECTION.today}</h2>
        {/* A card Mike put on Today shows even before the morning run exists (task 181b9b49). */}
        <p className="text-sm hub-muted">{data.run === null ? NO_RUN_YET : today.length === 0 && nothing ? NOTHING_HERE : todayLine(today.length)}</p>
        {today.length > 0 && (
          <div className="hub-today">
            {today.map((c) => (
              <HubCard key={c.key} container={c} moveFirst />
            ))}
          </div>
        )}
      </section>

      <section className="hub-section hub-section-counted" aria-label={SECTION.counted}>
        <h2 className="hub-h">{SECTION.counted}</h2>
        <p className="text-sm hub-muted">{SECTION.countedNote}</p>
        {cells.length > 0 && (
          <div className="hub-cells">
            {cells.map((cell) => (
              <Link key={cell.key} className="hub-cell" data-tint={containerTint(cell.icon)} href={cell.key === 'emails' ? `/hub/open/${encodeURIComponent('c:emails')}` : `/hub/list/${cell.key}`} aria-label={`${cell.label}: ${cell.count}`}>
                <span className="hub-cell-top">
                  <KindTile kind={cell.icon} internal={cell.internal} size="sm" />
                  <span className="hub-cell-num">{cell.count}</span>
                </span>
                <span className="text-sm">{cell.label}</span>
              </Link>
            ))}
          </div>
        )}
        <p className="text-sm">{restLine(data.rest)}</p>
      </section>

      <HubNewSpot fresh={data.fresh} more={data.fresh_more} timezone={data.timezone} />
    </>
  );
}

export function HubMain() {
  const { data, error, isLoading, refetch } = useHub();
  useHubChangeWatch();
  if (isHubNotFound(error)) notFound();
  if (isLoading) return <HubLoading />;
  if (error || !data) {
    return (
      <HubFrame>
        <HubLoadError onRetry={() => void refetch()} />
      </HubFrame>
    );
  }
  return (
    <HubFrame timezone={data.timezone}>
      <HubMainView data={data} />
    </HubFrame>
  );
}
