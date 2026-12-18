'use client';

import * as React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isHubNotFound, useHubContainer, useHubChangeWatch } from '@/lib/hooks/use-hub';
import type { HubContainerScreen, HubItem } from '@/lib/hub/types';
import { BACK, BUTTON, INCIDENT_UI, NOTHING_LEFT, OPEN_FULL_PROJECT, UI, clock, kindLabel, shortDate, waitingText } from '@/lib/hub/copy';
import { BackLink, HubFrame, HubLoadError, HubLoading } from './HubFrame';
import { HubItemRow } from './HubItemRow';
import { containerTint } from '@/lib/hub/tint';
import { KindTile, LogoMark, Meter, StatusMark, hasLogoMark } from './HubMarks';
import { useHubActions } from './HubSheets';
import { HubIncidentClose, HubIncidentTimeline } from './HubIncidentTimeline';
import { HubDealPanel } from './HubDeal';
import { HubMoneyPanel } from './HubMoney';
import { DEAL_UI } from '@/lib/hub/copy';
import './hub-tokens.css';

function browserZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm hub-muted">{label}</dt>
      <dd className="m-0">{children}</dd>
    </div>
  );
}

export function HubContainerBody({ screen, timezone }: { screen: HubContainerScreen; timezone?: string }) {
  const tz = timezone ?? browserZone();
  const { openNotNow, openWrong } = useHubActions();
  const { container: c, incident, deal, money } = screen;
  const byRef = new Map<string, HubItem>(screen.items.map((i) => [i.ref, i]));
  const sections = screen.sections
    .map((s) => ({ ...s, rows: s.item_refs.map((r) => byRef.get(r)).filter((i): i is HubItem => !!i) }))
    .filter((s) => s.rows.length > 0);
  const target = { key: c.key, bumps: 0 };
  const incidentCard = c.kind === 'incident' && incident?.state !== 'closed';
  const closedIncident = c.kind === 'incident' && incident?.state === 'closed';
  // Every item on a screen that is one client's work carries that client's mark; a mixed screen (a person, admin, emails) has none.
  const itemMark = c.client && hasLogoMark(c.mark, c.internal) ? c.mark : null;

  return (
    <>
      <BackLink label={BACK} />
      <header className="hub-card" data-hero="true" data-has-mark={hasLogoMark(c.mark, c.internal)} data-incident={incidentCard} data-kind={c.kind} data-tint={containerTint(c.kind)}>
        <LogoMark mark={c.mark} internal={c.internal} />
        <div className="hub-card-head hub-hero-pad">
          <span className="hub-card-id">
            <KindTile kind={c.kind} internal={c.internal} />
            <span className="text-sm font-medium whitespace-nowrap shrink-0">{kindLabel(c.kind, c.internal)}</span>
            {c.client && c.kind !== 'client' && !c.internal ? <span className="hub-muted text-sm">{c.client.name}</span> : null}
          </span>
        </div>
        <h1 className="text-xl font-semibold hub-hero-pad">{c.title}</h1>
        <div className="hub-hero-pad">
          <StatusMark status={c.status} />
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 m-0">
          {c.done && c.done.total > 0 && (
            <Fact label={UI.doneLabel}>
              <Meter done={c.done.done} total={c.done.total} />
            </Fact>
          )}
          {c.date && (
            <Fact label={UI.dateLabel}>
              <span title={c.date.source}>{c.date.label}</span>
            </Fact>
          )}
          {c.person_waiting && <Fact label={UI.waitingLabel}>{waitingText(c.person_waiting)}</Fact>}
          {incident && (
            <>
              <Fact label={UI.domain}>{incident.domain}</Fact>
              {incident.since && (
                <Fact label={UI.downSince}>
                  {shortDate(incident.since, tz)}, {clock(incident.since, tz)}
                </Fact>
              )}
              {incident.last_checked_at && (
                <Fact label={UI.lastChecked}>
                  {shortDate(incident.last_checked_at, tz)}, {clock(incident.last_checked_at, tz)}
                </Fact>
              )}
              {incident.summary && <Fact label={UI.status}>{incident.summary}</Fact>}
              {incident.closed_at && (
                <Fact label={INCIDENT_UI.closedOn}>
                  {shortDate(incident.closed_at, tz)}, {clock(incident.closed_at, tz)}
                </Fact>
              )}
            </>
          )}
        </dl>
        {c.kind === 'project' && c.citadel_url && (
          <p>
            <Link className="hub-ext" href={c.citadel_url}>
              {OPEN_FULL_PROJECT}
            </Link>
          </p>
        )}
        {!closedIncident && (
          <div className="hub-actions">
            {incident && <HubIncidentClose incident={incident} />}
            <button type="button" className="hub-btn" onClick={() => openNotNow([target])}>
              {BUTTON.notNow}
            </button>
            <button type="button" className="hub-btn" onClick={() => openWrong([target])}>
              {BUTTON.wrong}
            </button>
          </div>
        )}
      </header>

      {incident?.timeline && <HubIncidentTimeline incident={incident} timezone={tz} />}

      {deal && <HubDealPanel deal={deal} />}

      {money && <HubMoneyPanel money={money} />}

      {sections.length === 0 && (c.kind === 'incident' || !!deal || !!money) ? null : sections.length === 0 ? (
        <p>
          {NOTHING_LEFT}{' '}
          <Link className="hub-ext" href="/hub">
            {BACK}
          </Link>
        </p>
      ) : (
        sections.map((s) => (
          <section key={s.key} className="hub-section" aria-label={s.title ?? undefined}>
            {(s.title ?? (deal ? DEAL_UI.inside : null)) && <h2 className="hub-h">{s.title ?? DEAL_UI.inside}</h2>}
            <ul className="hub-item-cards">
              {s.rows.map((i) => (
                <HubItemRow key={i.ref} item={i} mark={itemMark} internal={c.internal} />
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

export function HubContainerView({ containerKey }: { containerKey: string }) {
  const { data, error, isLoading, refetch } = useHubContainer(containerKey);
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
      <HubContainerBody screen={data} />
    </HubFrame>
  );
}
