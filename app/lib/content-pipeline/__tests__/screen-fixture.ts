import { pipelineSummaries } from '../board';
import type { BoardResponse } from '../screen';
import type { ContentPieceView } from '../types';

const NOW = '2026-12-02T12:00:00.000Z';

function piece(over: Partial<ContentPieceView> & Pick<ContentPieceView, 'ref' | 'pipeline' | 'stage'>): ContentPieceView {
  return {
    pipeline_label: over.pipeline === 'troubador' ? 'Troubador' : over.pipeline === 'knt' ? 'Kratom News Today' : 'Indelible monthly rules post',
    source: over.pipeline === 'troubador' ? 'troubador' : over.pipeline === 'knt' ? 'reported' : 'task_chain',
    client: { id: 'c-indelible', name: 'Indelible' },
    publication: 'Kratom News Today',
    site_id: null,
    content_type: over.pipeline === 'troubador' ? 'article' : over.pipeline === 'knt' ? 'news_briefing' : 'monthly_post',
    title: over.ref,
    holder: { kind: 'system', name: 'KNT daily run', user_id: null, approver: null },
    stage_started_at: '2026-12-02T10:00:00.000Z',
    due_at: null,
    limit_minutes: 60,
    stalled: null,
    fault: null,
    links: { open: '/troubador', live: null },
    updated_at: NOW,
    ...over,
  };
}

export const PIECES: ContentPieceView[] = [
  piece({
    ref: 'troubador:article:a1',
    pipeline: 'troubador',
    title: 'Why kava bars grow',
    client: { id: 'c-hb', name: 'Herbal Dream' },
    publication: 'Herbal Dream',
    stage: { key: 'in_review', label: 'In review', phase: 'review', index: 6 },
    holder: { kind: 'person', name: 'Sabeen', user_id: 'u-sabeen', approver: 'Editor Sabeen, or the client on the portal' },
    links: { open: '/troubador/runs/r1', live: null },
  }),
  piece({
    ref: 'troubador:article:a2',
    pipeline: 'troubador',
    title: 'Approved and waiting',
    client: { id: 'c-hb', name: 'Herbal Dream' },
    publication: 'Herbal Dream',
    stage: { key: 'approved', label: 'Approved', phase: 'approved', index: 8 },
    holder: { kind: 'system', name: 'Troubador worker and publish driver', user_id: null, approver: null },
    stage_started_at: '2026-11-01T10:00:00.000Z',
    stalled: { since: '2026-11-02T10:00:00.000Z', for_minutes: 3 * 24 * 60, kind: 'system', reason: 'No progress from Troubador worker and publish driver for 3 days' },
    links: { open: '/troubador/runs/r2', live: null },
  }),
  piece({
    ref: 'reported:knt:run-2026-12-02',
    pipeline: 'knt',
    title: 'Kratom news for December 2',
    stage: { key: 'writing', label: 'Writing and review', phase: 'drafting', index: 1 },
  }),
  piece({
    ref: 'chain:indelible-monthly:2026-12',
    pipeline: 'indelible-monthly',
    title: 'December rules post',
    publication: 'Indelible monthly rules post',
    stage: { key: 'kit', label: 'Rules kit', phase: 'drafting', index: 2 },
    holder: { kind: 'person', name: 'Mike', user_id: 'u-mike', approver: null },
    links: { open: '/tasks/t1', live: null },
  }),
];

export function boardFixture(pieces: ContentPieceView[] = PIECES): BoardResponse {
  const stalled = PIECES.filter((p) => p.stalled);
  return {
    generated_at: NOW,
    pieces,
    pipelines: pipelineSummaries(),
    facets: {
      clients: [
        { id: 'c-hb', name: 'Herbal Dream', count: 2 },
        { id: 'c-indelible', name: 'Indelible', count: 2 },
      ],
      holders: [
        { kind: 'system', name: 'KNT daily run', user_id: null, count: 1 },
        { kind: 'person', name: 'Mike', user_id: 'u-mike', count: 1 },
        { kind: 'person', name: 'Sabeen', user_id: 'u-sabeen', count: 1 },
      ],
    },
    counts: { total: PIECES.length, stalled: stalled.length, stalled_system: stalled.length, stalled_person: 0 },
  };
}
