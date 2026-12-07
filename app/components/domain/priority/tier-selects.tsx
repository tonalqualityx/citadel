'use client';

/**
 * Tier and update window controls for the client and site pages (priority rework, spec 3.1; task aa974f63).
 * An unreviewed tier reads "Tier 2, not yet reviewed" until someone sets it.
 */
import { InlineSelect } from '@/components/ui/inline-edit';
import { Badge } from '@/components/ui/badge';
import { tierLabel } from '@/lib/priority/tier';
import { updateWindowLabel, type UpdateWindow } from '@/lib/priority/update-window';

const TIER_OPTIONS = [
  { value: '1', label: 'Tier 1 (highest)' },
  { value: '2', label: 'Tier 2' },
  { value: '3', label: 'Tier 3 (lowest)' },
];

const UPDATE_WINDOW_OPTIONS = [
  { value: 'off_hours', label: updateWindowLabel('off_hours') },
  { value: 'any_time', label: updateWindowLabel('any_time') },
];

export function TierInlineSelect({
  tier,
  reviewed,
  onChange,
}: {
  tier: number | undefined;
  reviewed: boolean | undefined;
  onChange: (tier: 1 | 2 | 3) => void;
}) {
  return (
    <InlineSelect
      value={String(tier ?? 2)}
      options={TIER_OPTIONS}
      onChange={(value) => value && onChange(Number(value) as 1 | 2 | 3)}
      allowClear={false}
      renderValue={() => (
        <Badge variant={reviewed ? 'default' : 'warning'}>{tierLabel(tier, !!reviewed)}</Badge>
      )}
    />
  );
}

export function UpdateWindowInlineSelect({
  value,
  onChange,
}: {
  value: UpdateWindow | string | undefined;
  onChange: (value: UpdateWindow) => void;
}) {
  return (
    <InlineSelect
      value={value ?? 'off_hours'}
      options={UPDATE_WINDOW_OPTIONS}
      onChange={(v) => v && onChange(v as UpdateWindow)}
      allowClear={false}
    />
  );
}
