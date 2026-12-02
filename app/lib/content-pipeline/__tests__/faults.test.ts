/**
 * The fault sweep's pure parts (task 536b99b3; spec content-pipeline-screen.md 7.3): the fault key, grouping (one
 * stopped worker stalling four articles on one site is one fault), the fix card's text, and the board's link to an
 * open fault on a stalled card.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { faultCardsOn, faultKeyOf, faultTag, fixCardText, groupFaults } from '../faults';
import { reportedView, troubadorArticleView, type FaultIndex, type TroubadorArticleRow } from '../board';
import type { ContentPieceView } from '../types';

const now = new Date('2026-12-02T12:00:00.000Z');
const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);

function piece(over: Partial<ContentPieceView> & Pick<ContentPieceView, 'ref'>): ContentPieceView {
  return {
    pipeline: 'troubador',
    pipeline_label: 'Troubador',
    source: 'troubador',
    client: { id: 'c-hd', name: 'Herbal Dream' },
    publication: 'Herbal Dream',
    site_id: 'site-1',
    content_type: 'article',
    title: over.ref,
    stage: { key: 'drafting', label: 'Drafting', phase: 'drafting', index: 5 },
    holder: { kind: 'system', name: 'Troubador worker', user_id: null, approver: null },
    stage_started_at: minsAgo(60 * 30).toISOString(),
    due_at: null,
    limit_minutes: 24 * 60,
    stalled: { since: minsAgo(60 * 6).toISOString(), for_minutes: 360, kind: 'system', reason: 'No progress from Troubador worker for 30 hours' },
    fault: null,
    links: { open: '/troubador/runs/r1', live: null },
    updated_at: now.toISOString(),
    ...over,
  };
}

describe('faultKeyOf', () => {
  it('keys a stage stall by pipeline, site and stage, and a reported fault by its run', () => {
    expect(faultKeyOf(piece({ ref: 'troubador:article:a' }))).toBe('troubador:site-1:drafting');
    expect(faultKeyOf(piece({ ref: 'reported:knt:x', pipeline: 'knt', site_id: null }))).toBe('knt:-:drafting');
    expect(faultKeyOf(piece({ ref: 'reported:knt:x', pipeline: 'knt' }), '2026-12-02')).toBe('knt:run:2026-12-02');
  });
});

describe('faultTag', () => {
  it('is the key itself when it fits a task tag, else a stable hash of it', () => {
    expect(faultTag('knt:run:2026-12-02')).toBe('content-fault:knt:run:2026-12-02');
    const long = 'troubador:0d518d85-7e75-4cc9-9d25-ee3ea03f168b:drafting';
    expect(faultTag(long)).toMatch(/^content-fault:#[0-9a-f]{24}$/);
    expect(faultTag(long).length).toBeLessThanOrEqual(50);
    expect(faultTag(long)).toBe(faultTag(long));
    expect(faultTag(long)).not.toBe(faultTag(long.replace('drafting', 'approved')));
  });

  it('a key too long for its column is hashed', () => {
    const k = faultKeyOf(piece({ ref: 'reported:knt:x', pipeline: 'knt' }), 'r'.repeat(200));
    expect(k).toMatch(/^knt:run:#[0-9a-f]{32}$/);
  });
});

describe('groupFaults', () => {
  it('four articles stalled on one site by one stopped worker are one fault', () => {
    const pieces = ['a', 'b', 'c', 'd'].map((x) => piece({ ref: `troubador:article:${x}` }));
    const groups = groupFaults(pieces, new Map());
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ key: 'troubador:site-1:drafting', pipeline: 'troubador', stage: 'drafting', reported: false });
    expect(groups[0].pieces).toHaveLength(4);
  });

  it('leaves out pieces that are not stalled or are held by a person', () => {
    const pieces = [
      piece({ ref: 'troubador:article:ok', stalled: null }),
      piece({
        ref: 'troubador:article:person',
        stage: { key: 'in_review', label: 'In review', phase: 'review', index: 6 },
        holder: { kind: 'person', name: 'Sabeen', user_id: 'u', approver: null },
        stalled: { since: minsAgo(10).toISOString(), for_minutes: 10, kind: 'person', reason: 'Waiting on Sabeen for 8 days' },
      }),
    ];
    expect(groupFaults(pieces, new Map())).toEqual([]);
  });

  it('a reported fault groups the run, apart from a stage stall of the same pipeline', () => {
    const pieces = [
      piece({ ref: 'reported:knt:s1', pipeline: 'knt', source: 'reported', site_id: 'knt-site' }),
      piece({ ref: 'reported:knt:s2', pipeline: 'knt', source: 'reported', site_id: 'knt-site' }),
      piece({ ref: 'reported:knt:hung', pipeline: 'knt', source: 'reported', site_id: 'knt-site' }),
    ];
    const runs = new Map([
      ['reported:knt:s1', '2026-12-02'],
      ['reported:knt:s2', '2026-12-02'],
    ]);
    const groups = groupFaults(pieces, runs);
    expect(groups.map((g) => [g.key, g.pieces.length, g.reported])).toEqual([
      ['knt:run:2026-12-02', 2, true],
      ['knt:knt-site:drafting', 1, false],
    ]);
  });
});

describe('fixCardText', () => {
  it('names the pipeline and stage, lists the pieces, links the screen and carries why, done when and finalized by', () => {
    const g = groupFaults([piece({ ref: 'troubador:article:a', title: 'Kava and sleep' }), piece({ ref: 'troubador:article:b', title: 'Kava bars' })], new Map())[0];
    const { title, description } = fixCardText(g, now);
    expect(title).toBe('Content pipeline fault: Troubador stuck at Drafting');
    expect(description).toContain('2 pieces are stalled at Drafting');
    expect(description).toContain('Reason: No progress from Troubador worker for 30 hours');
    expect(description).toContain('- Kava and sleep (Herbal Dream)');
    expect(description).toContain('/content?stalled=1&pipeline=troubador');
    expect(description).toMatch(/^Why it matters: /m);
    expect(description).toContain('Done when: every piece under this fault has left the stage or is ended, and the cause is fixed.');
    expect(description).toContain('Finalized by: nothing; done is done.');
    expect(description).not.toMatch(/[–—]/);
  });
});

describe('CONTENT_FAULT_CARDS', () => {
  afterEach(() => {
    delete process.env.CONTENT_FAULT_CARDS;
  });
  it('is on by default and off only when set to off', () => {
    expect(faultCardsOn()).toBe(true);
    process.env.CONTENT_FAULT_CARDS = 'off';
    expect(faultCardsOn()).toBe(false);
  });
});

describe('the board links a stalled card to its fix card', () => {
  const link = { id: 'f1', task_id: 't1', task_url: '/tasks/t1', task_title: 'Content pipeline fault: Troubador stuck at Drafting', task_status: 'not_started' };

  const article = (status_changed_at: Date): TroubadorArticleRow => ({
    id: 'a1',
    title: 'Kava and sleep',
    status: 'drafting',
    check_state: 'none',
    status_changed_at,
    scheduled_date: null,
    published_url: null,
    claimed_at: null,
    updated_at: now,
    run: {
      id: 'r1',
      title: 'Run',
      stage: 'in_production',
      stage_changed_at: minsAgo(60 * 48),
      claimed_at: null,
      updated_at: now,
      site: { id: 'site-1', name: 'Herbal Dream', url: null },
      client: { id: 'c-hd', name: 'Herbal Dream' },
      assignee: null,
      interview: null,
    },
  });

  it('a stalled piece under an open fault shows the card and reads as being fixed', () => {
    const faults: FaultIndex = new Map([['troubador:article:a1', link]]);
    const v = troubadorArticleView(article(minsAgo(60 * 30)), now, faults);
    expect(v.fault).toEqual(link);
    expect(v.stalled?.reason).toBe(`Being fixed: ${link.task_title}`);
  });

  it('a piece that has moved on shows no fix card', () => {
    const faults: FaultIndex = new Map([['troubador:article:a1', link]]);
    const v = troubadorArticleView(article(minsAgo(10)), now, faults);
    expect(v.stalled).toBeNull();
    expect(v.fault).toBeNull();
  });

  it('a reported fault keeps its own text and still shows the card', () => {
    const faults: FaultIndex = new Map([['reported:knt:run-1', link]]);
    const v = reportedView(
      {
        id: 'p1',
        pipeline: 'knt',
        piece_key: 'run-1',
        title: 'Briefings',
        stage: 'research',
        stage_started_at: minsAgo(20),
        fault_reason: 'ERROR: research failed',
        fault_at: minsAgo(5),
        published_url: null,
        updated_at: now,
      },
      { site: null, client: null },
      now,
      faults
    );
    expect(v?.stalled?.reason).toBe('ERROR: research failed');
    expect(v?.fault).toEqual(link);
  });
});
