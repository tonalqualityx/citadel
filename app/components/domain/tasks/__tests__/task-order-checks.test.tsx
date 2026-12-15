/** The "Order check" lines on a card (project order check, spec 6.5; task 52884972). */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TaskOrderChecks, edgeParts, orderCheckOutcomeWords, orderCheckWho, type TaskOrderCheck } from '../task-order-checks';

const CARD = 'card-1';
const base: TaskOrderCheck = {
  id: 'r1',
  task_id: CARD,
  change: 'joined',
  how: 'created',
  state: 'checked',
  owed_at: '2026-12-15T10:00:00Z',
  outcome: 'changed',
  reason: 'The write-up describes this work, so it waits on it.',
  edges_added: [{ blocker_id: CARD, blocked_id: 'w', why: 'J1' }],
  edges_removed: [],
  checked_at: '2026-12-15T10:05:00Z',
  checked_lane: 'dox',
  checked_by: { id: 'u', name: 'Dox' },
  titles: { w: 'Draft the write-up' },
};

describe('order check lines', () => {
  it('says the outcome in words from this card\'s point of view', () => {
    expect(edgeParts({ blocker_id: CARD, blocked_id: 'w' }, CARD, base.titles, false)).toEqual([
      { kind: 'task', id: 'w', title: 'Draft the write-up' },
      { kind: 'text', text: ' now waits on this card' },
    ]);
    expect(edgeParts({ blocker_id: 'b', blocked_id: CARD }, CARD, { b: 'Test the plugins' }, false)[0]).toEqual({ kind: 'text', text: 'This card now waits on ' });
    expect(edgeParts({ blocker_id: CARD, blocked_id: 'w' }, CARD, {}, true)[1]).toEqual({ kind: 'text', text: ' no longer waits on this card' });
    expect(orderCheckOutcomeWords({ state: 'owed', outcome: null, owed_at: 'T' }, (s) => s)).toBe('Order check owed since T');
    expect(orderCheckOutcomeWords({ state: 'checked', outcome: 'no_change', owed_at: 'T' }, (s) => s)).toBe('No change');
    expect(orderCheckWho({ checked_by: null, checked_lane: 'citadel' })).toBe('Citadel');
  });

  it('renders a line per row with links to the tasks its edges name, and nothing with no rows', () => {
    const { container } = render(<TaskOrderChecks checks={[]} />);
    expect(container.innerHTML).toBe('');
    render(<TaskOrderChecks checks={[base, { ...base, id: 'r2', state: 'owed', outcome: null, reason: null, edges_added: [], checked_by: null, checked_at: null, checked_lane: null }]} />);
    expect(screen.getAllByTestId('order-check-line')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Draft the write-up' }).getAttribute('href')).toBe('/tasks/w');
    expect(screen.getByText(/Order check owed since/)).toBeTruthy();
    expect(screen.getByText(base.reason!)).toBeTruthy();
  });
});
