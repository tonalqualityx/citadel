/**
 * Kind tints on the hub (task 0160bfde): each kind of card has its own quiet tint, used the same way on every card, row and
 * count, and the tint carries over to the screen a card opens into. Synthetic fixtures only.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import type { HubContainer, HubContainerScreen, HubItem, HubKind, HubScreen } from '@/lib/hub/types';
import { HUB_TINTS, containerTint, countTint, freshTint, itemTint, listKind } from '@/lib/hub/tint';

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
  useCloseIncident: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { HubCard } from '../HubCard';
import { HubContainerBody } from '../HubContainerView';
import { HubItemRow } from '../HubItemRow';
import { HubMain } from '../HubMain';
import { NewRow } from '../HubNewSpot';

const KINDS: HubKind[] = ['incident', 'deal', 'project', 'client', 'person', 'item', 'admin', 'emails', 'money'];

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
    ref: 'task:t1', type: 'task', title: 'Sample row', detail: null, minutes: null, client: null, project: null, from: null, received: null,
    options: [], answer_route: null, answer_version: null, thread_url: null, citadel_url: null, task_id: null, bumps: 0, date: null,
    draft_ready: false, is_new: false, ...over,
  };
}

describe('kind tints', () => {
  it('gives the seven named kinds seven different tints', () => {
    const named = [
      containerTint('deal'),
      containerTint('project'),
      containerTint('emails'),
      containerTint('incident'),
      containerTint('money'),
      itemTint({ type: 'task', ref: 'task:t1' }),
      itemTint({ type: 'report', ref: 'report:r1' }),
    ];
    expect(new Set(named).size).toBe(7);
  });

  it('uses the same tint for the same kind wherever it shows', () => {
    expect(itemTint({ type: 'email', ref: 'thread:x' })).toBe(containerTint('emails'));
    expect(freshTint('arrival')).toBe(containerTint('emails'));
    expect(freshTint('report')).toBe(itemTint({ type: 'report', ref: 'report:r1' }));
    expect(freshTint('task')).toBe(containerTint('item'));
    expect(itemTint({ type: 'task', ref: 'site:s1' })).toBe(containerTint('incident'));
    expect(countTint('owed')).toBe(containerTint('money'));
    expect(countTint('ready_to_invoice')).toBe(containerTint('money'));
    expect(countTint('sales')).toBe(containerTint('deal'));
    expect(countTint('projects')).toBe(containerTint('project'));
    expect(countTint('agents')).toBeNull();
    for (const k of KINDS) expect(HUB_TINTS).toContain(containerTint(k));
  });

  it('tints every card kind, and its icon tile, with its own tint', () => {
    for (const kind of KINDS) {
      const { container: root, unmount } = render(<HubCard container={container({ kind, key: `c:${kind}:1` })} />);
      const card = root.querySelector('article.hub-card');
      expect(card?.getAttribute('data-tint')).toBe(containerTint(kind));
      expect(card?.querySelector('.hub-tile')?.getAttribute('data-tint')).toBe(containerTint(kind));
      unmount();
    }
  });

  it('carries the card tint over to the screen it opens into', () => {
    for (const kind of ['project', 'deal', 'emails', 'client'] as HubKind[]) {
      const c = container({ kind, key: `c:${kind}:1` });
      const { container: root, unmount } = render(<HubCard container={c} />);
      const cardTint = root.querySelector('article.hub-card')?.getAttribute('data-tint');
      unmount();
      const screenData: HubContainerScreen = { container: c, items: [], sections: [], read_at: '2026-12-17T15:00:00Z', timezone: 'UTC' };
      const inner = render(<HubContainerBody screen={screenData} timezone="UTC" />);
      const header = inner.container.querySelector('header.hub-card');
      expect(header?.getAttribute('data-tint')).toBe(cardTint);
      inner.unmount();
    }
  });

  it('tints a row and a New line by the kind of thing it is', () => {
    const cases: [HubItem, string][] = [
      [item({ type: 'email', ref: 'thread:t1' }), 'email'],
      [item({ type: 'report', ref: 'report:r1' }), 'report'],
      [item({ type: 'task', ref: 'task:t1' }), 'task'],
      [item({ type: 'task', ref: 'site:s1' }), 'incident'],
    ];
    for (const [i, tint] of cases) {
      const { container: root, unmount } = render(<ul><HubItemRow item={i} /></ul>);
      expect(root.querySelector('.hub-row-label .hub-tile')?.getAttribute('data-tint')).toBe(tint);
      unmount();
    }
    const { container: root } = render(<ul><NewRow fresh={{ ref: 'report:r1', kind: 'report', title: 'A report', container_key: null, url: 'https://reports.example.test/r', when: '2026-12-17T14:00:00Z' }} timezone="UTC" /></ul>);
    expect(root.querySelector('.hub-tile')?.getAttribute('data-tint')).toBe('report');
  });

  it('tints the count cards and the counted cells on the main screen', () => {
    const data: HubScreen = {
      run: { id: 'r1', date: '2026-12-17', built_at: '2026-12-17T10:00:00Z', ruleset: 'v1' },
      read_at: '2026-12-17T15:41:00Z',
      timezone: 'America/New_York',
      counts: [
        { key: 'owed', label: 'Owed', figure: '$1,200', line: null, href: '/hub/list/money', failed: false },
        { key: 'agents', label: 'Agents', figure: '2', line: null, href: null, failed: false },
      ],
      containers: [],
      counted: [{ key: 'deal', icon: 'deal', internal: false, label: 'Deals', count: 3 }],
      rest: { waiting_on_others: 0, moving_without_you: 0, held_for_admin_day: 0, put_off: 0 },
      fresh: [],
      fresh_more: 0,
      next_day_label: 'Fri, Dec 18',
    };
    state.shown = data;
    const { container: root } = render(<HubMain />);
    expect(root.querySelector('[data-count="owed"]')?.getAttribute('data-tint')).toBe('money');
    expect(root.querySelector('[data-count="agents"]')?.hasAttribute('data-tint')).toBe(false);
    expect(root.querySelector('a.hub-cell')?.getAttribute('data-tint')).toBe('deal');
  });
});

describe('kind tint styles', () => {
  const css = readFileSync(path.join(__dirname, '..', 'hub-tokens.css'), 'utf8');

  it('defines an ink for every tint in the light and the dark themes', () => {
    for (const t of HUB_TINTS) {
      expect(css).toMatch(new RegExp(`\\[data-hub\\] \\[data-tint="${t}"\\] \\{ --k-ink:`));
      if (t !== 'incident') {
        expect(css).toMatch(new RegExp(`\\.theme-dark \\[data-hub\\] \\[data-tint="${t}"\\] \\{ --k-ink:`));
        expect(css).toMatch(new RegExp(`prefers-color-scheme: dark[\\s\\S]*\\[data-tint="${t}"\\] \\{ --k-ink:`));
      }
    }
  });

  it('keeps tinted cards square, with a full hairline and no edge stripe', () => {
    const tintRules = css.split('\n').filter((l) => l.includes('[data-tint'));
    expect(tintRules.length).toBeGreaterThan(0);
    for (const l of tintRules) {
      expect(l).not.toMatch(/border-radius:\s*(?!0)/);
      expect(l).not.toMatch(/border-(left|right|top|bottom)/);
      expect(l).not.toMatch(/box-shadow/);
    }
    expect(css).toMatch(/\.hub-card\[data-tint\][^{]*\{ background: color-mix\(in srgb, var\(--k-ink\) 6%, var\(--bg-elevated\)\); border-color:/);
  });
});

describe('list screens', () => {
  it('a deal list with no current deal cards still carries the deal tint, on its heading and on each open deal', async () => {
    const { HubListBody } = await import('../HubListView');
    const { container: root } = render(
      <HubListBody
        kind="deal"
        list={{
          key: 'deal',
          title: 'Deals',
          containers: [],
          others: [{ id: 'a1', name: 'Sample deal', client: 'Sample Client', stage: 'Proposal sent', url: '/accords/a1' }],
          read_at: '2026-12-17T15:00:00Z',
          timezone: 'UTC',
        }}
      />,
    );
    expect(root.querySelector('h1 .hub-tile')?.getAttribute('data-tint')).toBe('deal');
    expect(root.querySelector('.hub-rows .hub-row .hub-tile')?.getAttribute('data-tint')).toBe('deal');
  });

  it('gives every list its kind tint, and none to the mixed New list', () => {
    expect(listKind('deal')?.kind).toBe('deal');
    expect(listKind('money')?.kind).toBe('money');
    expect(listKind('emails')?.kind).toBe('emails');
    expect(listKind('own')).toEqual({ kind: 'project', internal: true });
    expect(listKind('new')).toBeNull();
  });
});
