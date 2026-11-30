import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { QuestBoardResponse, QuestSummary } from '@/lib/quest-board/types';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import boardFixture from './board-states.fixture.json';

/**
 * The four Quest Board versions (task e9886593) drawn from one board that holds every card state. Each must show the board
 * in Bast's order, every card the same size, the emergency first with Handled and Not an emergency, a finished card under
 * its finisher, the four tiles and the calendar with its meeting link, and no stock rounded corner or edge stripe on a card.
 */

const board = boardFixture as unknown as QuestBoardResponse;
const summary: QuestSummary = {
  date: '2026-11-29',
  money: { total_owed: 8901.06, count: 15, oldest_due: '2020-02-02', oldest_days: 2492, href: '/billing' },
  pipeline: { open_count: 3, open_value: null, by_status: { lead: 1, meeting: 0, proposal: 2, contract: 0 }, href: '/deals' },
  projects: { ready: 0, in_progress: 42, review: 0, queue: 3, suspended: 2, href: '/projects' },
  triage: { count: 32, href: '/dashboard?view=home&tile=triage' },
  calendar: [
    { id: 'm1', title: 'Kickoff call', starts_at: '2099-11-29T15:00:00Z', ends_at: '2099-11-29T15:30:00Z', all_day: false, meet_url: 'https://meet.google.com/abc-defg-hij', location: null },
  ],
  free_minutes: 300,
};
const finisher: QuestFlourishEntry = {
  id: '7c9d5a82-1505-4a99-8884-2dbfdf810157', kind: 'finisher', scope: 'card', text: 'SNIKT!', character: 'Wolverine',
  art: { mark: 'claws', stamp: { text: 'SNIKT!', angle_deg: -10, color: 'gold', font: 'impact' } }, weight: 1, active: true,
  source: 'seed', added_by_user_id: null, added_by_lane: null, content_hash: 'h', created_at: '', updated_at: '',
};

vi.mock('@/lib/hooks/use-quest-board', () => ({
  useQuestBoard: () => ({ data: board, isLoading: false, isError: false, refetch: vi.fn() }),
  useQuestSummary: () => ({ data: summary, isLoading: false, isError: false }),
  useQuestPool: () => ({ data: { entries: [finisher] } }),
  useQuestAct: () => ({ mutateAsync: vi.fn() }),
  useQuestPick: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-auth', () => ({ useAuth: () => ({ user: { id: '3ecfb7be-20bb-43cb-9b4d-31c44337dc81' }, isLoading: false }) }));
vi.mock('@/lib/hooks/use-home', () => ({ postHomeSend: vi.fn() }));

import { QuestHome as A } from '../a/QuestHome';
import { QuestHome as B } from '../b/QuestHome';
import { QuestHome as C } from '../c/QuestHome';
import { QuestHome as D } from '../d/QuestHome';

const VERSIONS = { a: A, b: B, c: C, d: D } as const;

function heightTokens(className: string): string {
  return (className.match(/(^|\s)((?:[a-z]+:)?h-\[[^\]]+\])/g) ?? []).map((t) => t.trim()).sort().join(' ');
}

describe.each(Object.entries(VERSIONS))('Quest Board version %s', (slug, QuestHome) => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('draws the board in Bast order with every card the same size', () => {
    const { container } = render(<QuestHome />);
    expect(container.querySelector(`[data-quest-version="${slug}"]`)).not.toBeNull();
    const cards = Array.from(container.querySelectorAll<HTMLElement>('article[data-slot]'));
    expect(cards).toHaveLength(board.items.length);
    cards.forEach((el, i) => expect(el.textContent).toContain(board.items[i].title));
    const sizes = new Set(cards.map((el) => heightTokens(el.className)));
    expect(sizes.size).toBe(1);
    expect([...sizes][0]).not.toBe('');
  });

  it('puts the emergency first with Handled and Not an emergency', () => {
    const { container } = render(<QuestHome />);
    const first = container.querySelector<HTMLElement>('article[data-slot]')!;
    expect(first.getAttribute('data-slot')).toBe('emergency');
    expect(within(first).getByRole('button', { name: 'Handled' })).toBeTruthy();
    expect(within(first).getByRole('button', { name: 'Not an emergency' })).toBeTruthy();
  });

  it('shows every finished card under a finisher and offers Undo where the server allows it', () => {
    const { container } = render(<QuestHome />);
    const finished = Array.from(container.querySelectorAll<HTMLElement>('article[data-slot="finished"]'));
    expect(finished).toHaveLength(2);
    finished.forEach((el) => expect(el.querySelector('[data-testid="finisher-overlay"]')).not.toBeNull());
    expect(within(finished[0]).getByText('SNIKT!')).toBeTruthy();
    expect(within(finished[0]).getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('gives each card its one tap buttons, Not today and Tomorrow included', () => {
    const { container } = render(<QuestHome />);
    const decide = Array.from(container.querySelectorAll<HTMLElement>('article[data-slot]')).find((el) => el.textContent?.includes('Which Quest Board'))!;
    for (const name of ['The Deck', 'The Ring', 'The Arcade', 'Talk it through', 'Not today', 'Tomorrow']) {
      expect(within(decide).getByRole('button', { name })).toBeTruthy();
    }
  });

  it('shows the four tiles and the calendar corner with its meeting link', () => {
    render(<QuestHome />);
    for (const label of ['Owed to us', 'Sales pipeline', 'Projects', 'Triage']) expect(screen.getAllByText(new RegExp(label, 'i')).length).toBeGreaterThan(0);
    const joins = screen.getAllByRole('link', { name: /Join/ });
    expect(joins.some((l) => l.getAttribute('href') === 'https://meet.google.com/abc-defg-hij')).toBe(true);
  });

  it('keeps Indelible card rule: no stock rounded corner, no colored edge stripe on a card', () => {
    const { container } = render(<QuestHome />);
    container.querySelectorAll<HTMLElement>('article[data-slot]').forEach((el) => {
      expect(el.className).not.toMatch(/(^|\s)rounded(-|\s|$)/);
      expect(el.className).not.toMatch(/border-[lrtb]-(2|4|8|\[)/);
    });
  });
});

describe('the battle bar', () => {
  it('The Ring shows the work pushing the shadow back in the shared minutes', () => {
    render(<B />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe(String(board.battle.done_minutes));
    expect(bar.getAttribute('aria-valuemax')).toBe(String(board.battle.goal_minutes));
    expect(screen.getByText(`${board.battle.goal_minutes - board.battle.done_minutes} minutes of shadow left`)).toBeTruthy();
  });

  it('The Arcade shows Reshi against the Backlog with the minutes left to win', () => {
    render(<C />);
    expect(screen.getByText('THE BACKLOG')).toBeTruthy();
    expect(screen.getByText(`${board.battle.goal_minutes - board.battle.done_minutes} min to win`)).toBeTruthy();
  });
});
