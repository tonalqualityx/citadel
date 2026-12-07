'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, MessageCircle, Video } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { QUEST_COPY, QUEST_SCREEN_COPY } from '@/lib/quest-board/copy';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import type { QuestAction, QuestBattle, QuestBoardResponse, QuestCard, QuestSection, QuestSummary } from '@/lib/quest-board/types';
import { cn } from '@/lib/utils/cn';
import { FinisherOverlay } from './shared/FinisherOverlay';
import { FONT_STACK } from './shared/marks';
import { QuestPicture } from './shared/QuestPicture';
import { QuestLinkAnchor } from './shared/QuestTextAsk';
import {
  battleLeft,
  battleShare,
  calendarLines,
  cardNames,
  finisherEntryFor,
  formatClock,
  formatDue,
  formatMoneyShort,
  splitActions,
} from './shared/quest-screen-logic';
import type { QuestController } from './shared/use-quest-controller';
import { QuestOverlays, useQuestScreen } from './shared/use-quest-screen';

/**
 * Mike's home screen: The Arcade, the version he picked on 2026-11-29 (built as version c in task e9886593; made his home in
 * task 5a0a0348, spec 3.19). /dashboard renders it when his home_view is 'quest'. A fighting game screen: Reshi against the Backlog in two health bars, the round
 * timer showing today's free time, a combo counter for cards finished, and the board as a row of character select cards
 * that swipe on a phone. A numbered strip under the row shows the whole board at a glance and jumps to any card. Bold ink
 * outlines, square corners, loud type for labels and plain type for the words he reads.
 *
 * When the morning run placed today's cards (priority-rework spec 8.6; task 67eb8b4b), the board comes with `sections`: the
 * run's groups (Needs you now, Today, Quick ones, the same groups and order as the 5am message), each a headed row, and the
 * closing line from the run's counts under them. Card numbers run across the sections so the strip still matches.
 */

const C = QUEST_SCREEN_COPY;
const A = C.battle.arcade;
const PUNCH = FONT_STACK.impact;

export function QuestHome() {
  const { board, summary, finishers, ctl, now } = useQuestScreen();
  const data = board.data;
  const tz = data?.timezone ?? 'America/New_York';
  const rowRef = useRef<HTMLOListElement>(null);
  const areaRef = useRef<HTMLElement>(null);

  const jump = (id: string) => {
    const el = areaRef.current?.querySelector<HTMLElement>(`[data-card-id="${id}"]`);
    el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  };
  const nudge = (dir: 1 | -1) => {
    const row = rowRef.current;
    if (row) row.scrollBy({ left: dir * Math.max(280, row.clientWidth * 0.8), behavior: 'smooth' });
  };

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4" data-quest-version="c">
      <Hud battle={data?.battle ?? null} board={data ?? null} free={summary.data?.free_minutes ?? null} />

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Scores summary={summary.data} failed={summary.isError} />
        <NextUp summary={summary.data} failed={summary.isError} now={now} tz={tz} />
      </div>

      {board.isLoading ? (
        <div className="flex min-h-[30vh] items-center justify-center">
          <Spinner size="lg" />
        </div>
      ) : board.isError || !data ? (
        <div className="border-2 border-text-main bg-surface p-6 text-text-main">
          <p>{C.loadFailed}</p>
          <button type="button" className="mt-2 text-sm font-bold underline" onClick={() => void board.refetch()}>
            {C.retry}
          </button>
        </div>
      ) : data.items.length === 0 ? (
        <div className="border-2 border-text-main bg-surface p-8 text-center text-text-sub">{QUEST_COPY.empty.board}</div>
      ) : data.sections?.length ? (
        <section ref={areaRef} className="flex flex-col gap-4" aria-label={C.nav.board} data-quest-sections="">
          {data.sections.map((sec) => (
            <GroupRow key={sec.key} section={sec} items={data.items} ctl={ctl} finishers={finishers} />
          ))}
          {data.closing ? <p className="text-sm text-text-sub">{data.closing}</p> : null}
          <RosterStrip items={data.items} onJump={jump} />
        </section>
      ) : (
        <section ref={areaRef} className="flex flex-col gap-3">
          <div>
            <ol ref={rowRef} className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 pt-1" aria-label={C.nav.board}>
              {data.items.map((card, i) => (
                <li key={card.id} data-card-id={card.id} className="snap-center">
                  <SelectCard card={card} index={i + 1} ctl={ctl} finishers={finishers} />
                </li>
              ))}
            </ol>
          </div>
          <div className="flex items-start justify-between gap-3">
            <RosterStrip items={data.items} onJump={jump} />
            <div className="hidden shrink-0 gap-1.5 md:flex">
              <button type="button" aria-label={C.nav.back} onClick={() => nudge(-1)} className="flex h-9 w-9 items-center justify-center border-2 border-text-main bg-surface text-text-main">
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button type="button" aria-label={C.nav.forward} onClick={() => nudge(1)} className="flex h-9 w-9 items-center justify-center border-2 border-text-main bg-surface text-text-main">
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      )}
      <QuestOverlays ctl={ctl} items={data?.items ?? []} />
    </div>
  );
}

/** One group of the morning run as a headed row of cards (spec priority-rework 8.6). */
function GroupRow({ section, items, ctl, finishers }: { section: QuestSection; items: QuestCard[]; ctl: QuestController; finishers: QuestFlourishEntry[] }) {
  const rowRef = useRef<HTMLOListElement>(null);
  const byId = new Map(items.map((c, i) => [c.id, { card: c, index: i + 1 }]));
  const cards = section.item_ids.flatMap((id) => {
    const hit = byId.get(id);
    return hit ? [hit] : [];
  });
  const headingId = `quest-group-${section.key}`;
  const nudge = (dir: 1 | -1) => {
    const row = rowRef.current;
    if (row) row.scrollBy({ left: dir * Math.max(280, row.clientWidth * 0.8), behavior: 'smooth' });
  };
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby={headingId} data-group={section.key} className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-3 border-b-2 border-text-main pb-1">
        <h2 id={headingId} className={cn('text-lg tracking-wide sm:text-xl', section.key === 'now' && 'text-red-600')} style={{ fontFamily: PUNCH }}>
          {section.label.toUpperCase()} <span className="text-text-sub">{cards.length}</span>
        </h2>
        {cards.length > 1 ? (
          <div className="hidden shrink-0 gap-1.5 md:flex">
            <button type="button" aria-label={`${C.nav.back}: ${section.label}`} onClick={() => nudge(-1)} className="flex h-8 w-8 items-center justify-center border-2 border-text-main bg-surface text-text-main">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" aria-label={`${C.nav.forward}: ${section.label}`} onClick={() => nudge(1)} className="flex h-8 w-8 items-center justify-center border-2 border-text-main bg-surface text-text-main">
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
      <ol ref={rowRef} className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 pt-1" aria-labelledby={headingId}>
        {cards.map(({ card, index }) => (
          <li key={card.id} data-card-id={card.id} className="snap-center">
            <SelectCard card={card} index={index} ctl={ctl} finishers={finishers} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function Hud({ battle, board, free }: { battle: QuestBattle | null; board: QuestBoardResponse | null; free: number | null }) {
  const share = battleShare(battle);
  const won = !!battle?.won;
  const combo = board?.counts.finished ?? 0;
  const freeHours = typeof (battle?.free_minutes ?? free) === 'number' ? Math.round(((battle?.free_minutes ?? free) as number) / 6) / 10 : null;
  return (
    <section className="relative border-2 border-text-main bg-surface px-3 py-3 text-text-main sm:px-4" aria-label={`${A.you} against ${A.foe}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm tracking-wide sm:text-lg" style={{ fontFamily: PUNCH }}>
            {A.you}
          </p>
          <HealthBar share={share} side="left" color="#16a34a" />
          <p className="mt-1 h-5 text-xs font-bold uppercase tracking-wide text-text-sub sm:text-sm" style={{ fontFamily: PUNCH }}>
            {combo > 0 ? A.combo(combo) : ' '}
          </p>
        </div>
        <div className="flex h-14 w-14 flex-col items-center justify-center border-2 border-text-main bg-text-main text-surface sm:h-16 sm:w-16">
          <span className="text-xl leading-none sm:text-2xl" style={{ fontFamily: PUNCH }}>
            {freeHours ?? '--'}
          </span>
          <span className="text-[10px] font-bold tracking-widest">{A.timer}</span>
        </div>
        <div className="min-w-0 text-right">
          <p className="truncate text-sm tracking-wide sm:text-lg" style={{ fontFamily: PUNCH }}>
            {A.foe}
          </p>
          <HealthBar share={1 - share} side="right" color="#dc2626" />
          <p className="mt-1 h-5 text-xs font-bold uppercase tracking-wide text-text-sub sm:text-sm" style={{ fontFamily: PUNCH }}>
            {battle ? (won ? A.won : A.left(battleLeft(battle))) : ' '}
          </p>
        </div>
      </div>
      {won ? (
        <span
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-12 text-6xl sm:text-7xl"
          style={{ fontFamily: PUNCH, color: '#dc2626', WebkitTextStroke: '2px #ffffff', textShadow: '0 3px 0 rgba(0,0,0,0.35)' }}
          aria-hidden="true"
        >
          {A.ko}
        </span>
      ) : null}
    </section>
  );
}

function HealthBar({ share, side, color }: { share: number; side: 'left' | 'right'; color: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, share)) * 1000) / 10;
  return (
    <div className="mt-1 h-5 -skew-x-12 border-2 border-text-main bg-surface-alt sm:h-6" role="img" aria-label={`${Math.round(pct)} percent`}>
      <div
        className={cn('h-full motion-safe:transition-[width] motion-safe:duration-700', side === 'right' && 'ml-auto')}
        style={{ width: `${pct}%`, background: `linear-gradient(180deg, ${color} 0%, ${color} 60%, rgba(0,0,0,0.25) 100%)` }}
      />
    </div>
  );
}

/** Where each top-row tile opens (task bf1c73f0): Owed to us the billing page, Sales pipeline the deals, Projects the projects,
 * Triage the home screen's Triage list, Content stalled the content pipeline screen filtered to stalled (task 9e87ba96), and the Today corner the home screen's day list with its calendar. */
export const TILE_HREFS = {
  money: '/billing',
  pipeline: '/deals',
  projects: '/projects',
  triage: '/dashboard?view=home&tile=triage',
  content: '/content?stalled=1',
  today: '/dashboard?view=home&tile=today',
} as const;

function Scores({ summary, failed }: { summary: QuestSummary | undefined; failed: boolean }) {
  const T = C.tiles;
  const s = summary;
  const empty = s || failed ? QUEST_COPY.empty.summaryPart : ' ';
  const scores = [
    { key: 'money', label: T.money, value: s?.money ? formatMoneyShort(s.money.total_owed) : empty, line: s?.money ? T.moneyLine(s.money.count) : '', href: TILE_HREFS.money },
    { key: 'pipeline', label: T.pipeline, value: s?.pipeline ? String(s.pipeline.open_count) : empty, line: s?.pipeline ? T.pipelineLine(s.pipeline.by_status.lead + s.pipeline.by_status.meeting, s.pipeline.by_status.proposal, s.pipeline.by_status.contract) : '', href: TILE_HREFS.pipeline },
    { key: 'projects', label: T.projects, value: s?.projects ? String(s.projects.in_progress) : empty, line: s?.projects ? T.projectsLine(s.projects.queue, s.projects.suspended) : '', href: TILE_HREFS.projects },
    { key: 'triage', label: T.triage, value: s?.triage ? String(s.triage.count) : empty, line: s?.triage ? T.triageLine : '', href: s?.triage?.href ?? TILE_HREFS.triage },
    // A zero shows as a quiet 0, never hidden, so the way to the content pipeline screen is always there (spec 6.3).
    { key: 'content', label: T.content, value: s?.content ? String(s.content.stalled) : empty, line: s?.content ? T.contentLine : '', href: s?.content?.href ?? TILE_HREFS.content },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
      {scores.map((t) => (
        <Link key={t.key} href={t.href} className="flex flex-col border-2 border-text-main bg-surface px-3 py-1.5 text-text-main shadow-[3px_3px_0_0_var(--text-primary)] hover:-translate-y-px">
          <span className="text-[11px] font-bold uppercase tracking-widest text-text-sub">{t.label}</span>
          <span className="text-2xl leading-tight tabular-nums" style={{ fontFamily: PUNCH }}>
            {t.value}
          </span>
          <span className="truncate text-xs text-text-sub">{t.line}</span>
        </Link>
      ))}
    </div>
  );
}

function NextUp({ summary, failed, now, tz }: { summary: QuestSummary | undefined; failed: boolean; now: Date; tz: string }) {
  const lines = calendarLines(summary?.calendar, now).filter((l) => l.when !== 'past');
  return (
    <section className="border-2 border-text-main bg-surface px-3 py-2 text-text-main shadow-[3px_3px_0_0_var(--text-primary)]" aria-label={C.calendar.title}>
      <Link href={TILE_HREFS.today} className="block text-sm tracking-wide hover:underline" style={{ fontFamily: PUNCH }}>
        {C.calendar.title.toUpperCase()}
        <ChevronRight className="ml-0.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
      </Link>
      {summary?.calendar === null || (!summary && failed) ? (
        <p className="text-sm text-text-sub">{QUEST_COPY.empty.summaryPart}</p>
      ) : lines.length === 0 ? (
        <p className="text-sm text-text-sub">{summary ? C.calendar.none : ' '}</p>
      ) : (
        <ul className="flex max-h-[6.5rem] flex-col gap-1 overflow-y-auto">
          {lines.map(({ event, when }) => (
            <li key={event.id} className="flex items-center gap-2 text-sm">
              <span className={cn('w-16 shrink-0 tabular-nums', when === 'now' || when === 'next' ? 'font-bold' : 'text-text-sub')}>
                {event.all_day ? C.calendar.allDay : when === 'now' ? C.calendar.now : formatClock(event.starts_at, tz)}
              </span>
              <span className="min-w-0 flex-1 truncate">{event.title}</span>
              {event.meet_url ? (
                <a href={event.meet_url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 border-2 border-text-main px-2 text-xs font-bold">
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

function SelectCard({ card, index, ctl, finishers }: { card: QuestCard; index: number; ctl: QuestController; finishers: QuestFlourishEntry[] }) {
  const acts = splitActions(card.actions);
  const names = cardNames(card);
  const finished = card.state === 'finished';
  const emergency = card.slot === 'emergency';
  const busy = ctl.busyId === card.id;
  const finisher = finished ? finisherEntryFor(card, finishers) : null;
  const tap = (a: QuestAction) => void ctl.run(card, a);
  // A question's options are whole answers, so they are drawn as full rows that wrap (task c7bf76df: Mike could not see them).
  const options = acts.primary.filter((a) => a.id === 'answer' && a.option_id);
  const others = acts.primary.filter((a) => !(a.id === 'answer' && a.option_id));
  const askLabel = C.askKind[card.ask_kind];
  const badge = emergency ? C.emergency : finished ? C.finished : card.slot === 'later' ? C.later : askLabel;

  return (
    <article
      className={cn(
        'relative flex h-[27rem] w-[17rem] flex-col overflow-hidden border-2 text-text-main',
        emergency ? 'border-error bg-error/10' : 'border-text-main bg-surface',
        card.slot === 'later' && 'bg-surface-alt',
        busy && 'opacity-70',
      )}
      aria-busy={busy || undefined}
      data-slot={card.slot}
    >
      <div className={cn('flex flex-1 flex-col overflow-hidden', finished && 'opacity-30')}>
        <div className="relative h-24 shrink-0 border-b-2 border-text-main">
          <QuestPicture picture={card.picture} className="h-full w-full" iconClassName="h-12 w-12" />
          <span className="absolute left-0 top-0 bg-text-main px-2 py-0.5 text-lg leading-tight text-surface" style={{ fontFamily: PUNCH }}>
            {index}
          </span>
          {badge ? (
            <span
              className={cn('absolute bottom-0 right-0 px-2 py-0.5 text-xs font-bold uppercase tracking-wide', emergency ? 'bg-red-600 text-white' : 'bg-surface text-text-main')}
            >
              {badge}
            </span>
          ) : null}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden p-3 *:shrink-0">
          <p className="truncate text-xs text-text-sub" title={names.join(' · ')}>
            {names.length ? names.join(' · ') : ' '}
          </p>
          <h2 className="line-clamp-3 text-base font-bold leading-snug">{card.title}</h2>
          {card.reason ? <p className="line-clamp-3 text-sm text-text-sub">{card.reason}</p> : null}
          <p className="flex flex-wrap gap-x-3 text-xs text-text-sub">
            <span>{card.size_words}</span>
            {(emergency || finished || card.slot === 'later') && askLabel ? <span>{askLabel}</span> : null}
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
              <QuestLinkAnchor key={l.href} link={l} className="font-semibold underline underline-offset-2" />
            ))}
          </div>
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
              className="relative m-3 self-start border-2 border-text-main bg-surface px-3 py-1 text-xs font-bold"
            >
              {acts.undo.label}
            </button>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col gap-1.5 border-t-2 border-text-main p-2">
          {options.length ? (
            <div className="flex max-h-[11rem] flex-col gap-1.5 overflow-y-auto" data-quest-options="">
              {acts.emergency.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {acts.emergency.map((a) => (
                    <ArcadeButton key={a.id} action={a} card={card} onTap={tap} busy={busy} tone={a.id === 'handled' ? 'red' : 'plain'} />
                  ))}
                </div>
              ) : null}
              {options.map((a) => (
                <OptionButton key={a.option_id} action={a} onTap={tap} busy={busy} />
              ))}
              {others.map((a, i) => (
                <ArcadeButton key={`${a.id}-${i}`} action={a} card={card} onTap={tap} busy={busy} tone="plain" />
              ))}
            </div>
          ) : (
            <div className="flex h-[4.4rem] flex-wrap content-start gap-1.5 overflow-y-auto">
              {acts.emergency.map((a) => (
                <ArcadeButton key={a.id} action={a} card={card} onTap={tap} busy={busy} tone={a.id === 'handled' ? 'red' : 'plain'} />
              ))}
              {acts.primary.map((a, i) => (
                <ArcadeButton key={`${a.id}-${a.option_id ?? i}`} action={a} card={card} onTap={tap} busy={busy} tone={i === 0 && !emergency ? 'ink' : 'plain'} />
              ))}
            </div>
          )}
          <div className="flex gap-3 overflow-x-auto whitespace-nowrap px-1 text-xs">
            <button type="button" onClick={() => ctl.openDetails(card)} className="py-1 font-bold text-text-main underline underline-offset-2">
              {C.details.open}
            </button>
            {acts.quiet.map((a) => (
              <button key={a.id} type="button" disabled={busy} onClick={() => tap(a)} className="py-1 font-bold text-text-sub hover:text-text-main disabled:opacity-50">
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

/** One answer to a question: the whole option as a row that wraps, the recommended one inked (task c7bf76df). */
function OptionButton({ action, onTap, busy }: { action: QuestAction; onTap: (a: QuestAction) => void; busy: boolean }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => onTap(action)}
      data-recommended={action.recommended ? '' : undefined}
      className={cn(
        'flex w-full shrink-0 items-start gap-2 border-2 px-2.5 py-1.5 text-left text-xs font-bold leading-snug active:translate-y-px disabled:opacity-50',
        action.recommended ? 'border-text-main bg-text-main text-surface' : 'border-text-main bg-surface text-text-main hover:bg-surface-alt',
      )}
    >
      <span className="min-w-0 flex-1">{action.label}</span>
      {action.recommended ? <span className="shrink-0 text-[10px] uppercase tracking-wide opacity-80">{C.details.recommended}</span> : null}
    </button>
  );
}

function ArcadeButton({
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
  tone: 'ink' | 'plain' | 'red';
}) {
  const cls = cn(
    'inline-flex h-8 shrink-0 items-center border-2 px-2.5 text-xs font-bold uppercase tracking-wide active:translate-y-px disabled:opacity-50',
    tone === 'ink' && 'border-text-main bg-text-main text-surface',
    tone === 'plain' && 'border-text-main bg-surface text-text-main hover:bg-surface-alt',
    tone === 'red' && 'border-red-700 bg-red-600 text-white',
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

/** The whole board at a glance: one numbered square per card, red for an emergency, struck for a finished one. */
function RosterStrip({ items, onJump }: { items: QuestCard[]; onJump: (id: string) => void }) {
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label={C.nav.jump}>
      {items.map((card, i) => {
        const finished = card.state === 'finished';
        const emergency = card.slot === 'emergency';
        return (
          <li key={card.id}>
            <button
              type="button"
              onClick={() => onJump(card.id)}
              title={card.title}
              aria-label={`${i + 1}. ${card.title}`}
              className={cn(
                'relative flex h-9 w-9 items-center justify-center border-2 text-sm',
                emergency ? 'border-red-700 bg-red-600 text-white' : finished ? 'border-text-main bg-surface-alt text-text-sub' : 'border-text-main bg-surface text-text-main',
                card.slot === 'later' && 'border-dashed',
              )}
              style={{ fontFamily: PUNCH }}
            >
              {i + 1}
              {finished ? (
                <svg className="absolute inset-0 h-full w-full" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
                  <line x1="6" y1="6" x2="30" y2="30" stroke="#dc2626" strokeWidth="3" />
                  <line x1="30" y1="6" x2="6" y2="30" stroke="#dc2626" strokeWidth="3" />
                </svg>
              ) : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
