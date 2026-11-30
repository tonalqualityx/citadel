'use client';

import Link from 'next/link';
import { CalendarDays, Flame, MessageCircle, Video } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { QUEST_COPY, QUEST_SCREEN_COPY } from '@/lib/quest-board/copy';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import type { QuestAction, QuestBattle, QuestCard, QuestSummary } from '@/lib/quest-board/types';
import { cn } from '@/lib/utils/cn';
import { FinisherOverlay } from '../../shared/FinisherOverlay';
import { QuestPicture } from '../../shared/QuestPicture';
import { QuestLinkAnchor } from '../../shared/QuestTextAsk';
import {
  battleLeft,
  battleShare,
  boardTally,
  calendarLines,
  cardNames,
  finisherEntryFor,
  formatClock,
  formatDue,
  formatMoneyShort,
  splitActions,
} from '../../shared/quest-screen-logic';
import type { QuestController } from '../../shared/use-quest-controller';
import { QuestOverlays, useQuestScreen } from '../../shared/use-quest-screen';

/**
 * Version b, The Ring (task e9886593). A dark, epic board: the battle bar leads, the work done pushing the shadow back
 * toward the fire, and the cards sit below as wide quest scrolls in two columns. The goal is the shared minutes scaled to
 * today's free time (spec 4.3); only the look is themed. Dark on purpose in every theme, with its own contrast-checked
 * colors, so the mood holds.
 */

const C = QUEST_SCREEN_COPY;
const R = C.battle.ring;
const SERIF = 'Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif';

// The Ring's palette. Text pairs reach 4.5:1 on the panel; gold on ground is 8:1.
const INK = {
  ground: '#12100c',
  panel: '#1c1914',
  line: '#3d3427',
  text: '#ede3cc',
  muted: '#b8ab8c',
  gold: '#d9b44a',
  ember: '#f06a4d',
  emberGround: '#341311',
  // A finished scroll turns to parchment, so every finisher's marks read on it, ink ones included.
  parchment: '#d6c69d',
};

export function QuestHome() {
  const { board, summary, finishers, ctl, now } = useQuestScreen();
  const data = board.data;
  const tz = data?.timezone ?? 'America/New_York';
  const tally = boardTally(data);

  return (
    <div className="-m-6 min-h-[calc(100dvh-4rem)]" style={{ background: INK.ground, color: INK.text }} data-quest-version="b">
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-5 px-3 py-5 sm:px-6">
        <BattleBar battle={data?.battle ?? null} />

        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <Standards summary={summary.data} failed={summary.isError} tally={data ? C.progress(tally.done, tally.total) : null} />
          <Councils summary={summary.data} failed={summary.isError} now={now} tz={tz} />
        </div>

        {board.isLoading ? (
          <div className="flex min-h-[30vh] items-center justify-center">
            <Spinner size="lg" />
          </div>
        ) : board.isError || !data ? (
          <div className="border p-6" style={{ borderColor: INK.line, background: INK.panel }}>
            <p>{C.loadFailed}</p>
            <button type="button" className="mt-2 text-sm underline" style={{ color: INK.gold }} onClick={() => void board.refetch()}>
              {C.retry}
            </button>
          </div>
        ) : data.items.length === 0 ? (
          <div className="border p-8 text-center" style={{ borderColor: INK.line, background: INK.panel, color: INK.muted }}>
            {QUEST_COPY.empty.board}
          </div>
        ) : (
          <ol className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {data.items.map((card) => (
              <li key={card.id}>
                <Scroll card={card} ctl={ctl} finishers={finishers} />
              </li>
            ))}
          </ol>
        )}
      </div>
      <QuestOverlays ctl={ctl} />
    </div>
  );
}

function BattleBar({ battle }: { battle: QuestBattle | null }) {
  const share = battleShare(battle);
  const pct = Math.round(share * 1000) / 10;
  const won = !!battle?.won;
  return (
    <section aria-label={R.title} className="border px-4 py-3" style={{ borderColor: INK.line, background: INK.panel }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-2xl sm:text-3xl" style={{ fontFamily: SERIF, color: INK.gold }}>
          {won ? R.won : R.title}
        </h1>
        {battle ? (
          <p className="text-sm tabular-nums" style={{ color: INK.muted }}>
            {R.progress(battle.done_minutes, battle.goal_minutes)}
          </p>
        ) : null}
      </div>
      <div
        className="relative mt-3 h-9 overflow-visible border"
        style={{ borderColor: '#5a4a2c', background: 'linear-gradient(90deg, #1a0d08 0%, #2c0f0a 55%, #4a140c 100%)' }}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={battle?.goal_minutes ?? 0}
        aria-valuenow={battle?.done_minutes ?? 0}
        aria-valuetext={battle ? R.progress(battle.done_minutes, battle.goal_minutes) : undefined}
      >
        <div
          className="absolute inset-y-0 left-0 motion-safe:transition-[width] motion-safe:duration-700"
          style={{ width: `${pct}%`, background: 'linear-gradient(90deg, #6e5414 0%, #b8902a 70%, #f2d27a 100%)' }}
        />
        <EyeOfShadow dim={share} />
        <span
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 motion-safe:transition-[left] motion-safe:duration-700"
          style={{ left: `${Math.min(97, Math.max(3, pct))}%` }}
          aria-hidden="true"
        >
          <RingGlyph won={won} />
        </span>
      </div>
      <p className="mt-2 text-sm" style={{ color: INK.muted }}>
        {battle ? (won ? ' ' : battle.free_minutes === null ? R.freeUnknown : R.left(battleLeft(battle))) : ' '}
      </p>
    </section>
  );
}

function RingGlyph({ won }: { won: boolean }) {
  return (
    <svg width="44" height="44" viewBox="0 0 44 44" focusable="false" style={{ filter: `drop-shadow(0 0 6px ${won ? '#ff7a2f' : '#f2d27a'})` }}>
      <circle cx="22" cy="22" r="14" fill="none" stroke={won ? '#ff9a3d' : '#f2d27a'} strokeWidth="6" />
      <circle cx="22" cy="22" r="14" fill="none" stroke="#fff6d8" strokeWidth="1.2" strokeDasharray="3 5" opacity="0.8" />
    </svg>
  );
}

/** The eye at the far end of the bar, dimming as the work pushes the shadow back. */
function EyeOfShadow({ dim }: { dim: number }) {
  return (
    <svg
      className="absolute right-1 top-1/2 -translate-y-1/2"
      width="46"
      height="26"
      viewBox="0 0 46 26"
      aria-hidden="true"
      focusable="false"
      style={{ opacity: Math.max(0.12, 1 - dim), filter: 'drop-shadow(0 0 5px #ff5a1f)' }}
    >
      <ellipse cx="23" cy="13" rx="21" ry="11" fill="#ff7a1f" />
      <ellipse cx="23" cy="13" rx="15" ry="8" fill="#ffb03a" />
      <ellipse cx="23" cy="13" rx="2.6" ry="9" fill="#120804" />
    </svg>
  );
}

function Standards({ summary, failed, tally }: { summary: QuestSummary | undefined; failed: boolean; tally: string | null }) {
  const T = C.tiles;
  const s = summary;
  const empty = s || failed ? QUEST_COPY.empty.summaryPart : ' ';
  const items = [
    { key: 'money', label: T.money, value: s?.money ? formatMoneyShort(s.money.total_owed) : empty, line: s?.money ? T.moneyLine(s.money.count) : '', href: '/billing' },
    { key: 'pipeline', label: T.pipeline, value: s?.pipeline ? String(s.pipeline.open_count) : empty, line: s?.pipeline ? T.pipelineLine(s.pipeline.by_status.lead + s.pipeline.by_status.meeting, s.pipeline.by_status.proposal, s.pipeline.by_status.contract) : '', href: '/deals' },
    { key: 'projects', label: T.projects, value: s?.projects ? String(s.projects.in_progress) : empty, line: s?.projects ? T.projectsLine(s.projects.queue, s.projects.suspended) : '', href: '/projects' },
    { key: 'triage', label: T.triage, value: s?.triage ? String(s.triage.count) : empty, line: s?.triage ? T.triageLine : '', href: s?.triage?.href ?? '/dashboard?view=home&tile=triage' },
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {items.map((t) => (
          <Link key={t.key} href={t.href} className="flex flex-col border px-3 py-2 hover:brightness-125" style={{ borderColor: INK.line, background: INK.panel }}>
            <span className="text-[11px] uppercase tracking-[0.18em]" style={{ color: INK.muted }}>
              {t.label}
            </span>
            <span className="text-2xl tabular-nums" style={{ fontFamily: SERIF, color: INK.gold }}>
              {t.value}
            </span>
            <span className="truncate text-xs" style={{ color: INK.muted }}>
              {t.line}
            </span>
          </Link>
        ))}
      </div>
      {tally ? (
        <p className="text-sm" style={{ color: INK.muted }}>
          {tally}
        </p>
      ) : null}
    </div>
  );
}

function Councils({ summary, failed, now, tz }: { summary: QuestSummary | undefined; failed: boolean; now: Date; tz: string }) {
  const lines = calendarLines(summary?.calendar, now).filter((l) => l.when !== 'past');
  return (
    <section className="border px-3 py-2" style={{ borderColor: INK.line, background: INK.panel }} aria-label={C.calendar.title}>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em]" style={{ color: INK.muted }}>
          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
          {C.calendar.title}
        </span>
        {typeof summary?.free_minutes === 'number' ? (
          <span className="text-xs" style={{ color: INK.muted }}>
            {C.calendar.free(summary.free_minutes)}
          </span>
        ) : null}
      </div>
      {summary?.calendar === null || (!summary && failed) ? (
        <p className="mt-1 text-sm" style={{ color: INK.muted }}>{QUEST_COPY.empty.summaryPart}</p>
      ) : lines.length === 0 ? (
        <p className="mt-1 text-sm" style={{ color: INK.muted }}>{summary ? C.calendar.none : ' '}</p>
      ) : (
        <ul className="mt-1 flex max-h-[7.5rem] flex-col gap-1 overflow-y-auto">
          {lines.map(({ event, when }) => (
            <li key={event.id} className="flex items-center gap-2 text-sm">
              <span className="w-16 shrink-0 tabular-nums" style={{ color: when === 'now' ? INK.gold : INK.muted }}>
                {event.all_day ? C.calendar.allDay : when === 'now' ? C.calendar.now : formatClock(event.starts_at, tz)}
              </span>
              <span className="min-w-0 flex-1 truncate">{event.title}</span>
              {event.meet_url ? (
                <a href={event.meet_url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 border px-2 py-0.5 text-xs" style={{ borderColor: INK.gold, color: INK.gold }}>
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

function Scroll({ card, ctl, finishers }: { card: QuestCard; ctl: QuestController; finishers: QuestFlourishEntry[] }) {
  const acts = splitActions(card.actions);
  const names = cardNames(card);
  const finished = card.state === 'finished';
  const emergency = card.slot === 'emergency';
  const busy = ctl.busyId === card.id;
  const finisher = finished ? finisherEntryFor(card, finishers) : null;
  const tap = (a: QuestAction) => void ctl.run(card, a);

  return (
    <article
      className={cn('relative flex h-[23rem] gap-3 overflow-hidden border p-3 sm:h-[17rem] sm:gap-4 sm:p-4', busy && 'opacity-70')}
      style={{
        borderColor: emergency ? INK.ember : INK.line,
        background: finished ? INK.parchment : emergency ? INK.emberGround : card.slot === 'later' ? '#171410' : INK.panel,
      }}
      aria-busy={busy || undefined}
      data-slot={card.slot}
    >
      <div className={cn('flex min-w-0 flex-1 gap-3 sm:gap-4', finished && 'opacity-25 grayscale')}>
        <QuestPicture picture={card.picture} ground="dark" className="h-14 w-14 text-[#ede3cc] sm:h-20 sm:w-20" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden *:shrink-0">
          <p className="truncate text-xs" style={{ color: INK.muted }} title={names.join(' · ')}>
            {names.length ? names.join(' · ') : ' '}
          </p>
          <p className="flex items-center gap-1 text-[11px] uppercase tracking-[0.18em]" style={{ color: emergency ? INK.ember : INK.gold }}>
            {emergency ? <Flame className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            {emergency ? C.emergency : finished ? C.finished : card.slot === 'later' ? C.later : C.askKind[card.ask_kind]}
          </p>
          <h2 className="line-clamp-2 text-lg leading-snug" style={{ fontFamily: SERIF }}>
            {card.title}
          </h2>
          {card.reason ? (
            <p className="line-clamp-2 text-sm" style={{ color: INK.muted }}>
              {card.reason}
            </p>
          ) : null}
          <p className="flex flex-wrap gap-x-3 text-xs" style={{ color: INK.muted }}>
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
              <QuestLinkAnchor key={l.href} link={l} className="underline underline-offset-2" style={{ color: INK.text }} />
            ))}
          </div>
          </div>
          {finished ? null : (
            <div className="flex shrink-0 flex-col gap-1.5">
              <div className="flex max-h-[4.9rem] flex-wrap gap-1.5 overflow-y-auto">
                {acts.emergency.map((a) => (
                  <RingButton key={a.id} action={a} card={card} onTap={tap} busy={busy} tone={a.id === 'handled' ? 'ember' : 'line'} />
                ))}
                {acts.primary.map((a, i) => (
                  <RingButton key={`${a.id}-${a.option_id ?? i}`} action={a} card={card} onTap={tap} busy={busy} tone={i === 0 && !emergency ? 'gold' : 'line'} />
                ))}
              </div>
              <div className="flex gap-3 overflow-x-auto whitespace-nowrap text-xs">
                {acts.quiet.map((a) => (
                  <button key={a.id} type="button" disabled={busy} onClick={() => tap(a)} className="py-1 hover:underline disabled:opacity-50" style={{ color: INK.muted }}>
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
          )}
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
              className="absolute bottom-3 left-3 border px-3 py-1.5 text-xs"
              style={{ borderColor: INK.gold, color: INK.gold, background: INK.panel }}
            >
              {acts.undo.label}
            </button>
          ) : null}
        </>
      ) : null}
    </article>
  );
}

function RingButton({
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
  tone: 'gold' | 'line' | 'ember';
}) {
  const style =
    tone === 'gold'
      ? { background: INK.gold, color: '#1a1408', borderColor: INK.gold }
      : tone === 'ember'
        ? { background: '#c2381f', color: '#ffffff', borderColor: '#c2381f' }
        : { background: 'transparent', color: INK.text, borderColor: '#6b5a3a' };
  const cls = 'inline-flex h-9 shrink-0 items-center border px-3 text-sm font-medium hover:brightness-110 disabled:opacity-50';
  if (action.id === 'open') {
    const link = card.links.find((l) => l.href === action.href) ?? (action.href ? { label: action.label, href: action.href } : null);
    return link ? (
      <QuestLinkAnchor link={link} className={cls} style={style}>
        {action.label}
      </QuestLinkAnchor>
    ) : null;
  }
  return (
    <button type="button" disabled={busy} onClick={() => onTap(action)} className={cls} style={style}>
      {action.label}
    </button>
  );
}
