import { describe, it, expect } from 'vitest';
import {
  BAST_USER_ID,
  MIKE_USER_ID,
  boardCounts,
  boardFacets,
  chainTitle,
  chainView,
  filterBoard,
  groupChains,
  reportedView,
  sortBoard,
  troubadorArticleStage,
  troubadorArticleView,
  troubadorRunView,
  type ChainTaskRow,
  type TroubadorArticleRow,
  type TroubadorRunRow,
} from '../board';
import type { ContentPieceView } from '../types';

const now = new Date('2026-12-02T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const daysAgo = (d: number) => hoursAgo(d * 24);

function run(over: Partial<TroubadorRunRow> = {}): TroubadorRunRow {
  return {
    id: 'run-1',
    title: 'December run',
    stage: 'in_production',
    stage_changed_at: daysAgo(10),
    claimed_at: null,
    updated_at: daysAgo(1),
    site: { id: 'site-1', name: 'herbaldream.com', url: 'https://herbaldream.com' },
    client: { id: 'client-1', name: 'Herbal Dream' },
    assignee: { id: 'user-sabeen', name: 'Sabeen' },
    interview: null,
    ...over,
  };
}
function article(over: Partial<TroubadorArticleRow> = {}, runOver: Partial<TroubadorRunRow> = {}): TroubadorArticleRow {
  return {
    id: 'art-1',
    title: 'How kratom is tested',
    status: 'drafting',
    check_state: 'pending',
    status_changed_at: hoursAgo(2),
    scheduled_date: null,
    published_url: null,
    claimed_at: null,
    updated_at: hoursAgo(2),
    run: run(runOver),
    ...over,
  };
}

describe('Troubador stage derivation (spec 3.1, row by row)', () => {
  it.each([
    ['pending_research', 'researching', false, 'pending_research'],
    ['researched', 'researching', false, 'researched'],
    ['researched', 'ready_for_interview', false, 'ready_for_interview'],
    ['drafting', 'in_production', false, 'drafting'],
    ['researched', 'in_production', false, 'drafting'],
    ['in_review', 'in_production', false, 'in_review'],
    ['needs_revision', 'in_production', false, 'needs_revision'],
    ['approved', 'publishing', false, 'approved'],
    ['scheduled', 'publishing', false, 'approved'],
    ['scheduled', 'publishing', true, 'scheduled'],
    ['published', 'done', true, 'published'],
  ])('article %s on a run %s (dated %s) reads %s', (status, runStage, dated, expected) => {
    expect(troubadorArticleStage(status, runStage, dated)).toBe(expected);
  });

  it('planning and topic_selection runs with no article are run cards held by the editor', () => {
    for (const stage of ['planning', 'topic_selection']) {
      const v = troubadorRunView(run({ stage, stage_changed_at: daysAgo(1) }), now);
      expect(v.ref).toBe('troubador:run:run-1');
      expect(v.stage.key).toBe(stage);
      expect(v.stage.phase).toBe('planning');
      expect(v.holder).toEqual({ kind: 'person', name: 'Sabeen', user_id: 'user-sabeen', approver: null });
      expect(v.limit_minutes).toBe(7 * 24 * 60);
      expect(v.stalled).toBeNull();
    }
    expect(troubadorRunView(run({ stage: 'planning', stage_changed_at: daysAgo(8) }), now).stalled?.reason).toBe('Waiting on Sabeen for 8 days');
  });

  it('pending_research, researched, drafting, needs_revision: the Troubador worker holds them for 24 hours', () => {
    for (const [status, runStage] of [['pending_research', 'researching'], ['researched', 'researching'], ['drafting', 'in_production'], ['needs_revision', 'in_production']]) {
      const v = troubadorArticleView(article({ status, status_changed_at: hoursAgo(2) }, { stage: runStage, stage_changed_at: daysAgo(5) }), now);
      expect(v.holder.kind).toBe('system');
      expect(v.holder.name).toBe('Troubador worker');
      expect(v.limit_minutes).toBe(24 * 60);
      expect(v.stalled).toBeNull();
    }
  });

  it('shows the piece with its stage and holder, and the run page to open', () => {
    const v = troubadorArticleView(article(), now);
    expect(v).toMatchObject({
      ref: 'troubador:article:art-1',
      pipeline: 'troubador',
      source: 'troubador',
      client: { id: 'client-1', name: 'Herbal Dream' },
      publication: 'herbaldream.com',
      content_type: 'article',
      title: 'How kratom is tested',
      stage: { key: 'drafting', label: 'Drafting', phase: 'drafting' },
      links: { open: '/troubador/runs/run-1', live: null },
    });
  });

  it('a researched article that moved on with its run starts the stage at the later clock', () => {
    const v = troubadorArticleView(article({ status: 'researched', status_changed_at: daysAgo(3) }, { stage: 'in_production', stage_changed_at: hoursAgo(1) }), now);
    expect(v.stage.key).toBe('drafting');
    expect(v.stage_started_at).toBe(hoursAgo(1).toISOString());
  });

  it('a worker stage past 24 hours reads stalled with how long and the reason', () => {
    const v = troubadorArticleView(article({ status: 'drafting', status_changed_at: hoursAgo(50) }), now);
    expect(v.stalled).toEqual({ since: hoursAgo(26).toISOString(), for_minutes: 26 * 60, kind: 'system', reason: 'No progress from Troubador worker for 2 days' });
  });

  it('a live claim lease suspends the stall', () => {
    const v = troubadorArticleView(article({ status: 'drafting', status_changed_at: hoursAgo(50), claimed_at: new Date(now.getTime() - 5 * 60_000) }), now);
    expect(v.stalled).toBeNull();
  });

  it('in_review is held by the editor with the approver line, for 7 days', () => {
    const v = troubadorArticleView(article({ status: 'in_review', status_changed_at: daysAgo(8) }), now);
    expect(v.stage.phase).toBe('review');
    expect(v.holder).toEqual({ kind: 'person', name: 'Sabeen', user_id: 'user-sabeen', approver: 'Editor Sabeen, or the client on the portal' });
    expect(v.stalled?.kind).toBe('person');
    expect(v.stalled?.reason).toBe('Waiting on Sabeen for 8 days');
  });

  it('ready_for_interview is a clock due the interview wait after the interview was last touched', () => {
    const interview = { created_at: daysAgo(12), updated_at: daysAgo(10) };
    const v = troubadorArticleView(article({ status: 'researched', status_changed_at: daysAgo(12) }, { stage: 'ready_for_interview', stage_changed_at: daysAgo(12), interview }), now);
    expect(v.holder.kind).toBe('clock');
    expect(v.due_at).toBe(daysAgo(3).toISOString());
    // due 3 days ago, limit 1 day after due: stalled 2 days, a system fault
    expect(v.stalled?.kind).toBe('system');
    expect(v.stalled?.for_minutes).toBe(2 * 24 * 60);
    expect(v.stalled?.reason).toBe('No progress from Interview clock for 3 days');
  });

  it('ready_for_interview with no interview row falls back to the run stage clock', () => {
    const v = troubadorArticleView(article({ status: 'researched', status_changed_at: daysAgo(2) }, { stage: 'ready_for_interview', stage_changed_at: daysAgo(2) }), now);
    expect(v.due_at).toBe(new Date(daysAgo(2).getTime() + 7 * 86_400_000).toISOString());
    expect(v.stalled).toBeNull();
  });

  it('scheduled is a clock due on its date; 26 hours past it reads stalled', () => {
    const fine = troubadorArticleView(article({ status: 'scheduled', scheduled_date: hoursAgo(20) }, { stage: 'publishing' }), now);
    expect(fine.stage.key).toBe('scheduled');
    expect(fine.due_at).toBe(hoursAgo(20).toISOString());
    expect(fine.stalled).toBeNull();
    const late = troubadorArticleView(article({ status: 'scheduled', scheduled_date: hoursAgo(30) }, { stage: 'publishing' }), now);
    expect(late.stalled?.kind).toBe('system');
    expect(late.stalled?.for_minutes).toBe(4 * 60);
  });

  it('approved, or scheduled with no date, is the publish side for 24 hours', () => {
    const v = troubadorArticleView(article({ status: 'scheduled', scheduled_date: null, status_changed_at: hoursAgo(30) }, { stage: 'publishing' }), now);
    expect(v.stage.key).toBe('approved');
    expect(v.holder.name).toBe('Troubador worker and publish driver');
    expect(v.stalled?.kind).toBe('system');
  });

  it('published never stalls and links the live page', () => {
    const v = troubadorArticleView(article({ status: 'published', status_changed_at: daysAgo(6), published_url: 'https://herbaldream.com/a/' }, { stage: 'done' }), now);
    expect(v.stage.key).toBe('published');
    expect(v.limit_minutes).toBeNull();
    expect(v.stalled).toBeNull();
    expect(v.links.live).toBe('https://herbaldream.com/a/');
  });

  it('a compliance hold makes any stage person-held by the editor', () => {
    const v = troubadorArticleView(article({ status: 'drafting', check_state: 'compliance_hold', status_changed_at: daysAgo(8) }), now);
    expect(v.holder.kind).toBe('person');
    expect(v.holder.name).toBe('Sabeen');
    expect(v.stalled?.kind).toBe('person');
    expect(v.stalled?.reason).toBe('Held by the compliance check');
  });

  it('a failed content check is the reason', () => {
    const v = troubadorArticleView(article({ status: 'drafting', check_state: 'check_failed', status_changed_at: hoursAgo(30) }), now);
    expect(v.stalled?.reason).toBe('Failed a content check');
  });
});

function card(over: Partial<ChainTaskRow>): ChainTaskRow {
  return {
    id: 'c',
    title: 'card',
    status: 'not_started',
    tags: ['monthly-rules', 'monthly-rules:2026-12'],
    created_at: daysAgo(10),
    completed_at: null,
    due_date: null,
    updated_at: daysAgo(1),
    assignee: { id: BAST_USER_ID, name: 'Bast' },
    live_url: null,
    ...over,
  };
}
const INDELIBLE = { site: { id: 'site-ind', name: 'becomeindelible.com', url: 'https://becomeindelible.com' }, client: { id: 'client-ind', name: 'Indelible' } };

describe('the monthly post task chain (spec 3.2)', () => {
  const chain = (over: Partial<ChainTaskRow>[] = []) => [
    card({ id: 's1', title: 'Rule sources', created_at: daysAgo(10), ...over[0] }),
    card({ id: 's2', title: 'Robotic pass', created_at: new Date(daysAgo(10).getTime() + 1000), ...over[1] }),
    card({ id: 's3', title: 'Rules kit', created_at: new Date(daysAgo(10).getTime() + 2000), ...over[2] }),
    card({ id: 's4', title: 'Post', created_at: new Date(daysAgo(10).getTime() + 3000), ...over[3] }),
  ];

  it('groups by month and leaves test runs out', () => {
    const g = groupChains([...chain(), card({ id: 't', tags: ['monthly-rules', 'monthly-rules:2026-11', 'test-run'] })]);
    expect([...g.keys()]).toEqual(['2026-12']);
    expect(chainTitle('2026-12')).toBe('SEO and AI search rules, December 2026');
  });

  it('the stage is the first open card in step order, started when the card before it finished', () => {
    const v = chainView('2026-12', chain([{ status: 'done', completed_at: hoursAgo(5) }]), INDELIBLE, now)!;
    expect(v.ref).toBe('chain:indelible-monthly:2026-12');
    expect(v.stage.key).toBe('robotic');
    expect(v.stage_started_at).toBe(hoursAgo(5).toISOString());
    expect(v.holder).toEqual({ kind: 'system', name: 'Bast', user_id: null, approver: null });
    expect(v.limit_minutes).toBe(2 * 24 * 60);
    expect(v.links.open).toBe('/tasks/s2');
    expect(v.client).toEqual({ id: 'client-ind', name: 'Indelible' });
    expect(v.stalled).toBeNull();
  });

  it('content-step tags win over filing order', () => {
    const cards = chain();
    cards[0].tags.push('content-step:post');
    cards[3].tags.push('content-step:sources');
    const v = chainView('2026-12', cards, INDELIBLE, now)!;
    expect(v.stage.key).toBe('sources');
    expect(v.links.open).toBe('/tasks/s4');
  });

  it('the first card with no card before starts at its own filing time, and stalls after 2 days', () => {
    const v = chainView('2026-12', chain(), INDELIBLE, now)!;
    expect(v.stage.key).toBe('sources');
    expect(v.stalled?.kind).toBe('system');
    expect(v.stalled?.reason).toBe('No progress from Bast for 10 days');
  });

  it('a card with a due date stalls one day after it', () => {
    const v = chainView('2026-12', chain([{ due_date: daysAgo(3) }]), INDELIBLE, now)!;
    expect(v.stalled?.since).toBe(daysAgo(2).toISOString());
  });

  it('needs-mike makes it Mike\'s, with the card title in the reason', () => {
    const v = chainView('2026-12', chain([{ tags: ['monthly-rules', 'monthly-rules:2026-12', 'needs-mike'] }]), INDELIBLE, now)!;
    expect(v.holder).toEqual({ kind: 'person', name: 'Mike', user_id: MIKE_USER_ID, approver: null });
    expect(v.stalled?.kind).toBe('person');
    expect(v.stalled?.reason).toBe('Waiting on Mike: Rule sources');
  });

  it('all done is published for 7 days, with the live link, then leaves the board', () => {
    const done = (d: number) => chain([0, 1, 2, 3].map((i) => ({ status: 'done', completed_at: daysAgo(d + 3 - i) })));
    const cards = done(2);
    cards[3].live_url = 'https://becomeindelible.com/blog/rules-december/';
    const v = chainView('2026-12', cards, INDELIBLE, now)!;
    expect(v.stage.key).toBe('published');
    expect(v.stalled).toBeNull();
    expect(v.links).toEqual({ open: '/tasks/s4', live: 'https://becomeindelible.com/blog/rules-december/' });
    expect(chainView('2026-12', done(8), INDELIBLE, now)).toBeNull();
  });
});

describe('reported pieces (spec 3.3)', () => {
  const ctx = { site: { id: 'site-knt', name: 'Kratom News Today', url: 'https://kratomnewstoday.com' }, client: { id: 'client-hr', name: 'Herba Re-Leaf' } };
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'p1',
    pipeline: 'knt',
    piece_key: 'run-2026-12-02',
    title: 'Briefings for 2 December',
    stage: 'research',
    stage_started_at: hoursAgo(0.5),
    fault_reason: null,
    fault_at: null,
    published_url: null,
    updated_at: hoursAgo(0.5),
    ...over,
  });

  it('builds the view from the registry', () => {
    const v = reportedView(row(), ctx, now)!;
    expect(v).toMatchObject({
      ref: 'reported:knt:run-2026-12-02',
      source: 'reported',
      publication: 'Kratom News Today',
      content_type: 'news_briefing',
      stage: { key: 'research', label: 'Research', phase: 'research', index: 0 },
      holder: { kind: 'system', name: 'KNT daily run' },
      limit_minutes: 85,
      stalled: null,
    });
  });

  it('a stage past its limit and a reported fault both read stalled', () => {
    expect(reportedView(row({ stage_started_at: hoursAgo(2) }), ctx, now)!.stalled?.reason).toBe('No progress from KNT daily run for 2 hours');
    expect(reportedView(row({ fault_reason: 'ERROR: research failed', fault_at: hoursAgo(0.2) }), ctx, now)!.stalled).toMatchObject({ kind: 'system', reason: 'ERROR: research failed', for_minutes: 12 });
  });

  it('an unknown pipeline or stage is left off', () => {
    expect(reportedView(row({ pipeline: 'nope' }), ctx, now)).toBeNull();
    expect(reportedView(row({ stage: 'nope' }), ctx, now)).toBeNull();
  });
});

describe('sorting, filters, facets and counts', () => {
  const pieces: ContentPieceView[] = [
    troubadorArticleView(article({ id: 'a', status: 'in_review', status_changed_at: hoursAgo(1) }), now),
    troubadorArticleView(article({ id: 'b', status: 'drafting', status_changed_at: hoursAgo(100) }), now),
    troubadorArticleView(article({ id: 'c', status: 'drafting', status_changed_at: hoursAgo(30) }), now),
    reportedView(
      { id: 'p', pipeline: 'knt', piece_key: 'run-x', title: 'x', stage: 'writing', stage_started_at: hoursAgo(0.1), fault_reason: null, fault_at: null, published_url: null, updated_at: now },
      { site: null, client: { id: 'client-hr', name: 'Herba Re-Leaf' } },
      now
    )!,
  ];

  it('stalled first, longest first, then stage order', () => {
    expect(sortBoard(pieces).map((p) => p.ref)).toEqual(['troubador:article:b', 'troubador:article:c', 'reported:knt:run-x', 'troubador:article:a']);
  });

  it('filters narrow by pipeline, client, type, phase, pipeline stage, holder and stalled', () => {
    expect(filterBoard(pieces, { pipeline: 'knt' })).toHaveLength(1);
    expect(filterBoard(pieces, { client_id: 'client-1' })).toHaveLength(3);
    expect(filterBoard(pieces, { type: 'news_briefing' })).toHaveLength(1);
    expect(filterBoard(pieces, { stage: 'review' }).map((p) => p.ref)).toEqual(['troubador:article:a']);
    expect(filterBoard(pieces, { stage: 'troubador:drafting' })).toHaveLength(2);
    expect(filterBoard(pieces, { holder: 'system' })).toHaveLength(3);
    expect(filterBoard(pieces, { holder: 'user-sabeen' })).toHaveLength(1);
    expect(filterBoard(pieces, { stalled: true })).toHaveLength(2);
  });

  it('counts and facets', () => {
    expect(boardCounts(pieces)).toEqual({ total: 4, stalled: 2, stalled_system: 2, stalled_person: 0 });
    const f = boardFacets(pieces);
    expect(f.clients).toEqual([
      { id: 'client-hr', name: 'Herba Re-Leaf', count: 1 },
      { id: 'client-1', name: 'Herbal Dream', count: 3 },
    ]);
    expect(f.holders.find((h) => h.name === 'Troubador worker')?.count).toBe(2);
  });
});
