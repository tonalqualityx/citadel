import { ApiError } from '@/lib/api/errors';
import type { AuthPayload } from '@/lib/auth/middleware';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

/**
 * Who may call the Quest Board routes (spec 4.1 and 4.2, ~/Documents/projects/quest-board/architecture.md).
 * One owner: Mike. A session caller must be the owner and acts on his own board. A lane-key caller is
 * minted for the Bast user and acts on the owner's board; the API never takes a user id from the request.
 *
 * - owner: Mike's own browser session (O in the spec).
 * - front: the front-session lane key (F).
 * - bast:  the bast lane key, or the Bast worker key with no lane (B). Any other lane is refused.
 * Everyone else gets 404 not_found, the same as Triage, so the board's existence is not told.
 */

export type QuestBoardCaller = 'owner' | 'front' | 'bast';

export const QUEST_BOARD_NOT_FOUND = 'Not found';

export function isQuestBoardOwner(userId: string): boolean {
  return userId === MIKE_USER_ID;
}

export function questBoardCaller(auth: Pick<AuthPayload, 'userId' | 'via' | 'lane'>): QuestBoardCaller | null {
  if (auth.via === 'session') return isQuestBoardOwner(auth.userId) ? 'owner' : null;
  if (auth.via !== 'api_key' || auth.userId !== BAST_USER_ID) return null;
  const lanes = (auth.lane ?? '').split(',').map((l) => l.trim()).filter(Boolean);
  if (lanes.length === 0) return 'bast';
  if (lanes.length === 1 && lanes[0] === 'bast') return 'bast';
  if (lanes.length === 1 && lanes[0] === 'front-session') return 'front';
  return null;
}

/** The caller kind, or 404 not_found when the caller is not among `allowed`. */
export function requireQuestBoardCaller(
  auth: Pick<AuthPayload, 'userId' | 'via' | 'lane'>,
  allowed: readonly QuestBoardCaller[],
): QuestBoardCaller {
  const caller = questBoardCaller(auth);
  if (!caller || !allowed.includes(caller)) throw new ApiError(QUEST_BOARD_NOT_FOUND, 404, 'not_found');
  return caller;
}

/** The actor recorded on a write: mike for the owner's session, bast for a lane key (with its lane). */
export function questBoardActor(caller: QuestBoardCaller, auth: Pick<AuthPayload, 'lane'>): { actor: 'mike' | 'bast'; lane: string | null } {
  if (caller === 'owner') return { actor: 'mike', lane: null };
  return { actor: 'bast', lane: (auth.lane ?? (caller === 'bast' ? 'bast' : 'front-session')).slice(0, 40) };
}

/**
 * The writer of a board write (task 95cfe4ed; spec 4.1): always the owner's board. The actor and lane go on every history row;
 * set_by records which side last set the whole list.
 */
export function questBoardWriter(caller: QuestBoardCaller, auth: Pick<AuthPayload, 'lane'>): { ownerId: string; actor: 'mike' | 'bast'; lane: string | null; setBy: 'front-session' | 'bast' | 'mike' } {
  const { actor, lane } = questBoardActor(caller, auth);
  return { ownerId: MIKE_USER_ID, actor, lane, setBy: caller === 'owner' ? 'mike' : caller === 'front' ? 'front-session' : 'bast' };
}
