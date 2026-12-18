/**
 * The Money owed screen (dashboard version C step 5, task 2c5e8ea8; spec 9.3.3): each item shows who, how much, how long and
 * its drafted reminder; a day 30 item shows "Take the site offline", which asks first and then answers the clock's own
 * question with its take-offline option; the card carries the count and total. Synthetic fixtures only.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import type { HubContainer, HubMoney, HubMoneyItem } from '@/lib/hub/types';

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/contexts/task-peek-context', () => ({
  TaskPeekProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTaskPeek: () => ({ openTaskPeek: vi.fn() }),
}));
const answer = vi.hoisted(() => ({ mutate: vi.fn() }));
const mutation = vi.hoisted(() => () => ({ mutate: () => {}, mutateAsync: () => {}, isPending: false }));
vi.mock('@/lib/hooks/use-hub', () => ({
  useHubChangeWatch: () => undefined,
  useHub: () => ({ data: null, error: null, isLoading: false, refetch: vi.fn() }),
  isHubNotFound: () => false,
  useHubNotNow: mutation,
  useHubWrong: mutation,
  useHubUndo: mutation,
  useHubAnswer: () => ({ mutate: answer.mutate, isPending: false }),
  useCloseIncident: mutation,
}));

import { HubContainerBody } from '../HubContainerView';
import { HubCard } from '../HubCard';

const MARK = { logo_url: null, logo_dark_url: null, monogram: 'LB', icon: 'money' as const };
function row(over: Partial<HubMoneyItem>): HubMoneyItem {
  return {
    key: 'qbo:7', source: 'quickbooks', client: { id: 'c1', name: 'Lakeside Bakery' }, mark: MARK, what: 'Invoice 107', amount: 1200, amount_label: '$1,200',
    since: '2026-12-14', since_label: 'since Dec 14', days: 31, draft_url: null, draft_for_other_amount: false, task_id: null, site_id: null, day30: null, ...over,
  };
}
const ROUTE = '/api/tasks/t5/questions/q5/answer';
const MONEY: HubMoney = {
  total_label: '$1,245',
  failed: [],
  items: [
    row({ key: 'qbo:8', client: { id: 'c2', name: 'River Works' }, amount: 45, amount_label: '$45', since_label: 'since Dec 1', days: 44, day30: { task_id: 't5', site_id: 's1', question_id: 'q5', option_id: 'take_offline', answer_route: ROUTE, answer_version: 'v5' } }),
    row({ draft_url: 'https://mail.google.com/mail/u/0/#drafts?compose=d1' }),
  ],
};
const C: HubContainer = {
  key: 'c:money', kind: 'money', title: 'Money owed to us', client: null, internal: false, mark: { logo_url: null, logo_dark_url: null, monogram: null, icon: 'money' },
  order: null, group: null, status: { word: 'Your move', shape: 'go' }, move: null, inside: { tasks: 0, questions: 0, emails: 0 }, done: null, quiet_since: null,
  date: null, person_waiting: null, new_count: 0, item_refs: [], citadel_url: null, unit_keys: [], money: { count: 2, total_label: '$1,245', day30: 1, failed: [] },
};

beforeEach(() => answer.mutate.mockReset());

describe('the Money owed screen', () => {
  it('shows who, how much, how long and the drafted reminder for each item', () => {
    const { container: root } = render(<HubContainerBody screen={{ container: C, items: [], sections: [], money: MONEY, read_at: 'x', timezone: 'UTC' }} timezone="UTC" />);
    const cards = root.querySelectorAll('li.hub-item[data-money-key]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('River Works');
    expect(cards[0].textContent).toContain('$45');
    expect(cards[0].textContent).toContain('Day 30');
    expect(cards[1].textContent).toContain('since Dec 14 (31 days)');
    expect(screen.getByRole('link', { name: 'Open the drafted reminder' })).toHaveAttribute('href', 'https://mail.google.com/mail/u/0/#drafts?compose=d1');
    expect(cards[0].textContent).toContain('The reminder is drafted the next morning.');
    expect(root.textContent).toContain('$1,245');
    expect(root.textContent).not.toContain('Nothing is left here.');
  });

  it('asks before the take-offline tap, then answers the clock\'s question with its option', () => {
    render(<HubContainerBody screen={{ container: C, items: [], sections: [], money: MONEY, read_at: 'x', timezone: 'UTC' }} timezone="UTC" />);
    expect(screen.getAllByRole('button', { name: 'Take the site offline' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Take the site offline' }));
    expect(answer.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(answer.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Take the site offline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, take it offline' }));
    expect(answer.mutate).toHaveBeenCalledTimes(1);
    expect(answer.mutate.mock.calls[0][0]).toEqual({ answer_route: ROUTE, answer_version: 'v5', option_id: 'take_offline' });
  });

  it('says so when nothing is owed, and the card carries the count and total', () => {
    const empty = render(<HubContainerBody screen={{ container: C, items: [], sections: [], money: { items: [], total_label: null, failed: [] }, read_at: 'x', timezone: 'UTC' }} timezone="UTC" />);
    expect(empty.container.textContent).toContain('Nothing is owed to us right now.');
    empty.unmount();
    const card = render(<HubCard container={C} />);
    expect(card.container.textContent).toContain('2 things owed, $1,245 in all');
    expect(card.container.textContent).toContain('Day 30');
  });
});
