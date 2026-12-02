/** countStalled (task 9e87ba96; spec 6.3): a filter over loadBoard, and the link opens the screen filtered to stalled. */
import { describe, it, expect, vi } from 'vitest';

const h = vi.hoisted(() => ({
  pieces: [
    { ref: 'a', stalled: null },
    { ref: 'b', stalled: { since: '2026-12-01T00:00:00Z', for_minutes: 90, kind: 'system', reason: 'x' } },
    { ref: 'c', stalled: { since: '2026-12-01T00:00:00Z', for_minutes: 30, kind: 'person', reason: 'y' } },
  ],
}));
vi.mock('../board', () => ({ loadBoard: vi.fn(async () => h.pieces) }));

import { countStalled, STALLED_HREF } from '../count';

describe('countStalled', () => {
  it('counts the stalled pieces of the board and links to the stalled screen', async () => {
    expect(await countStalled({} as never, new Date())).toEqual({ stalled: 2, href: '/content?stalled=1' });
    expect(STALLED_HREF).toBe('/content?stalled=1');
  });

  it('a board with nothing stalled answers a quiet 0, not nothing', async () => {
    h.pieces.splice(1, 2);
    expect(await countStalled({} as never, new Date())).toEqual({ stalled: 0, href: '/content?stalled=1' });
  });
});
