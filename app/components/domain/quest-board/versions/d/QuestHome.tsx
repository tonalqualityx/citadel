'use client';

import Link from 'next/link';
import { AlertTriangle, MessageCircle, Video } from 'lucide-react';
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
 * Version d, The Ledger (task e9886593). One numbered column, read top to bottom like a list he wrote himself: each card a
 * full-width row of the same height with the number, the words and the buttons on one line. The numbers sit in a quiet
 * line at the top and the day's meetings run down the side as an agenda. A finished row is stamped across, like a ledger
 * line marked paid.
 */

const C = QUEST_SCREEN_COPY;

export function QuestHome() {
  const { board, summary, finishers, ctl, now } = useQuestScreen();
  const data = board.data;
  const tz = data?.timezone ?? 'America/New_York';
  const tally = boardTally(data);

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]" data-quest-version="d">
      <div className="flex min-w-0 flex-col gap-4">
        <header className="flex flex-col gap-3 border-b border-border pb-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-3xl font-light tracking-tight text-text-main">{data ? C.progress(tally.done, tally.total) : ' '}</h1>
            {data && tally.total > 0 ? <TallyMarks done={tally.done} total={tally.total} /> : null}
          </div>
          <StatLine summary={summary.data} failed={summary.isError} />
        </header>

        <div className="lg:hidden">
          <Agenda summary={summary.data} failed={summary.isError} now={now} tz={tz} compact />
        </div>

        {board.isLoading ? (
          <div className="flex min-h-[30vh] items-center justify-center">
            <Spinner size="lg" />
          </div>
        ) : board.isError || !data ? (
          <div className="border border-border bg-surface p-6 text-text-main">
            <p>{C.loadFailed}</p>
            <button type="button" className="mt-2 text-sm font-medium underline" onClick={() => void board.refetch()}>
              {C.retry}
            </button>
          </div>
        ) : data.items.length === 0 ? (
          <p className="py-10 text-center text-text-sub">{QUEST_COPY.empty.board}</p>
        ) : (
          <>
            {data.cleared_at ? <p className="border border-success bg-success/10 px-4 py-2 font-medium text-text-main">{QUEST_COPY.empty.cleared}</p> : null}
            <ol className="flex flex-col border-t border-border">
              {data.items.map((card, i) => (
                <li key={card.id}>
                  <LedgerRow card={card} index={i + 1} ctl={ctl} finishers={finishers} />
                </li>
              ))}
            </ol>
          </>
        )}
      </div>

      <aside className="hidden lg:block">
        <div className="sticky top-4">
          <Agenda summary={summary.data} failed={summary.isError} now={now} tz={tz} />
        </div>
      </aside>
      <QuestOverlays ctl={ctl} />
    </div>
  );
}

/** Tally marks, five to a gate, one per card; finished ones drawn in ink, open ones faint. */
function TallyMarks({ done, total }: { done: number; total: number }) {
  const shown = Math.min(total, 40);
  const groups = Math.ceil(shown / 5);
  return (
    <svg width={groups * 30} height="22" viewBox={`0 0 ${groups * 30} 22`} role="img" aria-label={C.progress(done, total)} className="text-text-main">
      {Array.from({ length: shown }, (_, i) => {
        const g = Math.floor(i / 5);
        const k = i % 5;
        const x0 = g * 30 + 2;
        const on = i < done;
        const props = { stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, opacity: on ? 1 : 0.22 };
        return k < 4 ? <line key={i} x1={x0 + k * 5} y1={3} x2={x0 + k * 5} y2={19} {...props} /> : <line key={i} x1={x0 - 2} y1={16} x2={x0 + 19} y2={6} {...props} />;
      })}
    </svg>
  );
}

function StatLine({ summary, failed }: { summary: QuestSummary | undefined; failed: boolean }) {
  const T = C.tiles;
  const s = summary;
  const empty = s || failed ? QUEST_COPY.empty.summaryPart : ' ';
  const stats = [
    { key: 'money', label: T.money, value: s?.money ? formatMoney(s.money.total_owed) : empty, line: s?.money ? T.moneyLine(s.money.count) : '', href: '/billing' },
    { key: 'pipeline', label: T.pipeline, value: s?.pipeline ? String(s.pipeline.open_count) : empty, line: s?.pipeline ? T.pipelineLine(s.pipeline.by_status.lead + s.pipeline.by_status.meeting, s.pipeline.by_status.proposal, s.pipeline.by_status.contract) : '', href: '/deals' },
    { key: 'projects', label: T.projects, value: s?.projects ? String(s.projects.in_progress) : empty, line: s?.projects ? T.projectsLine(s.projects.queue, s.projects.suspended) : '', href: '/projects' },
    { key: 'triage', label: T.triage, value: s?.triage ? String(s.triage.count) : empty, line: s?.triage ? T.triageLine : '', href: s?.triage?.href ?? '/dashboard?view=home&tile=triage' },
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
      {stats.map((t) => (
        <Link key={t.key} href={t.href} className="group min-w-0">
          <dt className="text-xs text-text-sub">{t.label}</dt>
          <dd className="text-lg font-medium tabular-nums text-text-main group-hover:underline">{t.value}</dd>
          <dd className="truncate text-xs text-text-sub">{t.line}</dd>
        </Link>
      ))}
    </dl>
  );
}

function Agenda({ summary, failed, now, tz, compact = false }: { summary: QuestSummary | undefined; failed: boolean; now: Date; tz: string; compact?: boolean }) {
  const lines = calendarLines(summary?.calendar, now);
  const shown = compact ? lines.filter((l) => l.when !== 'past') : lines;
  return (
    <section aria-label={C.calendar.title} className={cn('border-border', compact ? 'border-y py-2' : 'border-l pl-4')}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-text-main">{C.calendar.title}</h2>
        {typeof summary?.free_minutes === 'number' ? <span className="text-xs text-text-sub">{C.calendar.free(summary.free_minutes)}</span> : null}
      </div>
      {summary?.calendar === null || (!summary && failed) ? (
        <p className="mt-1 text-sm text-text-sub">{QUEST_COPY.empty.summaryPart}</p>
      ) : shown.length === 0 ? (
        <p className="mt-1 text-sm text-text-sub">{summary ? C.calendar.none : ' '}</p>
      ) : (
        <ol className={cn('mt-2 flex gap-2', compact ? 'flex-row overflow-x-auto' : 'flex-col')}>
          {shown.map(({ event, when }) => (
            <li
              key={event.id}
              className={cn(
                'flex shrink-0 flex-col gap-0.5 border-t border-border pt-1.5',
                compact && 'min-w-[11rem] max-w-[14rem]',
                when === 'past' && 'opacity-50',
              )}
            >
              <span className={cn('text-xs tabular-nums', when === 'now' || when === 'next' ? 'font-semibold text-text-main' : 'text-text-sub')}>
                {event.all_day ? C.calendar.allDay : when === 'now' ? C.calendar.now : C.calendar.span(formatClock(event.starts_at, tz), formatClock(event.ends_at, tz))}
              </span>
              <span className="line-clamp-2 text-sm text-text-main">{event.title}</span>
              {event.meet_url ? (
                <a href={event.meet_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-text-main underline underline-offset-2">
                  <Video className="h-3.5 w-3.5" aria-hidden="true" />
                  {C.calendar.join}
                </a>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function LedgerRow({ card, index, ctl, finishers }: { card: QuestCard; index: number; ctl: QuestController; finishers: QuestFlourishEntry[] }) {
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
        'relative grid h-[19.5rem] grid-cols-[2.25rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 overflow-hidden border-b px-1 py-3 text-text-main md:h-[12rem] md:grid-cols-[2.75rem_3rem_minmax(0,1fr)_minmax(14rem,19rem)] md:grid-rows-1 md:gap-x-4',
        emergency ? 'border border-error bg-error/10' : 'border-border',
        card.slot === 'later' && 'bg-surface-alt',
        busy && 'opacity-70',
      )}
      aria-busy={busy || undefined}
      data-slot={card.slot}
    >
      <span className={cn('pt-0.5 text-right text-2xl font-light tabular-nums md:text-3xl', emergency ? 'text-error' : 'text-text-sub', finished && 'opacity-35')}>{index}</span>
      <QuestPicture picture={card.picture} className={cn('hidden h-12 w-12 md:flex', finished && 'opacity-35')} />
      <div className={cn('flex min-h-0 min-w-0 flex-col gap-1 overflow-hidden *:shrink-0', finished && 'opacity-35')}>
        <p className="flex min-w-0 items-center gap-2 text-xs text-text-sub">
          <QuestPicture picture={card.picture} className="h-5 w-5 md:hidden" />
          <span className={cn('shrink-0 font-semibold uppercase tracking-wider', emergency && 'inline-flex items-center gap-1 text-error')}>
            {emergency ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            {emergency ? C.emergency : finished ? C.finished : card.slot === 'later' ? C.later : C.askKind[card.ask_kind]}
          </span>
          <span className="truncate" title={names.join(' · ')}>
            {names.join(' · ')}
          </span>
        </p>
        <h2 className={cn('line-clamp-2 text-base font-medium leading-snug md:text-lg', finished && 'line-through decoration-2')}>{card.title}</h2>
        {card.reason ? <p className="line-clamp-2 text-sm text-text-sub">{card.reason}</p> : null}
        <p className="flex flex-wrap gap-x-3 text-xs text-text-sub">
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
        <div className="flex gap-3 overflow-x-auto whitespace-nowrap text-xs">
          {card.links.map((l) => (
            <QuestLinkAnchor key={l.href} link={l} className="text-text-main underline decoration-text-sub/40 underline-offset-2 hover:decoration-text-main" />
          ))}
        </div>
      </div>
      <div className="col-start-2 flex min-w-0 flex-col justify-end gap-1.5 md:col-start-auto md:justify-center">
        {finished ? (
          acts.undo ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => tap(acts.undo as QuestAction)}
              className="relative z-10 self-start border border-border bg-surface px-3 py-1.5 text-xs font-medium md:self-end"
            >
              {acts.undo.label}
            </button>
          ) : null
        ) : (
          <>
            <div className="flex max-h-[4.9rem] flex-wrap gap-1.5 overflow-y-auto md:justify-end">
              {acts.emergency.map((a) => (
                <LedgerButton key={a.id} action={a} card={card} onTap={tap} busy={busy} tone={a.id === 'handled' ? 'danger' : 'outline'} />
              ))}
              {acts.primary.map((a, i) => (
                <LedgerButton key={`${a.id}-${a.option_id ?? i}`} action={a} card={card} onTap={tap} busy={busy} tone={i === 0 && !emergency ? 'solid' : 'outline'} />
              ))}
            </div>
            <div className="flex gap-3 overflow-x-auto whitespace-nowrap text-xs md:justify-end">
              {acts.quiet.map((a) => (
                <button key={a.id} type="button" disabled={busy} onClick={() => tap(a)} className="py-1 text-text-sub hover:text-text-main hover:underline disabled:opacity-50">
                  {a.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {finished ? <FinisherOverlay entry={finisher} /> : null}
    </article>
  );
}

function LedgerButton({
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
    'inline-flex h-9 shrink-0 items-center px-3 text-sm transition-colors disabled:opacity-50',
    tone === 'solid' && 'bg-text-main font-medium text-surface hover:opacity-90',
    tone === 'outline' && 'border border-border bg-surface text-text-main hover:bg-surface-alt',
    tone === 'danger' && 'bg-red-600 font-medium text-white hover:bg-red-700',
  );
  if (action.id === 'open') {
    const link = card.links.find((l) => l.href === action.href) ?? (action.href ? { label: action.label, href: action.href } : null);
    return link ? (
      <QuestLinkAnchor link={link} className={cls}>
        {action.label}
      </QuestLinkAnchor>
    ) : null;
  }
  return (
    <button type="button" disabled={busy} onClick={() => onTap(action)} className={cls}>
      {action.label}
    </button>
  );
}
