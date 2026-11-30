import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EntityImage } from '../entity-image';
import type { EntityImage as EntityImageData } from '@/lib/images/lookup';

// The picture component (project 976f672f; spec 3.8).
const icon: EntityImageData = { kind: 'icon', url: null, url_dark: null, icon: 'Utensils', tint: '--logo-tint-3', alt: 'Bistro icon', from: { type: 'client', id: 'c1' }, is_default: false };
const logo: EntityImageData = { kind: 'client_logo', url: 'https://x/light.png', url_dark: 'https://x/dark.png', icon: null, tint: '--logo-tint-2', alt: 'Bistro logo', from: { type: 'client', id: 'c1' }, is_default: false };

describe('EntityImage', () => {
  it('draws an icon on its tint, square, at the asked size', () => {
    render(<EntityImage image={icon} size={48} />);
    const box = screen.getByRole('img', { name: 'Bistro icon' });
    expect(box.style.background).toBe('var(--logo-tint-3)');
    expect(box.style.width).toBe('48px');
    expect(box.className).not.toMatch(/rounded/);
    expect(box.querySelector('svg')).not.toBeNull();
  });

  it('renders both logo versions when a dark one is stored, contained, lazy', () => {
    render(<EntityImage image={logo} size={32} />);
    const imgs = screen.getAllByAltText('Bistro logo') as HTMLImageElement[];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['https://x/light.png', 'https://x/dark.png']);
    expect(imgs[0].className).toMatch(/entity-image-light/);
    expect(imgs[1].className).toMatch(/entity-image-dark/);
    expect(imgs[0].className).toMatch(/object-contain/);
    expect(imgs[0].getAttribute('loading')).toBe('lazy');
  });

  it('a thumbnail covers its box', () => {
    render(<EntityImage image={{ ...logo, kind: 'site_thumbnail', url_dark: null, alt: 'Home page' }} />);
    expect((screen.getByAltText('Home page') as HTMLImageElement).className).toMatch(/object-cover/);
  });

  it('a broken image falls back to Building2 on the same tint', () => {
    render(<EntityImage image={{ ...logo, url_dark: null }} size={24} />);
    fireEvent.error(screen.getByAltText('Bistro logo'));
    const box = screen.getByRole('img', { name: 'Bistro logo' });
    expect(box.style.background).toBe('var(--logo-tint-2)');
    expect(box.querySelector('svg')?.getAttribute('class')).toMatch(/building-2/);
  });
});
