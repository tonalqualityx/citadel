/**
 * The content pipeline screen's logic (task 9e87ba96; spec section 10): which columns show, and that the filters narrow the
 * board the screen reads (the read's own filter is board.ts filterBoard, run here on the same fixture).
 */
import { describe, it, expect } from 'vitest';
import { filterBoard, pipelineSummaries } from '../board';
import { anyFilterOn, boardColumns, filterQuery, holderLine, readFilters, stalledLine, timeInStage, type ScreenFilters } from '../screen';
import { PIECES } from './screen-fixture';

const ALL = pipelineSummaries();
const F = (over: Partial<ScreenFilters> = {}): ScreenFilters => ({ pipeline: '', client_id: '', type: '', stage: '', holder: '', stalled: false, ...over });
const board = (f: ScreenFilters) =>
  filterBoard(PIECES, { pipeline: f.pipeline || null, client_id: f.client_id || null, type: f.type || null, stage: f.stage || null, holder: f.holder || null, stalled: f.stalled });
const keys = (f: ScreenFilters) => boardColumns(ALL, f, board(f)).map((c) => c.key);

describe('filters', () => {
  it('read from the URL and write back only the ones that are on', () => {
    const f = readFilters(new URLSearchParams('stalled=1&pipeline=knt&junk=x'));
    expect(f).toEqual(F({ pipeline: 'knt', stalled: true }));
    expect(filterQuery(f)).toBe('pipeline=knt&stalled=1');
    expect(filterQuery(F())).toBe('');
    expect(anyFilterOn(F())).toBe(false);
    expect(anyFilterOn(F({ holder: 'system' }))).toBe(true);
  });

  it('every filter narrows the board', () => {
    const all = board(F()).length;
    expect(all).toBe(4);
    for (const f of [F({ pipeline: 'knt' }), F({ client_id: 'c-hb' }), F({ type: 'monthly_post' }), F({ stage: 'review' }), F({ stage: 'troubador:approved' }), F({ holder: 'system' }), F({ holder: 'u-mike' }), F({ stalled: true })]) {
      const n = board(f).length;
      expect(n, JSON.stringify(f)).toBeGreaterThan(0);
      expect(n, JSON.stringify(f)).toBeLessThan(all);
    }
    expect(board(F({ stalled: true })).map((p) => p.ref)).toEqual(['troubador:article:a2']);
  });
});

describe('columns', () => {
  it('with no pipeline chosen: the phases any pipeline has, Review included while Troubador is in view, with its approver', () => {
    const cols = boardColumns(ALL, F(), board(F()));
    expect(cols.map((c) => c.key)).toEqual(['planning', 'research', 'drafting', 'review', 'approved', 'scheduled', 'publishing', 'published']);
    expect(cols.find((c) => c.key === 'review')?.approver).toMatch(/Editor/);
    expect(cols.find((c) => c.key === 'drafting')?.pieces.map((p) => p.ref)).toEqual(['reported:knt:run-2026-12-02', 'chain:indelible-monthly:2026-12']);
  });

  it('with an auto-publishing pipeline chosen: its own stages in its own words, and no review column', () => {
    const cols = boardColumns(ALL, F({ pipeline: 'knt' }), board(F({ pipeline: 'knt' })));
    expect(cols.map((c) => c.label)).toEqual(['Research', 'Writing and review', 'Deploy', 'Live check', 'Published']);
    expect(cols.every((c) => c.approver === null)).toBe(true);
    expect(cols.some((c) => /review/i.test(c.key))).toBe(false);
    expect(keys(F({ pipeline: 'indelible-monthly' }))).not.toContain('indelible-monthly:review');
  });

  it('auto-publishing content types never bring a review column', () => {
    expect(keys(F({ type: 'news_briefing' }))).not.toContain('review');
    expect(keys(F({ type: 'monthly_post' }))).not.toContain('review');
    expect(keys(F({ type: 'article' }))).toContain('review');
  });

  it('a client, holder or stalled filter keeps only the pipelines still on the board in view', () => {
    expect(keys(F({ client_id: 'c-indelible' }))).not.toContain('review');
    expect(keys(F({ client_id: 'c-hb' }))).toContain('review');
    expect(keys(F({ holder: 'u-mike' }))).not.toContain('review');
  });

  it('a stage filter narrows the columns to that stage', () => {
    expect(keys(F({ stage: 'drafting' }))).toEqual(['drafting']);
    expect(keys(F({ pipeline: 'troubador', stage: 'troubador:approved' }))).toEqual(['troubador:approved']);
  });

  it('with Troubador chosen: its stages, the review stage carrying whose approval it is', () => {
    const cols = boardColumns(ALL, F({ pipeline: 'troubador' }), board(F({ pipeline: 'troubador' })));
    const review = cols.find((c) => c.key === 'troubador:in_review');
    expect(review?.label).toBe('In review');
    expect(review?.approver).toMatch(/client on the portal/);
    expect(review?.pieces.map((p) => p.ref)).toEqual(['troubador:article:a1']);
  });
});

describe('card lines', () => {
  const [inReview, stalled, knt] = PIECES;
  it('say how long, why and who holds it', () => {
    expect(stalledLine(stalled)).toBe('Stalled 3 days: No progress from Troubador worker and publish driver for 3 days');
    expect(stalledLine(knt)).toBeNull();
    expect(holderLine(inReview)).toBe('Waiting on approval from Editor Sabeen, or the client on the portal');
    expect(holderLine(knt)).toBe('With KNT daily run');
    expect(timeInStage(knt, new Date('2026-12-02T12:00:00Z'))).toBe('2 hours in stage');
  });
});
