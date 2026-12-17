'use client';

import * as React from 'react';
import Link from 'next/link';
import { FileText, ListTodo, Mail, MessageSquare, type LucideIcon } from 'lucide-react';
import { useTaskPeek } from '@/lib/contexts/task-peek-context';
import type { HubFresh } from '@/lib/hub/types';
import { BUTTON, SECTION, clock, moreText, shortDate } from '@/lib/hub/copy';
import { freshTint } from '@/lib/hub/tint';
import { TintTile } from './HubMarks';
import { useHubActions } from './HubSheets';

const FRESH_ICON: Record<HubFresh['kind'], LucideIcon> = { task: ListTodo, question: MessageSquare, report: FileText, arrival: Mail };

function browserZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** One New row: kind icon, title, when, and a Not now that clears it from New. */
export function NewRow({ fresh, timezone }: { fresh: HubFresh; timezone?: string }) {
  const { openNotNow } = useHubActions();
  const { openTaskPeek } = useTaskPeek();
  const tz = timezone ?? browserZone();
  const Icon = FRESH_ICON[fresh.kind];
  const taskId = fresh.ref.startsWith('task:') ? fresh.ref.slice('task:'.length) : null;

  let title: React.ReactNode;
  if (fresh.kind === 'task' && taskId) {
    title = (
      <button type="button" className="hub-linkbtn text-left" onClick={() => openTaskPeek(taskId)}>
        {fresh.title}
      </button>
    );
  } else if (fresh.kind === 'report' && fresh.url) {
    title = (
      <a className="hub-ext" href={fresh.url} target="_blank" rel="noopener noreferrer">
        {fresh.title}
      </a>
    );
  } else if (fresh.container_key) {
    title = (
      <Link className="hub-ext" href={`/hub/open/${encodeURIComponent(fresh.container_key)}`}>
        {fresh.title}
      </Link>
    );
  } else if (fresh.url && fresh.url.startsWith('/')) {
    // no card holds it today: its own Citadel screen
    title = (
      <Link className="hub-ext" href={fresh.url}>
        {fresh.title}
      </Link>
    );
  } else {
    title = <span>{fresh.title}</span>;
  }

  return (
    <li className="hub-new-row" data-ref={fresh.ref}>
      <TintTile icon={Icon} tint={freshTint(fresh.kind)} />
      <span className="flex-1 min-w-0">{title}</span>
      <span className="text-sm hub-muted whitespace-nowrap">
        {shortDate(fresh.when, tz)}, {clock(fresh.when, tz)}
      </span>
      <button type="button" className="hub-btn hub-btn-quiet" aria-label={`${BUTTON.notNow}: ${fresh.title}`} onClick={() => openNotNow([{ key: fresh.ref, bumps: 0, scope: 'new' }])}>
        {BUTTON.notNow}
      </button>
    </li>
  );
}

/** The New spot as a quiet strip at the bottom of the main screen. */
export function HubNewSpot({ fresh, more, timezone }: { fresh: HubFresh[]; more: number; timezone?: string }) {
  return (
    <section className="hub-new" aria-label={SECTION.newSpot}>
      <h2 className="hub-h" style={{ fontSize: '1rem' }}>
        {SECTION.newSpot}
      </h2>
      {fresh.length === 0 ? (
        <p className="text-sm hub-muted">{SECTION.newEmpty}</p>
      ) : (
        <ul className="list-none p-0 m-0">
          {fresh.map((f) => (
            <NewRow key={f.ref} fresh={f} timezone={timezone} />
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className="text-sm mt-2">
          <Link className="hub-ext" href="/hub/list/new">
            {moreText(more)}
          </Link>
        </p>
      )}
    </section>
  );
}
