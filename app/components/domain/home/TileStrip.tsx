'use client';

import * as React from 'react';
import Link from 'next/link';
import type { HomeTileId, TileStripProps } from '@/lib/home/types';

/** The strip of tiles. Real buttons with aria-pressed; counts are quiet background. A tile with an href is a link to its own screen. */
export function TileStrip({ tiles, selected, onSelect }: TileStripProps) {
  return (
    <div className="home-strip" role="group" aria-label="What needs you">
      {tiles.map((tile) => {
        const isToday = tile.id === 'today';
        if (tile.href) {
          // A tile that opens another screen (the content tile): a link, not a list toggle.
          return (
            <Link key={tile.id} href={tile.href} className="home-tile" data-tile={tile.id} data-zero={tile.count === 0 ? 'true' : undefined}>
              <span className="home-tile-n">{tile.value}</span>
              {tile.label ? <span className="home-tile-l">{tile.label}</span> : null}
            </Link>
          );
        }
        return (
          <button
            key={tile.id}
            type="button"
            className="home-tile"
            data-tile={tile.id}
            data-today={isToday ? 'true' : undefined}
            data-zero={!isToday && tile.count === 0 ? 'true' : undefined}
            data-hot={tile.hot ? 'true' : undefined}
            aria-pressed={tile.id === selected}
            onClick={() => onSelect(tile.id as HomeTileId)}
          >
            <span className="home-tile-n">{tile.value}</span>
            {tile.label ? <span className="home-tile-l">{tile.label}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
