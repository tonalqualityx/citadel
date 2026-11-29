import { createHash } from 'node:crypto';
import { contentHashInput, type FinisherArt } from './format';

/** sha256 hex of the normalized entry (spec 6.5). Blocks repeats through the unique column. Server only. */
export function contentHash(e: { kind: string; scope: string; text: string; character?: string | null; art?: FinisherArt | null }): string {
  return createHash('sha256').update(contentHashInput(e), 'utf8').digest('hex');
}
