/**
 * The stall rule (task c68ba92d; spec implementation/plans/content-pipeline-screen.md, sections 7.1 and 7.2).
 *
 * A piece is stalled when (1) it carries a reported fault, (2) its system- or person-held stage has run past its limit,
 * or (3) its clock stage is past its due time by more than the limit (a system fault: the clock's owner should have
 * moved it). A live worker lease suspends rule 2. Terminal stages and stages with no limit never stall.
 */
import type { ContentPieceView, HolderKind } from './types';

export interface StallInput {
  holder_kind: HolderKind;
  holder_name: string;
  stage_started_at: Date;
  due_at: Date | null;
  limit_minutes: number | null;
  terminal?: boolean;
  /** a reported failure (rule 1) */
  fault?: { reason: string; at: Date } | null;
  /** a live worker lease: suspends rule 2 */
  lease_active?: boolean;
  /** Troubador check_state = check_failed */
  check_failed?: boolean;
  /** an override's own reason (compliance hold, waiting on Mike) */
  override_reason?: string | null;
  /** the title of an open fix card for this piece */
  open_fault_title?: string | null;
}

const MINUTE = 60_000;

export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.floor(h / 24);
  return `${d} days`;
}

export function computeStall(input: StallInput, now: Date): ContentPieceView['stalled'] {
  if (input.fault) {
    const since = input.fault.at;
    return {
      since: since.toISOString(),
      for_minutes: Math.max(0, Math.floor((now.getTime() - since.getTime()) / MINUTE)),
      kind: 'system',
      reason: input.fault.reason,
    };
  }
  if (input.terminal || input.limit_minutes == null) return null;

  let since: Date | null = null;
  let waited: number;
  if (input.holder_kind === 'clock') {
    if (!input.due_at) return null;
    const ends = input.due_at.getTime() + input.limit_minutes * MINUTE;
    if (now.getTime() <= ends) return null;
    since = new Date(ends);
    waited = (now.getTime() - input.due_at.getTime()) / MINUTE;
  } else {
    if (input.lease_active) return null;
    const ends = input.stage_started_at.getTime() + input.limit_minutes * MINUTE;
    if (now.getTime() <= ends) return null;
    since = new Date(ends);
    waited = (now.getTime() - input.stage_started_at.getTime()) / MINUTE;
  }

  const kind: 'system' | 'person' = input.holder_kind === 'person' ? 'person' : 'system';
  let reason: string;
  if (input.check_failed) reason = 'Failed a content check';
  else if (input.open_fault_title) reason = `Being fixed: ${input.open_fault_title}`;
  else if (input.override_reason) reason = input.override_reason;
  else if (kind === 'person') reason = `Waiting on ${input.holder_name} for ${formatDuration(waited)}`;
  else reason = `No progress from ${input.holder_name} for ${formatDuration(waited)}`;

  return {
    since: since.toISOString(),
    for_minutes: Math.max(0, Math.floor((now.getTime() - since.getTime()) / MINUTE)),
    kind,
    reason,
  };
}
