import { describe, expect, it } from 'vitest';
import { homeFeaturesOn } from '../view';

// Task 5a0a0348: quest keeps every Home screen feature that home turns on; overlook and anything else keep none.
describe('homeFeaturesOn', () => {
  it('is on for home, quest and hub only', () => {
    expect(homeFeaturesOn('home')).toBe(true);
    expect(homeFeaturesOn('quest')).toBe(true);
    // Task cc3d78d9: hub (the new dashboard as first screen) keeps everything quest turns on.
    expect(homeFeaturesOn('hub')).toBe(true);
    for (const v of ['overlook', '', null, undefined, 'HOME']) expect(homeFeaturesOn(v)).toBe(false);
  });
});
