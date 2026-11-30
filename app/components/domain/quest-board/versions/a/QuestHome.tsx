'use client';

import Link from 'next/link';
import { AlertTriangle, CalendarDays, Check, MessageCircle, Video } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { QUEST_COPY, QUEST_SCREEN_COPY } from '@/lib/quest-board/copy';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import type { QuestAction, QuestCard, QuestSummary } from '@/lib/quest-board/types';
import { cn } from '@/lib/utils/cn';
import { FinisherOverlay } from '../../shared/FinisherOverlay';
import { QuestPicture } from '../../shared/QuestPicture';
import { QuestLinkAnchor } from '../../shared/QuestTextAsk';
import {
  boardTally,
  calendarLines,
  cardNames,
  finisherEntryFor,
  formatClock,
  formatDue,
  formatMoney,
  splitActions,
} from '../../shared/quest-screen-logic';
import type { QuestController } from '../../shared/use-quest-controller';
import { QuestOverlays, useQuestScreen } from '../../shared/use-quest-screen';

/**
 * Version a, The Deck (task e9886593). A clean grid of equal cards, read left to right in Bast's order, with the tiles and
 * the calendar as a compact strip above. Built for the quickest scan: light, quiet type, every button on the card.
 */

const C = QUEST_SCREEN_COPY;

export function QuestHome() {
  const { board, summary, finishers, ctl, now } = useQuestScreen();
  const data = board.data;
  const tally = boardTally(data);
  const tz = data?.timezone ?? 'America/New_York';

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5" data-quest-version="a">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-text-main">{todayWords(now, tz)}</h1>
          {data ? <p className="text-sm text-text-sub">{C.progress(tally.done, tally.total)}</p> : null}
        </div>
      </header>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Tiles summary={summary.data} failed={summary.isError} />
        <CalendarCorner summary={summary.data} failed={summary.isError} now={now} tz={tz} />
      </div>

      {board.isLoading ? (
        <div className="flex min-h-[30vh] items-center justify-center">
          <Spinner size="lg" />
        </div>
      ) : board.isError || !data ? (
        <div className="border border-border bg-surface p-6 text-text-main">
          <p>{C.loadFailed}</p>
          <button type="button" className="mt-2 text-sm font-medium text-text-main underline" onClick={() => void board.refetch()}>
            {C.retry}
          </button>
        </div>
      ) : data.items.length === 0 ? (
        <div className="border border-border bg-surface p-8 text-center text-text-sub">{QUEST_COPY.empty.board}</div>
      ) : (
        <>
          {data.cleared_at ? (
            <div className="flex items-center gap-2 border border-success bg-success/10 px-4 py-3 font-semibold text-text-main">
              <Check className="h-5 w-5 text-success" aria-hidden="true" />
              {QUEST_COPY.empty.cleared}
            </div>
          ) : null}
          <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 min-[1800px]:grid-cols-4">
            {data.items.map((card) => (
              <li key={card.id}>
                <DeckCard card={card} ctl={ctl} finishers={finishers} />
              </li>
            ))}
          </ol>
        </>
      )}
      <QuestOverlays ctl={ctl} />
    </div>
  );
}

function todayWords(now: Date, tz: string): string {
  try {
    return now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz });
  } catch {
    return now.toDateString();
  }
}

function Tiles({ summary, failed }: { summary: QuestSummary | undefined; failed: boolean }) {
  const T = C.tiles;
  const s = summary;
  const tiles = [
    {
      key: 'money',
      label: T.money,
      value: s?.money ? formatMoney(s.money.total_owed) : null,
      line: s?.money ? [T.moneyLine(s.money.count), s.money.oldest_days !== null ? T.moneyOldest(s.money.oldest_days) : null].filter(Boolean).join(', ') : '',
      href: s?.money?.href ?? '/billing',
    },
    {
      key: 'pipeline',
      label: T.pipeline,
      value: s?.pipeline ? String(s.pipeline.open_count) : null,
      line: s?.pipeline ? T.pipelineLine(s.pipeline.by_status.lead + s.pipeline.by_status.meeting, s.pipeline.by_status.proposal, s.pipeline.by_status.contract) : '',
      href: s?.pipeline?.href ?? '/deals',
    },
    {
      key: 'projects',
      label: T.projects,
      value: s?.projects ? String(s.projects.in_progress) : null,
      line: s?.projects ? T.projectsLine(s.projects.queue, s.projects.suspended) : '',
      href: s?.projects?.href ?? '/projects',
    },
    {
      key: 'triage',
      label: T.triage,
      value: s?.triage ? String(s.triage.count) : null,
      line: s?.triage ? T.triageLine : '',
      href: s?.triage?.href ?? '/dashboard?view=home&tile=triage',
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {tiles.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className="flex min-h-[5.25rem] flex-col justify-between border border-border bg-surface px-3 py-2 transition-colors hover:border-text-sub focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span className="text-[11px] font-semibold uppercase tracking-wider text-text-sub">{t.label}</span>
          <span className="text-xl font-semibold tabular-nums text-text-main">
            {t.value ?? (summary || failed ? QUEST_COPY.empty.summaryPart : ' ')}
          </span>
          <span className="truncate text-xs text-text-sub">{t.line}</span>
        </Link>
      ))}
    </div>
  );
}

function CalendarCorner({ summary, failed, now, tz }: { summary: QuestSummary | undefined; failed: boolean; now: Date; tz: string }) {
  const lines = calendarLines(summary?.calendar, now).filter((l) => l.when !== 'past');
  const free = summary?.free_minutes;
  return (
    <section className="flex min-h-[5.25rem] flex-col border border-border bg-surface px-3 py-2" aria-label={C.calendar.title}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-sub">
          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
          {C.calendar.title}
        </span>
        {typeof free === 'number' ? <span className="text-xs text-text-sub">{C.calendar.free(free)}</span> : null}
      </div>
      {summary?.calendar === null || (!summary && failed) ? (
        <p className="mt-1 text-sm text-text-sub">{QUEST_COPY.empty.summaryPart}</p>
      ) : lines.length === 0 ? (
        <p className="mt-1 text-sm text-text-sub">{summary ? C.calendar.none : ' '}</p>
      ) : (
        <ul className="mt-1 flex max-h-[7.5rem] flex-col gap-1 overflow-y-auto">
          {lines.map(({ event, when }) => (
            <li key={event.id} className="flex items-center gap-2 text-sm">
              <span className={cn('w-16 shrink-0 tabular-nums', when === 'now' ? 'font-semibold text-text-main' : 'text-text-sub')}>
                {event.all_day ? C.calendar.allDay : when === 'now' ? C.calendar.now : formatClock(event.starts_at, tz)}
              </span>
              <span className="min-w-0 flex-1 truncate text-text-main">{event.title}</span>
              {event.meet_url ? (
                <a
                  href={event.meet_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 border border-border px-2 py-0.5 text-xs font-medium text-text-main hover:bg-surface-alt"
                >
                  <Video className="h-3.5 w-3.5" aria-hidden="true" />
                  {C.calendar.join}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DeckCard({ card, ctl, finishers }: { card: QuestCard; ctl: QuestController; finishers: QuestFlourishEntry[] }) {
  const acts = splitActions(card.actions);
  const names = cardNames(card);
  const finished = card.state === 'finished';
  const emergency = card.slot === 'emergency';
  const busy = ctl.busyId === card.id;
  const finisher = finished ? finisherEntryFor(card, finishers) : null;
  const tap = (a: QuestAction) => void ctl.run(card, a);

  return (
    <article
      className={cn(
        'relative flex h-[20.5rem] flex-col gap-2 overflow-hidden border p-3 text-text-main',
        emergency ? 'border-error bg-error/10' : 'border-border bg-surface',
        card.slot === 'later' && 'bg-surface-alt',
        busy && 'opacity-70',
      )}
      aria-busy={busy || undefined}
      data-slot={card.slot}
    >
      <div className={cn('flex min-h-0 flex-1 flex-col gap-2 overflow-hidden *:shrink-0', finished && 'opacity-35')}>
        <div className="flex items-start gap-2.5">
          <QuestPicture picture={card.picture} className="h-10 w-10" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-text-sub" title={names.join(' · ')}>
              {names.length ? names.join(' · ') : ' '}
            </p>
            <p className={cn('text-[11px] font-semibold uppercase tracking-wider', emergency ? 'text-error' : 'text-text-sub')}>
              {emergency ? (
                <span className="inline-flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {C.emergency}
                </span>
              ) : finished ? (
                C.finished
              ) : card.slot === 'later' ? (
                C.later
              ) : (
                C.askKind[card.ask_kind]
              )}
            </p>
          </div>
        </div>
        <h2 className="line-clamp-2 text-base font-semibold leading-snug">{card.title}</h2>
        {card.reason ? <p className="line-clamp-2 text-sm text-text-sub">{card.reason}</p> : null}
        <p className="flex flex-wrap items-center gap-x-3 text-xs text-text-sub">
          <span>{card.size_words}</span>
          {emergency || finished || card.slot === 'later' ? <span>{C.askKind[card.ask_kind]}</span> : null}
          {card.due ? <span>{C.due(formatDue(card.due))}</span> : null}
          {card.talk_requested ? (
            <span className="inline-flex items-center gap-1">
              <MessageCircle className="h-3 w-3" aria-hidden="true" />
              {C.talkRequested}
            </span>
          ) : null}
        </p>
        <div className="mt-auto flex gap-3 overflow-x-auto whitespace-nowrap text-xs">
          {card.links.map((l) => (
            <QuestLinkAnchor key={l.href} link={l} className="text-text-main underline decoration-text-sub/40 underline-offset-2 hover:decoration-text-main" />
          ))}
        </div>
      </div>

      {finished ? (
        <>
          <FinisherOverlay entry={finisher} />
          {acts.undo ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => tap(acts.undo as QuestAction)}
              className="relative self-start border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-alt"
            >
              {acts.undo.label}
            </button>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div className="flex max-h-[4.9rem] flex-wrap gap-1.5 overflow-y-auto">
            {acts.emergency.map((a) => (
              <DeckButton key={a.id} action={a} card={card} onTap={tap} busy={busy} tone={a.id === 'handled' ? 'danger' : 'outline'} />
            ))}
            {acts.primary.map((a, i) => (
              <DeckButton key={`${a.id}-${a.option_id ?? i}`} action={a} card={card} onTap={tap} busy={busy} tone={i === 0 && !emergency ? 'solid' : 'outline'} />
            ))}
          </div>
          <div className="flex gap-3 overflow-x-auto whitespace-nowrap text-xs">
            {acts.quiet.map((a) => (
              <button key={a.id} type="button" disabled={busy} onClick={() => tap(a)} className="py-1 font-medium text-text-sub hover:text-text-main disabled:opacity-50">
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

function DeckButton({
  action,
  card,
  onTap,
  busy,
  tone,
}: {
  action: QuestAction;
  card: QuestCard;
  onTap: (a: QuestAction) => void;
  busy: boolean;
  tone: 'solid' | 'outline' | 'danger';
}) {
  const cls = cn(
    'inline-flex h-9 shrink-0 items-center px-3 text-sm font-medium transition-colors disabled:opacity-50',
    tone === 'solid' && 'bg-text-main text-surface hover:opacity-90',
    tone === 'outline' && 'border border-border bg-surface text-text-main hover:bg-surface-alt',
    tone === 'danger' && 'bg-red-600 text-white hover:bg-red-700',
  );
  if (action.id === 'open') {
    const link = card.links.find((l) => l.href === action.href) ?? (action.href ? { label: action.label, href: action.href } : null);
    return link ? <QuestLinkAnchor link={link} className={cls}>{action.label}</QuestLinkAnchor> : null;
  }
  return (
    <button type="button" disabled={busy} onClick={() => onTap(action)} className={cls}>
      {action.label}
    </button>
  );
}
