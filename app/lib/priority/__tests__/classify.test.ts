/**
 * Classification edges of ladder v2 (spec ~/Documents/projects/priority-rework/spec.md 7.2; task 6f6fe575).
 */
import { describe, it, expect } from 'vitest';
import { classifyItem, isCrisis } from '../classify';
import { item } from './fixtures/scenarios';

const NOW = new Date('2026-12-15T14:00:00.000Z');
const ctx = { now: NOW, project: null, upcoming_meeting_emails: new Set<string>() };

describe('classifyItem', () => {
  it('an exposed key for an easy-to-abuse service is a risk cut (fix 2)', () => {
    const i = item(80, 'A', { title: 'Rotate the exposed SendGrid key', minutes: 10, facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('risk_cut');
  });

  it('a token on an internal tool is other internal work, not a risk cut (fix 2)', () => {
    const i = item(80, 'B', { title: 'Move the dashboard token into the settings file', minutes: 10, facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('internal_other');
  });

  it('a priority tag overrides the signals', () => {
    const i = item(80, 'C', { title: 'Rotate the exposed SendGrid key', minutes: 10, tags: ['priority:long_bet'], facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('long_bet');
  });

  it('an internal card still for 60 days or more is clutter', () => {
    const i = item(80, 'D', { title: 'Tidy the old notes folder', created_at: '2026-09-01T15:00:00.000Z', minutes: 15, facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('clutter');
  });
});

describe('isCrisis', () => {
  it('a site-down tag is a crisis at any age', () => {
    expect(isCrisis({ title: 'Check the site', tags: ['site-down'], age_days: 40 })).toBe(true);
  });

  it('a crisis read only from the title counts while the item is fresh', () => {
    expect(isCrisis({ title: 'Checkout is throwing errors on the store', tags: [], age_days: 2 })).toBe(true);
    expect(isCrisis({ title: 'Checkout is throwing errors on the store', tags: [], age_days: 30 })).toBe(false);
  });
});
