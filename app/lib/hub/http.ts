/**
 * Who may call the hub's routes (spec 5.0): the Quest Board's callers (Mike's session, the front session lane, the bast lane),
 * everyone else 404 not_found so the screen's existence is not told. Mike's taps take his session only: a lane key gets 403, so
 * no agent can tap for him. The two handoff routes also take the dox lane.
 */
import { ApiError } from '@/lib/api/errors';
import type { AuthPayload } from '@/lib/auth/middleware';
import { isDoxLaneValue } from '@/lib/dox/identity';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { QUEST_BOARD_NOT_FOUND, questBoardCaller, requireQuestBoardCaller, type QuestBoardCaller } from '@/lib/quest-board/owner';
import type { HubActor } from './not-now';

export { QUEST_BOARD_NO_STORE as HUB_NO_STORE, questBoardError as hubError } from '@/lib/quest-board/http';

type Auth = Pick<AuthPayload, 'userId' | 'via' | 'lane'>;

/** A read: owner, front or bast. */
export function requireHubReader(auth: Auth): QuestBoardCaller {
  return requireQuestBoardCaller(auth, ['owner', 'front', 'bast']);
}

/** Mike's own tap: his session only. A lane key that may otherwise read the hub gets 403; anyone else 404. */
export function requireHubOwner(auth: Auth): HubActor {
  const caller = questBoardCaller(auth);
  if (!caller) throw new ApiError(QUEST_BOARD_NOT_FOUND, 404, 'not_found');
  if (caller !== 'owner') throw new ApiError('Only Mike can tap this, from his own screen.', 403, 'owner_only');
  return { ownerId: MIKE_USER_ID, actor: 'mike', lane: null };
}

/**
 * A change to Mike's hub (task 181b9b49): his own tap, or the front session acting on his word in chat. The front session must
 * send his exact words, which go on the event; it acts as Bast in the front-session lane. Any other lane key gets 403, anyone
 * else 404. The worker key and the bast lane never change his hub for him.
 */
export function requireHubChangeCaller(auth: Auth): 'owner' | 'front' {
  const caller = questBoardCaller(auth);
  if (!caller) throw new ApiError(QUEST_BOARD_NOT_FOUND, 404, 'not_found');
  if (caller !== 'owner' && caller !== 'front') throw new ApiError('Only Mike, or the front session on his word, can change this.', 403, 'owner_only');
  return caller;
}

/** The actor for a change, once the body is read (`requireHubChangeCaller` first, so a stranger never learns the body's rules). */
export function hubChanger(caller: 'owner' | 'front', words: string | null | undefined): HubActor {
  if (caller === 'owner') return { ownerId: MIKE_USER_ID, actor: 'mike', lane: null, words: words?.trim() || null };
  const said = words?.trim();
  if (!said) throw new ApiError("Send Mike's exact words in `words`: a change from chat records what he said.", 400, 'words_required');
  return { ownerId: MIKE_USER_ID, actor: 'bast', lane: 'front-session', words: said };
}

/** The bast lane (or the Bast key with no lane) only: the report feed. The front session gets 403. */
export function requireHubBast(auth: Auth): HubActor {
  const caller = questBoardCaller(auth);
  if (!caller) throw new ApiError(QUEST_BOARD_NOT_FOUND, 404, 'not_found');
  if (caller !== 'bast') throw new ApiError('Only the bast lane writes here.', 403, 'bast_only');
  return { ownerId: MIKE_USER_ID, actor: 'bast', lane: auth.lane ?? 'bast' };
}

/** The handoff routes: the bast lane or the dox lane (spec 5.0, the one addition to the board's caller rule). */
export function requireHubHandoffCaller(auth: Auth): { actor: 'bast' | 'dox'; lane: string | null } {
  if (auth.via === 'api_key' && isDoxLaneValue(auth.lane)) return { actor: 'dox', lane: 'dox' };
  const caller = questBoardCaller(auth);
  if (caller !== 'bast') throw new ApiError(QUEST_BOARD_NOT_FOUND, 404, 'not_found');
  return { actor: 'bast', lane: auth.lane ?? 'bast' };
}

/** Mike's session or the bast lane (incident close and thread join, spec 9.1.2). The front session gets 403; anyone else 404. */
export function requireHubOwnerOrBast(auth: Auth): HubActor {
  const caller = questBoardCaller(auth);
  if (!caller) throw new ApiError(QUEST_BOARD_NOT_FOUND, 404, 'not_found');
  if (caller === 'owner') return { ownerId: MIKE_USER_ID, actor: 'mike', lane: null };
  if (caller === 'bast') return { ownerId: MIKE_USER_ID, actor: 'bast', lane: auth.lane ?? 'bast' };
  throw new ApiError('Only Mike or the bast lane writes here.', 403, 'owner_or_bast');
}
