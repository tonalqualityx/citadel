'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ExternalLink, Wrench } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/lib/hooks/use-auth';
import { useContentPipeline } from '@/lib/hooks/use-content-pipeline';
import {
  CONTENT_TYPES,
  PHASES,
  anyFilterOn,
  boardColumns,
  filterQuery,
  holderLine,
  readFilters,
  stalledLine,
  timeInStage,
  type BoardResponse,
  type Column,
  type ScreenFilters,
} from '@/lib/content-pipeline/screen';
import type { ContentPieceView } from '@/lib/content-pipeline/types';
import { cn } from '@/lib/utils/cn';

/**
 * The content pipeline screen (task 9e87ba96; spec implementation/plans/content-pipeline-screen.md, section 10): every piece
 * in production as a card, in columns by stage, stalled cards marked with how long and why. Read only. It never creates a
 * flow: a column for review shows only while a pipeline that has a review stage is in view, and no card carries an action
 * button of any kind; a card opens the record it came from.
 */
export function ContentPipelineScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isPmOrAdmin, isLoading: authLoading } = useAuth();
  const filters = React.useMemo(() => readFilters(searchParams ?? new URLSearchParams()), [searchParams]);
  const board = useContentPipeline(filters);

  const setFilters = (next: Partial<ScreenFilters>) => {
    const merged = { ...filters, ...next };
    // A stage of one pipeline means nothing once that pipeline is no longer chosen.
    if ('pipeline' in next && merged.stage.includes(':') && !merged.stage.startsWith(`${merged.pipeline}:`)) merged.stage = '';
    const qs = filterQuery(merged);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  if (!authLoading && !isPmOrAdmin) {
    return <EmptyState title="Content pipeline" description="This screen is for project managers and admins." />;
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold text-text-main">Content pipeline</h1>
        {board.data ? <Summary data={board.data} /> : null}
      </header>

      <Filters data={board.data} filters={filters} onChange={setFilters} />

      {board.isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : board.isError || !board.data ? (
        <EmptyState title="The board could not be read" description="Try again in a minute." />
      ) : (
        <Board data={board.data} filters={filters} />
      )}
    </div>
  );
}

function Summary({ data }: { data: BoardResponse }) {
  const { total, stalled } = data.counts;
  return (
    <p className="text-sm text-text-sub" data-testid="content-summary">
      {total} {total === 1 ? 'piece' : 'pieces'} in production, {stalled} stalled
    </p>
  );
}

function Filters({
  data,
  filters,
  onChange,
}: {
  data: BoardResponse | undefined;
  filters: ScreenFilters;
  onChange: (next: Partial<ScreenFilters>) => void;
}) {
  const pipelines = data?.pipelines ?? [];
  const chosen = pipelines.find((p) => p.key === filters.pipeline);
  const stageOptions = chosen
    ? chosen.stages.map((s) => ({ value: `${chosen.key}:${s.key}`, label: s.label }))
    : PHASES.map((p) => ({ value: p.key, label: p.label }));
  const holderOptions = [
    { value: 'system', label: 'The machine' },
    ...(data?.facets.holders ?? [])
      .filter((h) => h.kind === 'person' && h.user_id)
      .map((h) => ({ value: h.user_id as string, label: h.name })),
  ];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end" role="group" aria-label="Filters">
      <Select
        label="Client"
        placeholder="Every client"
        value={filters.client_id}
        onChange={(v) => onChange({ client_id: v })}
        options={(data?.facets.clients ?? []).map((c) => ({ value: c.id, label: c.name }))}
      />
      <Select
        label="Publication"
        placeholder="Every pipeline"
        value={filters.pipeline}
        onChange={(v) => onChange({ pipeline: v })}
        options={pipelines.map((p) => ({ value: p.key, label: p.label }))}
      />
      <Select
        label="Content type"
        placeholder="Every type"
        value={filters.type}
        onChange={(v) => onChange({ type: v })}
        options={CONTENT_TYPES.map((t) => ({ value: t.key, label: t.label }))}
      />
      <Select
        label="Stage"
        placeholder="Every stage"
        value={filters.stage}
        onChange={(v) => onChange({ stage: v })}
        options={stageOptions}
      />
      <Select
        label="Who holds it"
        placeholder="Anyone"
        value={filters.holder}
        onChange={(v) => onChange({ holder: v })}
        options={holderOptions}
      />
      <label className="flex h-10 items-center gap-2 text-sm text-text-main">
        <Checkbox checked={filters.stalled} onCheckedChange={(v) => onChange({ stalled: v })} aria-label="Stalled only" />
        Stalled only
      </label>
    </div>
  );
}

function Board({ data, filters }: { data: BoardResponse; filters: ScreenFilters }) {
  const columns = boardColumns(data.pipelines, filters, data.pieces);
  const now = new Date(data.generated_at);
  if (data.pieces.length === 0) {
    return (
      <EmptyState
        title={anyFilterOn(filters) ? 'Nothing matches these filters' : 'Nothing in production'}
        description={filters.stalled ? 'No piece is stalled right now.' : undefined}
      />
    );
  }
  return (
    <div className="flex gap-3 overflow-x-auto pb-2" data-testid="content-board">
      {columns.map((c) => (
        <BoardColumn key={c.key} column={c} now={now} />
      ))}
    </div>
  );
}

function BoardColumn({ column, now }: { column: Column; now: Date }) {
  return (
    <section
      className="flex w-72 shrink-0 flex-col gap-2 border border-border-warm bg-surface-alt p-2"
      aria-label={column.label}
      data-column={column.key}
    >
      <header className="px-1">
        <h2 className="text-sm font-semibold text-text-main">
          {column.label} <span className="font-normal text-text-sub">{column.pieces.length}</span>
        </h2>
        {column.approver ? <p className="text-xs text-text-sub">Approval belongs to {column.approver}</p> : null}
      </header>
      {column.pieces.map((p) => (
        <PieceCard key={p.ref} piece={p} now={now} />
      ))}
    </section>
  );
}

function PieceCard({ piece, now }: { piece: ContentPieceView; now: Date }) {
  const stalled = stalledLine(piece);
  const external = /^https?:\/\//.test(piece.links.open);
  const body = (
    <>
      <span className="block text-sm font-medium text-text-main">{piece.title}</span>
      <span className="block text-xs text-text-sub">
        {piece.publication}
        {piece.publication !== piece.pipeline_label ? `, ${piece.pipeline_label}` : ''}
      </span>
      <span className="mt-1 block text-xs text-text-main">{piece.stage.label}</span>
      <span className="block text-xs text-text-sub">{holderLine(piece)}</span>
      <span className="block text-xs text-text-sub">{timeInStage(piece, now)}</span>
    </>
  );
  return (
    <article
      className={cn('border p-2', stalled ? 'border-warning bg-warning/10' : 'border-border-warm bg-surface')}
      data-ref={piece.ref}
      data-stalled={stalled ? 'true' : undefined}
    >
      {external ? (
        <a href={piece.links.open} target="_blank" rel="noreferrer" className="block hover:underline">
          {body}
        </a>
      ) : (
        <Link href={piece.links.open} className="block hover:underline">
          {body}
        </Link>
      )}
      {stalled ? (
        <p className="mt-2 flex items-start gap-1 text-xs text-text-main" role="status">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
          <span>{stalled}</span>
        </p>
      ) : null}
      {piece.fault?.task_url ? (
        <a href={piece.fault.task_url} className="mt-1 flex items-center gap-1 text-xs text-text-sub hover:underline">
          <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
          Fix card: {piece.fault.task_title ?? 'open it'}
        </a>
      ) : null}
      {piece.links.live && piece.links.live !== piece.links.open ? (
        <a href={piece.links.live} target="_blank" rel="noreferrer" className="mt-1 flex items-center gap-1 text-xs text-text-sub hover:underline">
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          Live page
        </a>
      ) : null}
    </article>
  );
}
