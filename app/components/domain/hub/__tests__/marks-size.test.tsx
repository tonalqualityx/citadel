/**
 * Larger client logos and kind icons on the hub (task b72f103e): the card's mark sits at the end of its head row and takes
 * only its own width; the header of a card's own screen carries a much larger mark in its corner, and reserves room for it
 * only when there is one. Synthetic fixtures only.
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

import { HubCard } from '../HubCard';
import { HubContainerBody } from '../HubContainerView';
import { hasLogoMark } from '../HubMarks';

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

function screen(c: HubContainer): HubContainerScreen {
  return { container: c, items: [], sections: [], read_at: '2026-12-17T15:00:00Z', timezone: 'UTC' };
}

const LOGO = { logo_url: 'https://example.test/logo.png', logo_dark_url: null, monogram: 'SC', icon: 'project' as const };

describe('card marks', () => {
  it('puts the logo at the end of the head row, after the kind tile and label', () => {
    const { container: root } = render(<HubCard container={container({ mark: LOGO })} />);
    const head = root.querySelector('article.hub-card > .hub-card-head');
    expect(head?.querySelector('.hub-card-id .hub-tile')).not.toBeNull();
    expect(head?.lastElementChild?.classList.contains('hub-card-logo')).toBe(true);
  });

  it('puts the monogram in the same place when there is no logo', () => {
    const { container: root } = render(<HubCard container={container({})} />);
    const head = root.querySelector('article.hub-card > .hub-card-head');
    expect(head?.lastElementChild?.classList.contains('hub-card-mono')).toBe(true);
    expect(head?.lastElementChild?.textContent).toBe('SC');
  });

  it('marks the screen header as the large one, and reserves room only when it has a mark', () => {
    const withLogo = render(<HubContainerBody screen={screen(container({ mark: LOGO }))} timezone="UTC" />);
    const header = withLogo.container.querySelector('header.hub-card');
    expect(header?.getAttribute('data-hero')).toBe('true');
    expect(header?.getAttribute('data-has-mark')).toBe('true');
    expect(header?.querySelector(':scope > .hub-card-logo')).not.toBeNull();
    withLogo.unmount();

    const internal = render(<HubContainerBody screen={screen(container({ internal: true, client: null }))} timezone="UTC" />);
    expect(internal.container.querySelector('header.hub-card')?.getAttribute('data-has-mark')).toBe('false');
    internal.unmount();
  });

  it('knows when a mark is drawn', () => {
    expect(hasLogoMark(LOGO, true)).toBe(true);
    expect(hasLogoMark({ ...LOGO, logo_url: null }, false)).toBe(true);
    expect(hasLogoMark({ ...LOGO, logo_url: null }, true)).toBe(false);
    expect(hasLogoMark({ ...LOGO, logo_url: null, monogram: null }, false)).toBe(false);
  });

  it('sizes the tile, logo and monogram a step up, and the screen header much larger', () => {
    const css = readFileSync(path.join(__dirname, '..', 'hub-tokens.css'), 'utf8');
    expect(css).toMatch(/\.hub-tile \{[^}]*width: 32px; height: 32px;/);
    expect(css).toMatch(/\.hub-card-logo \{[^}]*max-height: 44px;/);
    expect(css).toMatch(/\.hub-card-mono \{[^}]*width: 44px; height: 44px;/);
    expect(css).toMatch(/\[data-hero="true"\] > \.hub-card-logo \{[^}]*max-height: 88px;/);
    expect(css).toMatch(/\[data-hero="true"\] > \.hub-card-mono \{[^}]*width: 88px; height: 88px;/);
  });
});
