'use client';

import * as React from 'react';
import Link from 'next/link';
import { Mail } from 'lucide-react';
import type { HubContainer } from '@/lib/hub/types';
import { BUTTON, UI, cardNotNowLabel, kindLabel, minutesText, newCountText, plural, quietSinceText, waitingText } from '@/lib/hub/copy';
import { containerTint } from '@/lib/hub/tint';
import { KindTile, LogoMark, Meter, StatusMark } from './HubMarks';
import { useHubActions } from './HubSheets';
import { HubDealCardFacts } from './HubDeal';
import { HubMoneyCardFacts } from './HubMoney';

interface HubCardProps {
  container: HubContainer;
  /** Today cards: the move line first, large, with its minutes. */
  moveFirst?: boolean;
  compact?: boolean;
}

/** One container card (mockup `card`). Client text is rendered as text only. */
export function HubCard({ container: c, moveFirst = false, compact = false }: HubCardProps) {
  const { openNotNow, openWrong } = useHubActions();
  const incident = c.kind === 'incident';
  const href = `/hub/open/${encodeURIComponent(c.key)}`;
  const target = { key: c.key, bumps: 0 };
  const inside = c.inside;

  const move = c.move ? (
    <p className="hub-move">
      <span className="hub-move-lab">{UI.next} </span>
      {c.move.text}
      {moveFirst && minutesText(c.move.minutes) ? <span className="hub-muted"> {minutesText(c.move.minutes)}</span> : null}
    </p>
  ) : null;

  return (
    <article className="hub-card" data-incident={incident} data-move-first={moveFirst} data-compact={compact} data-kind={c.kind} data-tint={containerTint(c.kind)} data-key={c.key}>
      <div className="hub-card-head">
        <span className="hub-card-id">
          <KindTile kind={c.kind} internal={c.internal} />
          <span className="text-sm font-medium whitespace-nowrap shrink-0">{kindLabel(c.kind, c.internal)}</span>
          {c.client && c.kind !== 'client' && !c.internal ? <span className="hub-muted text-sm">{c.client.name}</span> : null}
        </span>
        <LogoMark mark={c.mark} internal={c.internal} />
      </div>
      {moveFirst && move}
      <h3 className="hub-title">
        <Link href={href}>{c.title}</Link>
      </h3>
      <div>
        <StatusMark status={c.status} />
      </div>
      {!moveFirst && move}
      {c.deal && <HubDealCardFacts deal={c.deal} client={c.client?.name ?? null} />}
      {c.money && <HubMoneyCardFacts money={c.money} />}
      <div className="hub-foot">
        {inside.tasks + inside.questions + inside.emails > 0 && (
          <span className="hub-foot-item">
            {inside.tasks > 0 && <span>{plural(inside.tasks, 'task')}</span>}
            {inside.questions > 0 && <span>{plural(inside.questions, 'question')}</span>}
            {inside.emails > 0 && (
              <span className="hub-foot-item">
                <Mail aria-hidden="true" />
                {plural(inside.emails, 'email')}
              </span>
            )}
          </span>
        )}
        {c.done && c.done.total > 0 && (
          <span className="hub-foot-item">
            <Meter done={c.done.done} total={c.done.total} />
          </span>
        )}
        {c.date && (
          <span className="hub-foot-item" title={c.date.source}>
            {c.date.label}
          </span>
        )}
        {c.quiet_since && <span className="hub-foot-item">{quietSinceText(c.quiet_since)}</span>}
        {c.new_count > 0 && <span className="hub-foot-item">{newCountText(c.new_count)}</span>}
        {c.person_waiting && <span className="hub-foot-item">{waitingText(c.person_waiting)}</span>}
      </div>
      <div className="hub-actions">
        <button type="button" className="hub-btn hub-btn-quiet" aria-label={cardNotNowLabel(c.title)} onClick={() => openNotNow([target])}>
          {BUTTON.notNow}
        </button>
        <button type="button" className="hub-btn hub-btn-quiet" aria-label={`${BUTTON.wrong}: ${c.title}`} onClick={() => openWrong([target])}>
          {BUTTON.wrong}
        </button>
      </div>
    </article>
  );
}
