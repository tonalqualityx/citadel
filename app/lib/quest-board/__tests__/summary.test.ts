/**
 * GET /api/quest-board/summary's read (task 95cfe4ed; spec 3.9): money owed (total, count, oldest) from the home first list's
 * money to collect, the sales pipeline from accords, project counts by state, the Triage count, today's calendar with meeting
 * links and the free minutes; each part null on its own failure.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/services/user-timezone', () => ({ resolveUserTimezone: vi.fn().mockResolvedValue('America/New_York') }));
const countStalled = vi.fn();
vi.mock('@/lib/content-pipeline/count', () => ({ countStalled: (...args: unknown[]) => countStalled(...args) }));

import { loadSummary, TRIAGE_TILE_HREF } from '../summary';
import { freeMinutes } from '@/lib/home/today';

const NOW = new Date('2026-11-30T15:00:00Z'); // Monday 10:00 New York
const D = (s: string) => new Date(`${s}T00:00:00Z`);

function makeDb() {
  return {
    clientInvoice: { findMany: vi.fn() },
    scheduledInvoice: { findMany: vi.fn() },
    milestone: { findMany: vi.fn() },
    accord: { findMany: vi.fn() },
    project: { groupBy: vi.fn() },
    task: { count: vi.fn() },
    calendarEvent: { findMany: vi.fn() },
  };
}
let db: ReturnType<typeof makeDb>;

beforeEach(() => {
  db = makeDb();
  countStalled.mockReset().mockResolvedValue({ stalled: 3, href: '/content?stalled=1' });
  db.clientInvoice.findMany.mockResolvedValue([
    { id: 'i1', doc_number: '1001', due_date: D('2026-11-10'), balance: '1200.50', status: 'overdue', client: { id: 'c1', name: 'Acme' } },
    { id: 'i2', doc_number: '1002', due_date: D('2026-11-25'), balance: 300, status: 'open', client: { id: 'c2', name: 'Beta' } },
  ]);
  db.scheduledInvoice.findMany.mockResolvedValue([
    { id: 's1', status: 'due', sent_at: null, notified_at: null, due_on: D('2026-11-01'), amount_cached: null, client: { id: 'c3', name: 'Gamma' }, project: null },
  ]);
  db.milestone.findMany.mockResolvedValue([{ id: 'm1', name: 'Launch', billing_amount: '500', project: { id: 'p1', name: 'Site', client: { id: 'c1', name: 'Acme' } } }]);
  db.accord.findMany.mockResolvedValue([
    { status: 'lead', total_value: null },
    { status: 'lead', total_value: '1000' },
    { status: 'proposal', total_value: '2500.25' },
    { status: 'contract', total_value: null },
  ]);
  db.project.groupBy.mockResolvedValue([{ status: 'in_progress', _count: { _all: 7 } }, { status: 'queue', _count: { _all: 2 } }, { status: 'review', _count: { _all: 1 } }]);
  db.task.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
  db.calendarEvent.findMany.mockResolvedValue([
    { event_id: 'e1', title: 'Kickoff', starts_at: new Date('2026-11-30T16:00:00Z'), ends_at: new Date('2026-11-30T17:00:00Z'), all_day: false, meet_url: 'https://meet.google.com/abc', location: null },
    { event_id: 'e2', title: 'Holiday', starts_at: new Date('2026-11-30T05:00:00Z'), ends_at: new Date('2026-12-01T05:00:00Z'), all_day: true, meet_url: null, location: 'Home' },
  ]);
});

describe('loadSummary', () => {
  it('returns every tile from its source', async () => {
    const s = await loadSummary(db as never, 'mike', NOW);
    expect(s.date).toBe('2026-11-30');
    expect(s.money).toEqual({ total_owed: 2000.5, count: 4, oldest_due: '2026-11-01', oldest_days: 29, href: '/billing' });
    expect(s.pipeline).toEqual({ open_count: 4, open_value: 3500.25, by_status: { lead: 2, meeting: 0, proposal: 1, contract: 1 }, href: '/deals' });
    expect(db.accord.findMany.mock.calls[0][0].where).toEqual({ is_deleted: false, status: { in: ['lead', 'meeting', 'proposal', 'contract'] } });
    expect(s.projects).toEqual({ ready: 0, in_progress: 7, review: 1, queue: 2, suspended: 0, href: '/projects' });
    expect(s.triage).toEqual({ count: 7, href: TRIAGE_TILE_HREF });
    expect(TRIAGE_TILE_HREF).toBe('/dashboard?view=home&tile=triage');
    expect(s.content).toEqual({ stalled: 3, href: '/content?stalled=1' });
    expect(s.calendar).toEqual([
      { id: 'e1', title: 'Kickoff', starts_at: '2026-11-30T16:00:00.000Z', ends_at: '2026-11-30T17:00:00.000Z', all_day: false, meet_url: 'https://meet.google.com/abc', location: null },
      { id: 'e2', title: 'Holiday', starts_at: '2026-11-30T05:00:00.000Z', ends_at: '2026-12-01T05:00:00.000Z', all_day: true, meet_url: null, location: 'Home' },
    ]);
    // freeMinutes from lib/home/today.ts: 10:00 to 17:00 less the hour meeting and 30 minutes after it; the all-day event is ignored.
    expect(s.free_minutes).toBe(420 - 90);
    expect(s.free_minutes).toBe(freeMinutes([{ id: 'e1', title: 'Kickoff', starts_at: new Date('2026-11-30T16:00:00Z'), ends_at: new Date('2026-11-30T17:00:00Z'), all_day: false }], NOW));
  });

  it('reads the calendar for the owner\'s local day', async () => {
    await loadSummary(db as never, 'mike', NOW);
    const where = db.calendarEvent.findMany.mock.calls[0][0].where.starts_at;
    expect(where.gte.toISOString()).toBe('2026-11-30T05:00:00.000Z');
    expect(where.lte.toISOString()).toBe('2026-12-01T04:59:59.999Z');
  });

  it('an empty pipeline has no value, not zero', async () => {
    db.accord.findMany.mockResolvedValue([{ status: 'meeting', total_value: null }]);
    expect((await loadSummary(db as never, 'mike', NOW)).pipeline?.open_value).toBeNull();
  });

  it('each part that fails is null on its own, and the rest still answer', async () => {
    db.accord.findMany.mockRejectedValue(new Error('down'));
    (db.project.groupBy as Mock).mockRejectedValue(new Error('down'));
    db.task.count.mockReset().mockRejectedValue(new Error('down'));
    db.calendarEvent.findMany.mockRejectedValue(new Error('down'));
    const s = await loadSummary(db as never, 'mike', NOW);
    expect(s.pipeline).toBeNull();
    expect(s.projects).toBeNull();
    expect(s.triage).toBeNull();
    expect(s.calendar).toBeNull();
    expect(s.free_minutes).toBeNull();
    expect(s.money?.count).toBe(4);
  });

  it('the stalled content tile is null on its own failure (task 9e87ba96)', async () => {
    countStalled.mockRejectedValue(new Error('down'));
    const s = await loadSummary(db as never, 'mike', NOW);
    expect(s.content).toBeNull();
    expect(s.triage).toEqual({ count: 7, href: TRIAGE_TILE_HREF });
  });
});
