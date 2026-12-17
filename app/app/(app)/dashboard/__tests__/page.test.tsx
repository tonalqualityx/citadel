import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  prefs: { data: undefined as unknown, isLoading: false, isError: false },
  search: new URLSearchParams(),
}));

vi.mock('next/navigation', () => ({ useSearchParams: () => h.search }));
vi.mock('@/lib/hooks/use-preferences', () => ({ usePreferences: () => h.prefs }));
vi.mock('@/lib/hooks/use-dashboard', () => ({
  useDashboard: () => ({
    data: { kind: 'tech' },
    isLoading: false,
    error: null,
    loadMore: vi.fn(),
    isLoadingMore: false,
  }),
  isTechDashboard: () => true,
  isPmDashboard: () => false,
  isAdminDashboard: () => false,
}));
vi.mock('@/components/domain/dashboard/tech-overlook', () => ({
  TechOverlook: () => <div>overlook-screen</div>,
}));
vi.mock('@/components/domain/dashboard/pm-overlook', () => ({ PmOverlook: () => null }));
vi.mock('@/components/domain/dashboard/admin-overlook', () => ({ AdminOverlook: () => null }));
vi.mock('@/components/domain/home/HomeScreen', () => ({
  HomeScreen: ({ initialTile }: { initialTile?: string | null }) => <div>home-screen{initialTile ? ` tile=${initialTile}` : ''}</div>,
}));
vi.mock('@/components/domain/quest-board/QuestHome', () => ({
  QuestHome: () => <div>quest-board</div>,
}));
vi.mock('@/components/domain/hub/HubMain', () => ({
  HubMain: () => <div>hub-screen</div>,
}));

import DashboardRoute from '../page';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  h.prefs = { data: undefined, isLoading: false, isError: false };
  h.search = new URLSearchParams();
});

describe('/dashboard switch', () => {
  it('shows the Overlook when home_view is overlook', async () => {
    h.prefs = { data: { preferences: { home_view: 'overlook' } }, isLoading: false, isError: false };
    render(<DashboardRoute />);
    expect(await screen.findByText('overlook-screen')).toBeTruthy();
    expect(screen.queryByText('home-screen')).toBeNull();
  });

  it('shows the Overlook when home_view is missing', async () => {
    h.prefs = { data: { preferences: {} }, isLoading: false, isError: false };
    render(<DashboardRoute />);
    expect(await screen.findByText('overlook-screen')).toBeTruthy();
    expect(screen.queryByText('home-screen')).toBeNull();
  });

  it('shows the Overlook when the preferences request errors', async () => {
    h.prefs = { data: undefined, isLoading: false, isError: true };
    render(<DashboardRoute />);
    expect(await screen.findByText('overlook-screen')).toBeTruthy();
    expect(screen.queryByText('home-screen')).toBeNull();
  });

  it('shows neither screen while preferences load', () => {
    h.prefs = { data: undefined, isLoading: true, isError: false };
    render(<DashboardRoute />);
    expect(screen.queryByText('overlook-screen')).toBeNull();
    expect(screen.queryByText('home-screen')).toBeNull();
  });

  it('shows HomeScreen when home_view is home', async () => {
    h.prefs = { data: { preferences: { home_view: 'home' } }, isLoading: false, isError: false };
    render(<DashboardRoute />);
    expect(await screen.findByText('home-screen')).toBeTruthy();
    expect(screen.queryByText('overlook-screen')).toBeNull();
  });

  it('shows the Overlook for home plus ?view=overlook', async () => {
    h.prefs = { data: { preferences: { home_view: 'home' } }, isLoading: false, isError: false };
    h.search = new URLSearchParams('view=overlook');
    render(<DashboardRoute />);
    expect(await screen.findByText('overlook-screen')).toBeTruthy();
    expect(screen.queryByText('home-screen')).toBeNull();
  });

  // Quest Board home switch (task 5a0a0348; spec 3.19).
  it('shows the Quest Board when home_view is quest', async () => {
    h.prefs = { data: { preferences: { home_view: 'quest' } }, isLoading: false, isError: false };
    render(<DashboardRoute />);
    expect(await screen.findByText('quest-board')).toBeTruthy();
    expect(screen.queryByText('overlook-screen')).toBeNull();
    expect(screen.queryByText(/home-screen/)).toBeNull();
  });

  it('opens the Overlook for quest plus ?view=overlook', async () => {
    h.prefs = { data: { preferences: { home_view: 'quest' } }, isLoading: false, isError: false };
    h.search = new URLSearchParams('view=overlook');
    render(<DashboardRoute />);
    expect(await screen.findByText('overlook-screen')).toBeTruthy();
    expect(screen.queryByText('quest-board')).toBeNull();
  });

  it('opens today\'s HomeScreen for quest plus ?view=home, on the tile the link names', async () => {
    h.prefs = { data: { preferences: { home_view: 'quest' } }, isLoading: false, isError: false };
    h.search = new URLSearchParams('view=home&tile=triage');
    render(<DashboardRoute />);
    expect(await screen.findByText('home-screen tile=triage')).toBeTruthy();
    expect(screen.queryByText('quest-board')).toBeNull();
  });

  it('never shows the Quest Board to a user on overlook or home, whatever the link says', async () => {
    for (const home_view of ['overlook', 'home'] as const) {
      for (const q of ['', 'view=home', 'view=quest']) {
        h.prefs = { data: { preferences: { home_view } }, isLoading: false, isError: false };
        h.search = new URLSearchParams(q);
        const { unmount } = render(<DashboardRoute />);
        expect(await screen.findByText(home_view === 'overlook' ? 'overlook-screen' : /home-screen/)).toBeTruthy();
        expect(screen.queryByText('quest-board')).toBeNull();
        unmount();
      }
    }
  });

  // Dashboard version C as the first screen (task cc3d78d9; spec 8.3).
  it('shows the new dashboard when home_view is hub', async () => {
    h.prefs = { data: { preferences: { home_view: 'hub' } }, isLoading: false, isError: false };
    render(<DashboardRoute />);
    expect(await screen.findByText('hub-screen')).toBeTruthy();
    expect(screen.queryByText('quest-board')).toBeNull();
    expect(screen.queryByText('overlook-screen')).toBeNull();
    expect(screen.queryByText(/home-screen/)).toBeNull();
  });

  it('keeps the old board, today\'s HomeScreen and the Overlook reachable from hub by link', async () => {
    const cases: [string, string | RegExp][] = [
      ['view=quest', 'quest-board'],
      ['view=home&tile=triage', 'home-screen tile=triage'],
      ['view=overlook', 'overlook-screen'],
    ];
    for (const [q, expected] of cases) {
      h.prefs = { data: { preferences: { home_view: 'hub' } }, isLoading: false, isError: false };
      h.search = new URLSearchParams(q);
      const { unmount } = render(<DashboardRoute />);
      expect(await screen.findByText(expected)).toBeTruthy();
      expect(screen.queryByText('hub-screen')).toBeNull();
      unmount();
    }
  });

  it('never shows the new dashboard to a user on overlook, home or quest, whatever the link says', async () => {
    for (const home_view of ['overlook', 'home', 'quest'] as const) {
      for (const q of ['', 'view=home', 'view=quest']) {
        h.prefs = { data: { preferences: { home_view } }, isLoading: false, isError: false };
        h.search = new URLSearchParams(q);
        const { unmount } = render(<DashboardRoute />);
        await screen.findByText(/overlook-screen|home-screen|quest-board/);
        expect(screen.queryByText('hub-screen')).toBeNull();
        unmount();
      }
    }
  });

  it('sends the person to the Overlook when preferences are still loading after 3 seconds', () => {
    vi.useFakeTimers();
    try {
      h.prefs = { data: undefined, isLoading: true, isError: false };
      render(<DashboardRoute />);
      act(() => {
        vi.advanceTimersByTime(2900);
      });
      expect(screen.queryByText('overlook-screen')).toBeNull();
      expect(screen.queryByText('home-screen')).toBeNull();
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText('overlook-screen')).toBeTruthy();
      expect(screen.queryByText('home-screen')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders the spinner first and decides only after mount (matches the server render)', async () => {
    const { renderToString } = await import('react-dom/server');
    h.prefs = { data: { preferences: { home_view: 'home' } }, isLoading: false, isError: false };
    const html = renderToString(<DashboardRoute />);
    expect(html).not.toContain('home-screen');
    expect(html).not.toContain('overlook-screen');
  });
});
