import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import * as React from 'react';
import type { HubContainer, HubScreen } from '@/lib/hub/types';

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/contexts/task-peek-context', () => ({
  TaskPeekProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTaskPeek: () => ({ openTaskPeek: vi.fn() }),
}));

const state = vi.hoisted(() => ({ shown: null as unknown }));
const mutation = vi.hoisted(() => () => ({ mutate: () => {}, mutateAsync: () => {}, isPending: false }));
vi.mock('@/lib/hooks/use-hub', () => ({
  useHubChangeWatch: () => undefined,
  useHub: () => ({ data: state.shown, error: null, isLoading: false, refetch: vi.fn() }),
  isHubNotFound: () => false,
  useHubNotNow: mutation,
  useHubWrong: mutation,
  useHubUndo: mutation,
  useHubAnswer: mutation,
}));

import { HubCard } from '../HubCard';
import { HubMain } from '../HubMain';

function container(over: Partial<HubContainer>): HubContainer {
  return {
    key: 'c:project:p1',
    kind: 'project',
    title: 'Sample project',
    client: { id: 'cl1', name: 'Sample Client' },
    internal: false,
    mark: { logo_url: null, logo_dark_url: null, monogram: 'SC', icon: 'project' },
    order: 1,
    group: 'today',
    status: { word: 'Your move', shape: 'go' },
    move: { text: 'Review the draft', minutes: 15, ref: 'task:t1' },
    inside: { tasks: 2, questions: 0, emails: 1 },
    done: { done: 3, total: 8 },
    quiet_since: null,
    date: { at: '2026-01-19T00:00:00Z', label: 'Jan 19', source: 'Client email, Dec 16' },
    person_waiting: 'Sam',
    new_count: 2,
    item_refs: [],
    citadel_url: '/projects/p1',
    unit_keys: [],
    ...over,
  };
}

function screenFixture(over: Partial<HubScreen> = {}): HubScreen {
  return {
    run: { id: 'r1', date: '2026-12-17', built_at: '2026-12-17T10:00:00Z', ruleset: 'v1' },
    read_at: '2026-12-17T15:41:00Z',
    timezone: 'America/New_York',
    counts: [
      { key: 'owed', label: 'Owed', figure: '$1,200', line: null, href: '/hub/list/money', failed: false },
      { key: 'agents', label: 'Agents', figure: 'could not read', line: null, href: null, failed: true },
    ],
    containers: [
      container({ key: 'c:incident:s1', kind: 'incident', title: 'Sample site is down', group: 'now', status: { word: 'Down', shape: 'down' }, move: null, done: null, mark: { logo_url: null, logo_dark_url: null, monogram: null, icon: 'incident' } }),
      container({}),
      container({ key: 'c:project:p2', title: 'Second project', internal: true, order: 2, mark: { logo_url: null, logo_dark_url: null, monogram: null, icon: 'project' } }),
    ],
    counted: [
      { key: 'deal', icon: 'deal', internal: false, label: 'Deals', count: 3 },
      { key: 'admin', icon: 'admin', internal: false, label: 'Admin', count: 0 },
    ],
    rest: { waiting_on_others: 5, moving_without_you: 2, held_for_admin_day: 0, put_off: 1 },
    fresh: [{ ref: 'task:abc', kind: 'task', title: 'A new task', container_key: null, url: null, when: '2026-12-17T14:00:00Z' }],
    fresh_more: 4,
    next_day_label: 'Fri, Dec 18',
    ...over,
  };
}

describe('HubCard', () => {
  it('shows kind, title link, status word, move line, foot facts and the two buttons', () => {
    render(<HubCard container={container({})} moveFirst />);
    expect(screen.getByText('Project')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sample project' })).toHaveAttribute('href', '/hub/open/c%3Aproject%3Ap1');
    expect(screen.getByText('Your move')).toBeInTheDocument();
    expect(screen.getByText(/Review the draft/)).toBeInTheDocument();
    expect(screen.getByText('About 15 min')).toBeInTheDocument();
    expect(screen.getByText('2 tasks')).toBeInTheDocument();
    expect(screen.getByText('1 email')).toBeInTheDocument();
    expect(screen.getByText('Jan 19')).toHaveAttribute('title', 'Client email, Dec 16');
    expect(screen.getByText('2 new')).toBeInTheDocument();
    expect(screen.getByText('Waiting on Sam')).toBeInTheDocument();
    expect(screen.getByText('SC')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Not now: Sample project/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /This shouldn’t be here/ })).toBeInTheDocument();
  });

  it('has square corners and no edge stripe classes', () => {
    const { container: root } = render(<HubCard container={container({})} />);
    expect(root.innerHTML).not.toMatch(/rounded-(?!none)|border-l-|border-r-/);
  });

  it('marks an incident with data-incident', () => {
    const { container: root } = render(<HubCard container={container({ kind: 'incident', status: { word: 'Down', shape: 'down' } })} />);
    expect(root.querySelector('[data-incident="true"]')).not.toBeNull();
  });
});

describe('HubMain', () => {
  it('draws the sections, counts, counted cells and the New spot', () => {
    state.shown = screenFixture();
    render(<HubMain />);
    expect(screen.getByRole('heading', { name: 'Citadel' })).toBeInTheDocument();
    expect(screen.getByText(/This morning’s list\. Built/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'The old board' })).toHaveAttribute('href', '/dashboard?view=quest');
    expect(screen.getByText('could not read')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /\$1,200/ })).toHaveAttribute('href', '/hub/list/money');
    expect(screen.getByRole('heading', { name: 'Needs you now' })).toBeInTheDocument();
    expect(screen.getByText('Sample site is down')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByText('2 things picked for today.')).toBeInTheDocument();
    const counted = screen.getByRole('region', { name: 'Everything else that needs you, counted' });
    expect(within(counted).getByRole('link', { name: 'Deals: 3' })).toHaveAttribute('href', '/hub/list/deal');
    expect(within(counted).queryByText('Admin')).toBeNull();
    expect(within(counted).getByText('5 waiting on others. 2 moving without you. 1 put off.')).toBeInTheDocument();
    const fresh = screen.getByRole('region', { name: 'New' });
    expect(within(fresh).getByText('A new task')).toBeInTheDocument();
    expect(within(fresh).getByRole('link', { name: 'and 4 more' })).toHaveAttribute('href', '/hub/list/new');
  });

  it('says the morning list is not built when there is no run', () => {
    state.shown = screenFixture({ run: null, containers: [] });
    render(<HubMain />);
    expect(screen.getAllByText(/This morning’s list is not built yet/).length).toBeGreaterThan(0);
  });

  it('a card Mike put on Today shows before the morning run exists, in its place (task 181b9b49)', () => {
    state.shown = screenFixture({
      run: null,
      containers: [
        container({ key: 'c:item:task:b', title: 'Pinned second', order: null, today_place: 2, pinned: true }),
        container({ key: 'c:item:task:a', title: 'Pinned first', order: null, today_place: 1, pinned: true }),
      ],
    });
    render(<HubMain />);
    expect(screen.getAllByText(/This morning’s list is not built yet/).length).toBeGreaterThan(0);
    const today = screen.getByRole('region', { name: 'Today' });
    const titles = within(today).getAllByText(/Pinned (first|second)/).map((n) => n.textContent);
    expect(titles).toEqual(['Pinned first', 'Pinned second']);
  });

  it('a card Not now opens the sheet with the reasons', () => {
    state.shown = screenFixture();
    render(<HubMain />);
    fireEvent.click(screen.getAllByRole('button', { name: /Not now: Second project/ })[0]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Too big for today' })).toHaveAttribute('aria-pressed', 'false');
  });
});
