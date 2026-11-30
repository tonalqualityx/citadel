'use client';

import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Building2, Globe, Store, ShoppingBag, Utensils, Coffee, Wine, Beer, Leaf, Trees, Flower2, Mountain, Waves, Sun, House, Hammer, Wrench, HardHat, Truck, Car, Plane, Ship, HeartPulse, Stethoscope, Pill, Scale, Gavel, Landmark, GraduationCap, BookOpen, Music, Camera, Palette, PenTool, Film, Mic, Dumbbell, PawPrint, Baby, Users, Church, Shield, Briefcase, Calculator, Banknote, Factory, Zap, Flame, Droplet, Cpu, Code, Rocket, Gamepad2, Shirt, Gem, Sparkles, Newspaper, Megaphone, Tent, Bike, Fish, Sprout, Recycle,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { EntityImage as EntityImageData } from '@/lib/images/lookup';

/**
 * The picture of a client, site, project or task (project 976f672f; spec 3.8). A square box, no rounded corners and no
 * coloured edge. Logos fit inside the box; a thumbnail fills it. When a dark-ground version is stored both are rendered
 * and CSS shows the right one for the theme (app/globals.css, .entity-image-light / .entity-image-dark). An icon sits on
 * its tint. A broken image falls back to the Building2 icon on the same tint. Every screen uses this, never its own.
 */

/** Every name in the icon list (lib/images/icons.ts) maps to its component here; a unit test keeps the two in step. */
export const ENTITY_ICONS: Record<string, LucideIcon> = {
  Building2, Globe, Store, ShoppingBag, Utensils, Coffee, Wine, Beer, Leaf, Trees, Flower2, Mountain, Waves, Sun, House, Hammer, Wrench, HardHat, Truck, Car, Plane, Ship, HeartPulse, Stethoscope, Pill, Scale, Gavel, Landmark, GraduationCap, BookOpen, Music, Camera, Palette, PenTool, Film, Mic, Dumbbell, PawPrint, Baby, Users, Church, Shield, Briefcase, Calculator, Banknote, Factory, Zap, Flame, Droplet, Cpu, Code, Rocket, Gamepad2, Shirt, Gem, Sparkles, Newspaper, Megaphone, Tent, Bike, Fish, Sprout, Recycle,
};

export type EntityImageSize = 20 | 24 | 32 | 48 | 96;

interface EntityImageProps {
  image: EntityImageData;
  size?: EntityImageSize;
  className?: string;
}

export function EntityImage({ image, size = 32, className }: EntityImageProps) {
  const [broken, setBroken] = React.useState(false);
  React.useEffect(() => setBroken(false), [image.url, image.url_dark]);

  const box: React.CSSProperties = { width: size, height: size };
  const showImage = !!image.url && !broken;

  if (!showImage) {
    const Icon = (!broken && image.icon && ENTITY_ICONS[image.icon]) || Building2;
    return (
      <span
        role="img"
        aria-label={image.alt}
        className={cn('inline-flex flex-shrink-0 items-center justify-center overflow-hidden', className)}
        style={{ ...box, background: `var(${image.tint})`, color: 'var(--text-primary)' }}
        data-kind={broken ? 'icon' : image.kind}
      >
        <Icon aria-hidden="true" style={{ width: Math.round(size * 0.6), height: Math.round(size * 0.6) }} />
      </span>
    );
  }

  const fit = image.kind === 'site_thumbnail' ? 'object-cover' : 'object-contain';
  const onError = () => setBroken(true);
  return (
    <span className={cn('inline-flex flex-shrink-0 items-center justify-center overflow-hidden', className)} style={box} data-kind={image.kind}>
      {/* eslint-disable-next-line @next/next/no-img-element -- stored image URLs on S3; next/image is not configured for them */}
      <img
        src={image.url!}
        alt={image.alt}
        loading="lazy"
        onError={onError}
        className={cn('h-full w-full', fit, image.url_dark && 'entity-image-light')}
      />
      {image.url_dark && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image.url_dark}
          alt={image.alt}
          loading="lazy"
          onError={onError}
          className={cn('h-full w-full', fit, 'entity-image-dark')}
        />
      )}
    </span>
  );
}
