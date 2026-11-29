import { describe, it, expect } from 'vitest';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { isQuestBoardOwner, questBoardActor, questBoardCaller, requireQuestBoardCaller } from '../owner';

describe('Quest Board callers (spec 4.1, 4.2)', () => {
  it('the owner is Mike alone', () => {
    expect(isQuestBoardOwner(MIKE_USER_ID)).toBe(true);
    expect(isQuestBoardOwner(BAST_USER_ID)).toBe(false);
  });

  it('a session is the owner only when it is Mike', () => {
    expect(questBoardCaller({ userId: MIKE_USER_ID, via: 'session' })).toBe('owner');
    expect(questBoardCaller({ userId: 'other-admin', via: 'session' })).toBeNull();
    expect(questBoardCaller({ userId: BAST_USER_ID, via: 'session' })).toBeNull();
  });

  it('Bast keys: the bast lane or no lane is bast, the front-session lane is front, any other lane is nobody', () => {
    expect(questBoardCaller({ userId: BAST_USER_ID, via: 'api_key' })).toBe('bast');
    expect(questBoardCaller({ userId: BAST_USER_ID, via: 'api_key', lane: 'bast' })).toBe('bast');
    expect(questBoardCaller({ userId: BAST_USER_ID, via: 'api_key', lane: 'front-session' })).toBe('front');
    for (const lane of ['bast-chat', 'triage-desk', 'courier', 'bast,courier', 'front-session,bast']) {
      expect(questBoardCaller({ userId: BAST_USER_ID, via: 'api_key', lane }), lane).toBeNull();
    }
  });

  it('Mike\'s own key and any other user\'s key are nobody', () => {
    expect(questBoardCaller({ userId: MIKE_USER_ID, via: 'api_key' })).toBeNull();
    expect(questBoardCaller({ userId: 'dox', via: 'api_key', lane: 'dox' })).toBeNull();
  });

  it('a caller outside the allowed list gets 404 not_found', () => {
    expect(requireQuestBoardCaller({ userId: MIKE_USER_ID, via: 'session' }, ['owner'])).toBe('owner');
    expect(() => requireQuestBoardCaller({ userId: BAST_USER_ID, via: 'api_key' }, ['owner'])).toThrow(expect.objectContaining({ statusCode: 404, code: 'not_found' }));
    expect(() => requireQuestBoardCaller({ userId: 'x', via: 'session' }, ['owner', 'front', 'bast'])).toThrow(expect.objectContaining({ statusCode: 404 }));
  });

  it('records mike for the owner and bast with its lane for a key', () => {
    expect(questBoardActor('owner', {})).toEqual({ actor: 'mike', lane: null });
    expect(questBoardActor('bast', {})).toEqual({ actor: 'bast', lane: 'bast' });
    expect(questBoardActor('bast', { lane: 'bast' })).toEqual({ actor: 'bast', lane: 'bast' });
    expect(questBoardActor('front', { lane: 'front-session' })).toEqual({ actor: 'bast', lane: 'front-session' });
  });
});
