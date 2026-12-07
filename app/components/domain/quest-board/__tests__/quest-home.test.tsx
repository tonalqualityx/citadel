import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { QuestBoardResponse, QuestSummary } from '@/lib/quest-board/types';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import boardFixture from './board-states.fixture.json';

/**
 * Mike's Quest Board home, The Arcade (tasks e9886593 and 5a0a0348), drawn from one board that holds every card state. It must show the board
 * in Bast's order, every card the same size, the emergency first with Handled and Not an emergency, a finished card under
 * its finisher, the four tiles and the calendar with its meeting link, and no stock rounded corner or edge stripe on a card.
 */

const board = boardFixture as unknown as QuestBoardResponse;
let shown: QuestBoardResponse = board;
const summary: QuestSummary = {
  date: '2026-11-29',
  money: { total_owed: 8901.06, count: 15, oldest_due: '2020-02-02', oldest_days: 2492, href: '/billing' },
  pipeline: { open_count: 3, open_value: null, by_status: { lead: 1, meeting: 0, proposal: 2, contract: 0 }, href: '/deals' },
  projects: { ready: 0, in_progress: 42, review: 0, queue: 3, suspended: 2, href: '/projects' },
  triage: { count: 32, href: '/dashboard?view=home&tile=triage' },
  content: { stalled: 2, href: '/content?stalled=1' },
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
  useQuestBoard: () => ({ data: shown, isLoading: false, isError: false, refetch: vi.fn() }),
  useQuestSummary: () => ({ data: summary, isLoading: false, isError: false }),
  useQuestPool: () => ({ data: { entries: [finisher] } }),
  useQuestAct: () => ({ mutateAsync: vi.fn() }),
  useQuestPick: () => ({ mutateAsync: vi.fn() }),
  useQuestBoardRefresh: () => vi.fn(),
}));
vi.mock('@/lib/hooks/use-auth', () => ({ useAuth: () => ({ user: { id: '3ecfb7be-20bb-43cb-9b4d-31c44337dc81' }, isLoading: false }) }));
vi.mock('@/lib/hooks/use-home', () => ({ postHomeSend: vi.fn() }));

import { QuestHome as C } from '../QuestHome';

const VERSIONS = { c: C } as const;

function heightTokens(className: string): string {
  return (className.match(/(^|\s)((?:[a-z]+:)?h-\[[^\]]+\])/g) ?? []).map((t) => t.trim()).sort().join(' ');
}

describe.each(Object.entries(VERSIONS))('Quest Board home (version %s, The Arcade)', (slug, QuestHome) => {
  beforeEach(() => {
    vi.clearAllMocks();
    shown = board;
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

  it('labels what a card asks except a plain to-do, since every card on the board is his (task 3d0e45c7)', () => {
    const { container } = render(<QuestHome />);
    expect(container.textContent).not.toMatch(/yours to do/i);
    const cards = Array.from(container.querySelectorAll<HTMLElement>('article[data-slot]'));
    const open = board.items.map((item, i) => ({ item, el: cards[i] })).filter(({ item }) => item.slot !== 'emergency' && item.slot !== 'later' && item.state !== 'finished');
    const decide = open.find(({ item }) => item.ask_kind === 'decide');
    expect(decide).toBeTruthy();
    expect(within(decide!.el).getByText('A call to make')).toBeTruthy();
    const todo = open.find(({ item }) => item.ask_kind === 'do');
    expect(todo).toBeTruthy();
    expect(todo!.el.querySelector('.absolute.bottom-0.right-0')).toBeNull();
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

  it('shows the five tiles and the calendar corner with its meeting link', () => {
    render(<QuestHome />);
    for (const label of ['Owed to us', 'Sales pipeline', 'Projects', 'Triage', 'Content stalled']) expect(screen.getAllByText(new RegExp(label, 'i')).length).toBeGreaterThan(0);
    const joins = screen.getAllByRole('link', { name: /Join/ });
    expect(joins.some((l) => l.getAttribute('href') === 'https://meet.google.com/abc-defg-hij')).toBe(true);
  });

  it('opens each top-row tile on its own page (task bf1c73f0)', () => {
    render(<QuestHome />);
    const href = (name: RegExp) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href(/^Owed to us/i)).toBe('/billing');
    expect(href(/^Sales pipeline/i)).toBe('/deals');
    expect(href(/^Projects/i)).toBe('/projects');
    expect(href(/^Triage/i)).toBe('/dashboard?view=home&tile=triage');
    expect(href(/^Content stalled/i)).toBe('/content?stalled=1');
    expect(href(/^Today$/i)).toBe('/dashboard?view=home&tile=today');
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
  it('The Arcade shows Reshi against the Backlog with the minutes left to win', () => {
    render(<C />);
    expect(screen.getByText('THE BACKLOG')).toBeTruthy();
    expect(screen.getByText(`${board.battle.goal_minutes - board.battle.done_minutes} min to win`)).toBeTruthy();
  });
});

describe('the morning run groups (priority-rework spec 8.6, task 67eb8b4b)', () => {
  const ids = board.items.map((c) => c.id);
  const grouped: QuestBoardResponse = {
    ...board,
    sections: [
      { key: 'now', label: 'Needs you now', item_ids: [ids[0]] },
      { key: 'today', label: 'Today', item_ids: ids.slice(1, 3) },
      { key: 'quick', label: 'Quick ones', item_ids: ids.slice(3, 4) },
      { key: 'other', label: 'Also on your board', item_ids: ids.slice(4) },
    ],
    closing: 'Everything else is moving without you (4) or waiting on someone else (6).',
  };

  beforeEach(() => {
    shown = grouped;
  });

  it('shows each group as a headed row, in the run order, every card once with its board number', () => {
    const { container } = render(<C />);
    const groups = Array.from(container.querySelectorAll<HTMLElement>('section[data-group]'));
    expect(groups.map((g) => g.getAttribute('data-group'))).toEqual(['now', 'today', 'quick', 'other']);
    expect(groups.map((g) => g.querySelector('h2')?.textContent)).toEqual(['NEEDS YOU NOW 1', 'TODAY 2', 'QUICK ONES 1', `ALSO ON YOUR BOARD ${ids.length - 4}`]);
    const today = Array.from(groups[1].querySelectorAll<HTMLElement>('li[data-card-id]')).map((li) => li.getAttribute('data-card-id'));
    expect(today).toEqual(ids.slice(1, 3));
    expect(container.querySelectorAll('article[data-slot]')).toHaveLength(board.items.length);
    expect(within(groups[2]).getByText('4')).toBeTruthy();
  });

  it('closes with the line from the run counts', () => {
    render(<C />);
    expect(screen.getByText(grouped.closing!)).toBeTruthy();
    shown = board;
  });

  it('keeps the one row when no run placed the cards', () => {
    shown = board;
    const { container } = render(<C />);
    expect(container.querySelector('section[data-group]')).toBeNull();
    expect(container.querySelectorAll('article[data-slot]')).toHaveLength(board.items.length);
  });
});

describe('every card has a way to dig deeper, with visible answer buttons (task c7bf76df)', () => {
  const long = [
    { id: 'hosted', label: 'Hosted secure form, about $1,100 plus $99 a month', consequence: 'Live in a week; the client pays a monthly fee for the form host.' },
    { id: 'wpform', label: 'Form on their WordPress site, about $1,400 after the theme is fixed', consequence: 'No monthly fee, but it waits on the theme repair.' },
    { id: 'portal', label: 'Login portal on their WordPress site, $3,000 to $4,000 after the theme is fixed', consequence: 'Sellers log in to upload; the biggest build of the three.' },
  ];
  const q = board.items[1];
  const question: QuestBoardResponse['items'][number] = {
    ...q,
    title: 'Which secure seller form should your estimate to Kue recommend?',
    actions: [
      ...long.map((o) => ({ id: 'answer', label: o.label, option_id: o.id, ...(o.id === 'wpform' ? { recommended: true } : {}) })),
      { id: 'talk', label: 'Talk it through' },
      { id: 'not_today', label: 'Not today' },
      { id: 'tomorrow', label: 'Tomorrow' },
    ],
    question: {
      state: 'open',
      what_it_is: 'MN Title needs a safe way for sellers to send their details.',
      options: long.map((o) => ({ ...o, recommended: o.id === 'wpform' })),
      recommend_why: 'It costs the client nothing each month.',
    },
  };
  const thread: QuestBoardResponse['items'][number] = {
    ...board.items[4],
    title: 'Reply to Ashlei Rolloff: Professional Liability Insurance',
    links: [
      { label: 'The email thread', href: 'https://mail.google.com/mail/u/?authuser=mike%40example.test#all/abc' },
      { label: 'Open the card', href: '/tasks/a754cbcc-8a23-4455-b78f-b03a66838858' },
    ],
    actions: [{ id: 'done', label: 'Done' }, { id: 'open', label: 'Open', href: 'https://mail.google.com/mail/u/?authuser=mike%40example.test#all/abc' }, { id: 'talk', label: 'Talk it through' }, { id: 'tomorrow', label: 'Tomorrow' }],
    question: null,
    email: {
      from: 'Ashlei Rolloff',
      subject: 'Professional Liability Insurance',
      messages: [{ from: 'Ashlei Rolloff', gist: 'Needs your E&O certificate by December 15.', received_at: '2026-12-07T12:46:09.445Z' }],
      bast_read: 'She needs the certificate and an answer on workers comp.',
      suggested_answer: null,
      draft_text: null,
    },
  };

  beforeEach(() => {
    shown = { ...board, items: board.items.map((c, i) => (i === 1 ? question : i === 4 ? thread : c)) };
  });

  const cardEl = (container: HTMLElement, title: string) =>
    Array.from(container.querySelectorAll<HTMLElement>('article[data-slot]')).find((el) => el.textContent?.includes(title))!;

  it('draws each option as a whole button that wraps, the recommended one marked', () => {
    const { container } = render(<C />);
    const el = cardEl(container, question.title);
    const box = el.querySelector<HTMLElement>('[data-quest-options]');
    expect(box).not.toBeNull();
    // No fixed height that hides the options: the box grows to its content up to a scroll limit.
    expect(box!.className).not.toMatch(/(^|\s)h-\[/);
    for (const o of long) {
      const btn = within(box!).getByRole('button', { name: new RegExp(o.label.replace(/[$]/g, '\\$')) });
      expect(btn.className).not.toMatch(/(^|\s)h-8(\s|$)/);
      expect(btn.className).toMatch(/w-full/);
    }
    const rec = box!.querySelector('[data-recommended]');
    expect(rec?.textContent).toContain(long[1].label);
    expect(rec?.textContent).toContain('Recommended');
  });

  it('opens the details box with what the question is about and each option explained', () => {
    const { container } = render(<C />);
    fireEvent.click(within(cardEl(container, question.title)).getByRole('button', { name: 'Details' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('MN Title needs a safe way for sellers to send their details.')).toBeTruthy();
    for (const o of long) {
      expect(within(dialog).getByText(o.label)).toBeTruthy();
      expect(within(dialog).getByText(o.consequence)).toBeTruthy();
    }
    expect(within(dialog).getAllByRole('button', { name: 'Choose this' })).toHaveLength(3);
    expect(within(dialog).getByText('It costs the client nothing each month.')).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: 'Open the card' }).getAttribute('href')).toBe('/tasks/x');
  });

  it('gives an email card its thread and its card, on the card and in the details box', () => {
    const { container } = render(<C />);
    const el = cardEl(container, thread.title);
    expect(within(el).getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(thread.links[0].href);
    expect(within(el).getByRole('link', { name: 'The email thread' }).getAttribute('target')).toBe('_blank');
    fireEvent.click(within(el).getByRole('button', { name: 'Details' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('link', { name: /The email thread/ }).getAttribute('href')).toBe(thread.links[0].href);
    expect(within(dialog).getByRole('link', { name: 'Open the card' }).getAttribute('href')).toBe('/tasks/a754cbcc-8a23-4455-b78f-b03a66838858');
    // The email's own details, so the box is the details card even when no card was filed for the thread.
    expect(within(dialog).getByText('Ashlei Rolloff: Professional Liability Insurance')).toBeTruthy();
    expect(within(dialog).getByText('Needs your E&O certificate by December 15.')).toBeTruthy();
    expect(within(dialog).getByText('She needs the certificate and an answer on workers comp.')).toBeTruthy();
  });

  it('puts a Details button on every open card', () => {
    const { container } = render(<C />);
    const open = Array.from(container.querySelectorAll<HTMLElement>('article[data-slot]')).filter((el) => el.getAttribute('data-slot') !== 'finished');
    open.forEach((el) => expect(within(el).getByRole('button', { name: 'Details' })).toBeTruthy());
  });
});
