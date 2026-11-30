import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImageSwap } from '../image-swap';
import type { EntityImage } from '@/lib/images/lookup';

// The swap control (project 976f672f; spec 3.9): the menu each record gets and the calls it makes.
vi.mock('@/lib/hooks/use-toast', () => ({ showToast: { success: vi.fn(), error: vi.fn(), apiError: vi.fn() } }));
const patch = vi.fn(async () => ({ fields: {}, image }));
vi.mock('@/lib/api/client', () => ({
  apiClient: {
    patch: (...args: unknown[]) => patch(...(args as [])),
    get: vi.fn(async () => ({ icons: [{ name: 'Utensils', label: 'Knife and fork', words: ['food'] }, { name: 'Wine', label: 'Wine glass', words: ['wine'] }] })),
  },
}));

const image: EntityImage = { kind: 'icon', url: null, url_dark: null, icon: 'Building2', tint: '--logo-tint-1', alt: 'Bistro icon', from: null, is_default: true };

function renderSwap(props: Partial<React.ComponentProps<typeof ImageSwap>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ImageSwap type="clients" id="c1" name="Bistro" image={image} {...props} />
    </QueryClientProvider>,
  );
}
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Change the picture for Bistro' }));
const items = () => screen.getAllByRole('menuitem').map((b) => b.textContent);

beforeEach(() => patch.mockClear());

describe('ImageSwap', () => {
  it('a client gets the five actions; the dark-ground upload waits for a logo', () => {
    renderSwap();
    open();
    expect(items()).toEqual(['Upload logo', 'Upload dark-ground logoUpload a logo first', 'Pick icon', 'Show no logo', 'Fetch again']);
    expect(screen.getByRole('menuitem', { name: /dark-ground/ })).toBeDisabled();
  });

  it('with a logo the dark-ground upload is enabled; a site has no icon pick', () => {
    renderSwap({ type: 'sites', hasLogo: true });
    open();
    expect(items()).toEqual(['Upload logo', 'Upload dark-ground logo', 'Show no logo', 'Fetch again']);
    expect(screen.getByRole('menuitem', { name: /dark-ground/ })).not.toBeDisabled();
  });

  it('a project gets the icon-only mode', async () => {
    renderSwap({ type: 'projects', currentIcon: 'Rocket' });
    open();
    expect(items()).toEqual(['Pick icon', "Use the client's picture"]);
    fireEvent.click(screen.getByRole('menuitem', { name: "Use the client's picture" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/images/projects/c1', { clear: ['icon'] }));
  });

  it('Show no logo and Fetch again send the matching change', async () => {
    renderSwap();
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show no logo' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/images/clients/c1', { clear: ['logo'] }));
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fetch again' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/images/clients/c1', { request_fetch: true }));
  });

  it('Pick icon opens the grid on the tint and sends the picked name', async () => {
    renderSwap();
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pick icon' }));
    const wine = await screen.findByRole('button', { name: 'Wine glass' });
    expect(wine.style.background).toBe('var(--logo-tint-1)');
    fireEvent.click(wine);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/images/clients/c1', { icon: 'Wine' }));
  });
});
