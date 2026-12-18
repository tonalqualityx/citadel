'use client';

import * as React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isHubNotFound, useHubList, useHubChangeWatch } from '@/lib/hooks/use-hub';
import type { HubList, HubListKey, HubProjectRow } from '@/lib/hub/types';
import { BACK, LIST_TITLE, NOT_WAITING_ON_YOU, NOTHING_HERE, UI, quietSinceText } from '@/lib/hub/copy';
import { listKind } from '@/lib/hub/tint';
import { HubCard } from './HubCard';
import { BackLink, HubFrame, HubLoadError, HubLoading } from './HubFrame';
import { KindTile, Meter, StatusMark } from './HubMarks';
import { NewRow } from './HubNewSpot';
import './hub-tokens.css';

function ProjectRow({ p }: { p: HubProjectRow }) {
  return (
    <li className="hub-row" data-id={p.id}>
      <KindTile kind="project" internal={p.internal} />
      <div className="hub-row-main">
        <span className="font-semibold">{p.name}</span>
        {p.client && !p.internal && <span className="text-sm hub-muted">{p.client.name}</span>}
        <div className="hub-foot">
          <span className="hub-foot-item">{p.stage}</span>
          <StatusMark status={p.status} />
          {p.done && p.done.total > 0 && <Meter done={p.done.done} total={p.done.total} />}
          {p.quiet_since && <span className="hub-foot-item">{quietSinceText(p.quiet_since)}</span>}
        </div>
        <div className="flex flex-wrap gap-x-4">
          <Link className="hub-ext inline-flex items-center min-h-[44px]" href={p.hub_url}>
            {UI.myWork}
          </Link>
          <Link className="hub-ext inline-flex items-center min-h-[44px]" href={p.url}>
            {UI.fullScreen}
          </Link>
        </div>
      </div>
    </li>
  );
}

export function HubListBody({ list, kind }: { list: HubList; kind: HubListKey }) {
  const empty = !list.containers.length && !list.projects?.length && !list.others?.length && !list.fresh?.length;
  const heading = listKind(kind);
  return (
    <>
      <BackLink label={BACK} />
      <h1 className="text-xl font-semibold flex items-center gap-3">
        {heading && <KindTile kind={heading.kind} internal={heading.internal} />}
        {LIST_TITLE[kind] ?? list.title}
      </h1>
      {empty && <p className="hub-muted">{NOTHING_HERE}</p>}
      {list.containers.length > 0 && (
        <div className="hub-stack">
          {list.containers.map((c) => (
            <HubCard key={c.key} container={c} compact />
          ))}
        </div>
      )}
      {list.projects && list.projects.length > 0 && (
        <ul className="hub-rows">
          {list.projects.map((p) => (
            <ProjectRow key={p.id} p={p} />
          ))}
        </ul>
      )}
      {list.others && list.others.length > 0 && (
        <section className="hub-section" aria-label={NOT_WAITING_ON_YOU}>
          <h2 className="hub-h">{NOT_WAITING_ON_YOU}</h2>
          <ul className="hub-rows">
            {list.others.map((o) => (
              <li key={o.id} className="hub-row">
                <KindTile kind="deal" />
                <div className="hub-row-main">
                  <Link className="hub-ext font-semibold" href={o.hub_url ?? o.url}>
                    {o.name}
                  </Link>
                  <span className="text-sm hub-muted">{[o.client, o.stage].filter(Boolean).join(' · ')}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {list.fresh && list.fresh.length > 0 && (
        <ul className="list-none p-0 m-0">
          {list.fresh.map((f) => (
            <NewRow key={f.ref} fresh={f} />
          ))}
        </ul>
      )}
    </>
  );
}

export function HubListView({ kind }: { kind: string }) {
  const { data, error, isLoading, refetch } = useHubList(kind);
  useHubChangeWatch();
  if (isHubNotFound(error)) notFound();
  if (isLoading) return <HubLoading />;
  if (error || !data) {
    return (
      <HubFrame>
        <BackLink label={BACK} />
        <HubLoadError onRetry={() => void refetch()} />
      </HubFrame>
    );
  }
  return (
    <HubFrame>
      <HubListBody list={data} kind={kind as HubListKey} />
    </HubFrame>
  );
}
