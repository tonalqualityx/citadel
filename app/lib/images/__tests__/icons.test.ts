import { describe, it, expect } from 'vitest';
import * as lucide from 'lucide-react';
import { ICON_CHOICES, isIconName } from '../icons';
import { ENTITY_ICONS } from '@/components/ui/entity-image';

describe('the icon list', () => {
  it('every name is a real lucide-react export and is in the component map', () => {
    for (const { name } of ICON_CHOICES) {
      expect((lucide as Record<string, unknown>)[name], name).toBeTruthy();
      expect(ENTITY_ICONS[name], name).toBe((lucide as Record<string, unknown>)[name]);
    }
  });

  it('names are unique and every choice has a label and words', () => {
    expect(new Set(ICON_CHOICES.map((c) => c.name)).size).toBe(ICON_CHOICES.length);
    expect(ICON_CHOICES.length).toBeGreaterThanOrEqual(50);
    for (const c of ICON_CHOICES) {
      expect(c.label.length).toBeGreaterThan(0);
      expect(c.words.length).toBeGreaterThan(0);
    }
  });

  it('isIconName accepts list names only, case sensitive', () => {
    expect(isIconName('Utensils')).toBe(true);
    expect(isIconName('utensils')).toBe(false);
    expect(isIconName('Trash2')).toBe(false);
    expect(isIconName(null)).toBe(false);
  });
});
