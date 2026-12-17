'use client';

/**
 * An incident's timeline (dashboard version C step 3, spec 9.1.3): one column in time order, each line's time, what, by whom and
 * its link. Client emails both ways sit in the same column; a drafted note to the client reads as a draft for Mike, never sent.
 * The close control closes the incident and the tasks inside it (9.1.2).
 */
import * as React from 'react';
import Link from 'next/link';
import { useCloseIncident } from '@/lib/hooks/use-hub';
import { showToast } from '@/lib/hooks/use-toast';
import { BUTTON, INCIDENT_UI, clock, shortDate } from '@/lib/hub/copy';
import type { HubIncident, HubIncidentEvent } from '@/lib/hub/types';

function byLabel(by: string): string {
  if (by === 'watchdog') return 'the watchdog';
  if (by === 'bast') return 'Bast';
  if (by === 'mike') return 'you';
  return by;
}

function EventLink({ e }: { e: HubIncidentEvent }) {
  if (!e.url) return null;
  const label = e.draft ? INCIDENT_UI.openDraft : INCIDENT_UI.openLink;
  if (e.url.startsWith('/')) {
    return (
      <Link className="hub-ext" href={e.url}>
        {label}
      </Link>
    );
  }
  return (
    <a className="hub-ext" href={e.url} target="_blank" rel="noreferrer noopener">
      {label}
    </a>
  );
}

export function HubIncidentTimeline({ incident, timezone }: { incident: HubIncident; timezone: string }) {
  const events = incident.timeline ?? [];
  return (
    <section className="hub-section" aria-label={INCIDENT_UI.timeline}>
      <h2 className="hub-h">{INCIDENT_UI.timeline}</h2>
      {events.length === 0 ? (
        <p className="hub-muted">{INCIDENT_UI.noEvents}</p>
      ) : (
        <ol className="hub-timeline">
          {events.map((e) => (
            <li key={e.id} className="hub-timeline-row" data-kind={e.kind} data-draft={e.draft}>
              <time className="hub-timeline-time text-sm hub-muted" dateTime={e.at}>
                {shortDate(e.at, timezone)}, {clock(e.at, timezone)}
              </time>
              <div className="hub-timeline-body">
                <p className="m-0">{e.draft ? INCIDENT_UI.draftNote(incident.client_name ?? null) : e.text}</p>
                <p className="m-0 text-sm hub-muted">
                  {e.draft ? INCIDENT_UI.draftOnly : INCIDENT_UI.by(byLabel(e.by))} <EventLink e={e} />
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function HubIncidentClose({ incident }: { incident: HubIncident }) {
  const [asking, setAsking] = React.useState(false);
  const close = useCloseIncident();
  if (!incident.id || incident.state !== 'open') return null;
  const id = incident.id;
  if (!asking) {
    return (
      <button type="button" className="hub-btn" onClick={() => setAsking(true)}>
        {INCIDENT_UI.closeButton}
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span>{INCIDENT_UI.closeConfirm}</span>
      <button
        type="button"
        className="hub-btn hub-btn-primary"
        disabled={close.isPending}
        onClick={() =>
          close.mutate(
            { id, close_reason: 'fixed' },
            {
              onSuccess: () => showToast.success(INCIDENT_UI.closedToast),
              onError: (err) => showToast.apiError(err, INCIDENT_UI.closeButton),
              onSettled: () => setAsking(false),
            },
          )
        }
      >
        {INCIDENT_UI.closeYes}
      </button>
      <button type="button" className="hub-btn hub-btn-quiet" onClick={() => setAsking(false)}>
        {BUTTON.cancel}
      </button>
    </span>
  );
}
