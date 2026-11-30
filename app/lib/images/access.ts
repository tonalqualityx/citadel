import { ApiError } from '@/lib/api/errors';
import type { AuthPayload } from '@/lib/auth/middleware';
import { BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * Who may call the image routes (project 976f672f; spec 3 and 4.1). Two kinds of caller:
 * - person: a staff session whose role is admin, pm or tech (designers and anyone else get 403);
 * - agent:  the Bast API key, in the bast lane or with no lane.
 * The kind decides every source field: a person's write is `person`, an agent's is `agent`.
 */
export type ImageCaller = 'person' | 'agent';

const STAFF_ROLES = new Set(['admin', 'pm', 'tech']);

export function imageCaller(auth: Pick<AuthPayload, 'userId' | 'role' | 'via' | 'lane'>): ImageCaller | null {
  if (auth.via === 'session') return STAFF_ROLES.has(auth.role) ? 'person' : null;
  if (auth.via !== 'api_key' || auth.userId !== BAST_USER_ID) return null;
  const lanes = (auth.lane ?? '').split(',').map((l) => l.trim()).filter(Boolean);
  if (lanes.length === 0 || (lanes.length === 1 && lanes[0] === 'bast')) return 'agent';
  return null;
}

export function requireImageCaller(auth: Pick<AuthPayload, 'userId' | 'role' | 'via' | 'lane'>): ImageCaller {
  const caller = imageCaller(auth);
  if (!caller) throw new ApiError('You cannot change pictures', 403, 'forbidden');
  return caller;
}
