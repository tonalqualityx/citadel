/**
 * The content pipeline screen (task 9e87ba96; spec 10): it loads the board, every filter writes the URL the read uses, an
 * auto-publishing pipeline shows no review column, no element on the screen approves anything, and the stalled count links
 * open the screen filtered to stalled.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { boardFixture, PIECES } from '@/lib/content-pipeline/__tests__/screen-fixture';
import type { ScreenFilters } from '@/lib/content-pipeline/screen';

const h = vi.hoisted(() => ({
  search: new URLSearchParams(),
  replace: vi.fn(),
  lastFilters: null as unknown,
  data: null as unknown,
  isPmOrAdmin: true,
  stalledCount: { data: 3 as number | undefined, isError: false },
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => h.search,
  usePathname: () => '/content',
  useRouter: () => ({ replace: h.replace, push: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-auth', () => ({ useAuth: () => ({ isPmOrAdmin: h.isPmOrAdmin, isLoading: false }) }));
vi.mock('@/lib/hooks/use-content-pipeline', () => ({
  useContentPipeline: (f: ScreenFilters) => {
    h.lastFilters = f;
    return { data: h.data, isLoading: false, isError: false };
  },
  useContentStalledCount: () => h.stalledCount,
}));

import { ContentPipelineScreen } from '../ContentPipelineScreen';
import { ContentStalledStat } from '../ContentStalledStat';

const columns = () => [...document.querySelectorAll<HTMLElement>('[data-column]')].map((el) => el.dataset.column);

beforeEach(() => {
  h.search = new URLSearchParams();
  h.replace.mockReset();
  h.data = boardFixture();
  h.isPmOrAdmin = true;
});

describe('ContentPipelineScreen', () => {
  it('shows every piece as a card in its phase column, with the review column and whose approval it is', () => {
    render(<ContentPipelineScreen />);
    expect(screen.getByRole('heading', { name: 'Content pipeline' })).toBeInTheDocument();
    for (const p of PIECES) expect(document.querySelector(`[data-ref="${p.ref}"]`)).not.toBeNull();
    expect(columns()).toContain('review');
    const review = screen.getByRole('region', { name: 'Review' });
    expect(within(review).getByText(/Approval belongs to Editor/)).toBeInTheDocument();
    expect(screen.getByText('4 pieces in production, 1 stalled')).toBeInTheDocument();
  });

  it('marks a stalled card with how long and why, on a tinted ground with a full hairline and square corners', () => {
    render(<ContentPipelineScreen />);
    const card = document.querySelector<HTMLElement>('[data-ref="troubador:article:a2"]')!;
    expect(card.dataset.stalled).toBe('true');
    expect(within(card).getByRole('status')).toHaveTextContent('Stalled 3 days: No progress from Troubador worker and publish driver for 3 days');
    expect(card.className).toMatch(/(^|\s)border(\s|$)/);
    expect(card.className).not.toMatch(/(^|\s)rounded/);
    expect(card.className).not.toMatch(/border-[lrtb]-/);
  });

  it('with an auto-publishing pipeline chosen there is no review column and no approval line', () => {
    h.search = new URLSearchParams('pipeline=knt');
    h.data = boardFixture(PIECES.filter((p) => p.pipeline === 'knt'));
    render(<ContentPipelineScreen />);
    expect(columns()).toEqual(['knt:research', 'knt:writing', 'knt:deploy', 'knt:live_check', 'knt:published']);
    expect(screen.queryByText(/Approval belongs to/)).toBeNull();
    expect((h.lastFilters as ScreenFilters).pipeline).toBe('knt');
  });

  it('no element on the screen approves anything: no buttons on the board, cards only open their record', () => {
    render(<ContentPipelineScreen />);
    const board = screen.getByTestId('content-board');
    expect(within(board).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /approve|publish/i })).toBeNull();
    const links = within(board).getAllByRole('link');
    expect(links.some((l) => l.getAttribute('href') === '/troubador/runs/r1')).toBe(true);
  });

  it('each filter writes the URL the read uses', () => {
    render(<ContentPipelineScreen />);
    const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    pick('Client', 'c-hb');
    expect(h.replace).toHaveBeenLastCalledWith('/content?client_id=c-hb', { scroll: false });
    pick('Publication', 'knt');
    expect(h.replace).toHaveBeenLastCalledWith('/content?pipeline=knt', { scroll: false });
    pick('Content type', 'article');
    expect(h.replace).toHaveBeenLastCalledWith('/content?type=article', { scroll: false });
    pick('Stage', 'review');
    expect(h.replace).toHaveBeenLastCalledWith('/content?stage=review', { scroll: false });
    pick('Who holds it', 'u-mike');
    expect(h.replace).toHaveBeenLastCalledWith('/content?holder=u-mike', { scroll: false });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Stalled only' }));
    expect(h.replace).toHaveBeenLastCalledWith('/content?stalled=1', { scroll: false });
  });

  it('opened from a stalled count, it reads the board filtered to stalled', () => {
    h.search = new URLSearchParams('stalled=1');
    h.data = boardFixture(PIECES.filter((p) => p.stalled));
    render(<ContentPipelineScreen />);
    expect((h.lastFilters as ScreenFilters).stalled).toBe(true);
    expect(screen.getByRole('checkbox', { name: 'Stalled only' })).toHaveAttribute('aria-checked', 'true');
    expect(document.querySelectorAll('[data-ref]')).toHaveLength(1);
  });

  it('is for project managers and admins only', () => {
    h.isPmOrAdmin = false;
    render(<ContentPipelineScreen />);
    expect(screen.queryByTestId('content-board')).toBeNull();
  });
});

describe('ContentStalledStat (the classic Overlook card)', () => {
  it('links to the screen filtered to stalled, and shows a zero rather than hiding', () => {
    h.stalledCount = { data: 0, isError: false };
    render(<ContentStalledStat />);
    const link = screen.getByTestId('content-stalled-stat');
    expect(link).toHaveAttribute('href', '/content?stalled=1');
    expect(link).toHaveTextContent('Content stalled0');
    expect(link.className).not.toMatch(/(^|\s)rounded/);
  });

  it('is left out when the count cannot be read', () => {
    h.stalledCount = { data: undefined, isError: true };
    const { container } = render(<ContentStalledStat />);
    expect(container).toBeEmptyDOMElement();
  });
});
