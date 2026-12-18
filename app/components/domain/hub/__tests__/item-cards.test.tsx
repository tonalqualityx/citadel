/**
 * The items on a card's own screen are cards of readable width, not full-width rows (task 96cf1e22): each item is its own
 * square card with its kind tint and icon, carries the client's mark when the screen is one client's work, and the cards sit
 * in columns no wider than a readable line. Synthetic fixtures only.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import type { HubContainer, HubContainerScreen } from '@/lib/hub/types';

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/contexts/task-peek-context', () => ({
  TaskPeekProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTaskPeek: () => ({ openTaskPeek: vi.fn() }),
}));
const mutation = vi.hoisted(() => () => ({ mutate: () => {}, mutateAsync: () => {}, isPending: false }));
vi.mock('@/lib/hooks/use-hub', () => ({
  useHubChangeWatch: () => undefined,
  useHub: () => ({ data: null, error: null, isLoading: false, refetch: vi.fn() }),
  isHubNotFound: () => false,
  useHubNotNow: mutation,
  useHubWrong: mutation,
  useHubUndo: mutation,
  useHubAnswer: mutation,
  useCloseIncident: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { HubContainerBody } from '../HubContainerView';
import type { HubItem } from '@/lib/hub/types';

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
    move: null,
    inside: { tasks: 1, questions: 0, emails: 0 },
    done: null,
    quiet_since: null,
    date: null,
    person_waiting: null,
    new_count: 0,
    item_refs: [],
    citadel_url: '/projects/p1',
    unit_keys: [],
    ...over,
  };
}


function item(over: Partial<HubItem>): HubItem {
  return {
    ref: 'task:t1', type: 'task', title: 'Sample task', detail: 'A short summary.', minutes: null, client: 'Sample Client', project: 'Sample project',
    from: null, received: null, options: [], answer_route: null, answer_version: null, thread_url: null, citadel_url: null, task_id: 't1',
    bumps: 0, date: null, draft_ready: false, is_new: false, ...over,
  };
}

function screen(c: HubContainer, items: HubItem[]): HubContainerScreen {
  return {
    container: c,
    items,
    sections: [
      { key: 'ready', title: 'Ready for you', item_refs: items.filter((i) => i.type !== 'email').map((i) => i.ref) },
      { key: 'emails', title: 'Emails', item_refs: items.filter((i) => i.type === 'email').map((i) => i.ref) },
    ],
    read_at: '2026-12-17T15:00:00Z',
    timezone: 'UTC',
  };
}

const LOGO = { logo_url: 'https://example.test/logo.png', logo_dark_url: null, monogram: 'SC', icon: 'project' as const };
const ITEMS = [item({}), item({ ref: 'question:q1', type: 'question', title: 'A question', task_id: null }), item({ ref: 'thread:e1', type: 'email', title: 'An email', task_id: null })];

describe('items on a card\'s own screen', () => {
  it('draws every item in every list as its own tinted card, not a row', () => {
    const { container: root } = render(<HubContainerBody screen={screen(container({ mark: LOGO }), ITEMS)} timezone="UTC" />);
    expect(root.querySelector('.hub-rows')).toBeNull();
    expect(root.querySelector('.hub-row')).toBeNull();
    const lists = root.querySelectorAll('section.hub-section ul.hub-item-cards');
    expect(lists.length).toBe(2);
    const cards = root.querySelectorAll('ul.hub-item-cards > li.hub-card.hub-item');
    expect(cards.length).toBe(3);
    expect([...cards].map((c) => c.getAttribute('data-tint'))).toEqual(['task', 'task', 'email']);
    for (const c of cards) {
      const tile = c.querySelector(':scope > .hub-card-head .hub-tile');
      expect(tile).not.toBeNull();
      expect(tile?.getAttribute('data-tint')).toBe(c.getAttribute('data-tint'));
    }
  });

  it('puts the client\'s logo on each item card of one client\'s screen, the monogram when there is no logo', () => {
    const logo = render(<HubContainerBody screen={screen(container({ mark: LOGO }), ITEMS)} timezone="UTC" />);
    for (const c of logo.container.querySelectorAll('li.hub-item')) {
      expect(c.querySelector(':scope > .hub-card-head')?.lastElementChild?.classList.contains('hub-card-logo')).toBe(true);
    }
    logo.unmount();
    const mono = render(<HubContainerBody screen={screen(container({}), ITEMS)} timezone="UTC" />);
    expect(mono.container.querySelector('li.hub-item .hub-card-mono')?.textContent).toBe('SC');
    mono.unmount();
  });

  it('shows no mark on items of a screen that mixes clients or is our own work', () => {
    const person = render(<HubContainerBody screen={screen(container({ kind: 'person', client: null, mark: LOGO }), ITEMS)} timezone="UTC" />);
    expect(person.container.querySelector('li.hub-item .hub-card-logo, li.hub-item .hub-card-mono')).toBeNull();
    person.unmount();
    const own = render(<HubContainerBody screen={screen(container({ internal: true, client: null }), ITEMS)} timezone="UTC" />);
    expect(own.container.querySelector('li.hub-item .hub-card-mono')).toBeNull();
    own.unmount();
  });

  it('keeps the cards to a readable width, square, with no edge stripe', () => {
    const css = readFileSync(path.join(__dirname, '..', 'hub-tokens.css'), 'utf8');
    expect(css).toMatch(/\.hub-item-cards \{[^}]*display: grid;[^}]*minmax\(min\(100%, 22rem\), 1fr\)/);
    expect(css).toMatch(/\.hub-item \{[^}]*max-width: 40rem;/);
    const itemRules = css.split('\n').filter((l) => l.includes('.hub-item'));
    for (const l of itemRules) {
      expect(l).not.toMatch(/border-radius:\s*(?!0)/);
      expect(l).not.toMatch(/border-(left|right|top|bottom)/);
      expect(l).not.toMatch(/box-shadow/);
    }
  });
});
