'use client';

import * as React from 'react';
import { Building2, FileText, Mail, ShieldAlert, type LucideIcon } from 'lucide-react';
import { ENTITY_ICONS } from '@/components/ui/entity-image';
import type { QuestPicture as QuestPictureData } from '@/lib/quest-board/types';
import { cn } from '@/lib/utils/cn';

/**
 * A card's picture by the fallback chain the server already resolved (spec 3.10): site logo, client logo, site thumbnail,
 * else an icon on the client's tint. Square, as every Indelible box is. The icons are the logos project's list plus the
 * board's own few; an unknown name, or an image that fails to load, draws the building, so a card never breaks.
 */

const ICONS: Record<string, LucideIcon> = { ...ENTITY_ICONS, Mail, FileText, ShieldAlert };

export interface QuestPictureProps {
  picture: QuestPictureData;
  className?: string;
  iconClassName?: string;
  /** The ground the picture sits on: a dark version uses the dark-ground logo when one is stored. */
  ground?: 'light' | 'dark';
}

export function QuestPicture({ picture, className, iconClassName, ground = 'light' }: QuestPictureProps) {
  const src = ground === 'dark' ? picture.url_dark ?? picture.url : picture.url;
  const [broken, setBroken] = React.useState(false);
  React.useEffect(() => setBroken(false), [src]);
  if (src && !broken) {
    return (
      <span className={cn('relative flex shrink-0 items-center justify-center overflow-hidden bg-surface', className)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- logos come from many hosts at small sizes */}
        <img
          src={src}
          alt={picture.alt}
          className={cn('h-full w-full', picture.kind === 'site_thumbnail' ? 'object-cover' : 'object-contain')}
          loading="lazy"
          onError={() => setBroken(true)}
        />
      </span>
    );
  }
  const Icon = (!broken && ICONS[picture.icon ?? '']) || Building2;
  return (
    <span
      className={cn('flex shrink-0 items-center justify-center text-text-main', className)}
      style={{ background: `var(${picture.tint}, var(--quest-tint-0))` }}
      role={picture.alt ? 'img' : undefined}
      aria-label={picture.alt || undefined}
      aria-hidden={picture.alt ? undefined : true}
    >
      <Icon className={cn('h-1/2 w-1/2', iconClassName)} aria-hidden="true" />
    </span>
  );
}

export default QuestPicture;
