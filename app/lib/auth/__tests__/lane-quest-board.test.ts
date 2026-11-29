import { describe, it, expect } from 'vitest';
import { LANES, laneAllows } from '../lane-scopes';

// Quest Board pool (task 792d7a14; spec 3.11 and 4.2): the bast lane reads the pool, adds entries and retires one by PATCH; the
// front session only reads it. Nothing deletes an entry, only the owner's session picks, and no other lane reaches the pool.
const POOL = '/api/quest-board/pool';
const ENTRY = '/api/quest-board/pool/3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
const PICK = '/api/quest-board/pool/pick';

describe('lane bast: Quest Board pool', () => {
  it('reads, adds and patches the pool', () => {
    expect(laneAllows('bast', 'GET', POOL)).toBe(true);
    expect(laneAllows('bast', 'POST', POOL)).toBe(true);
    expect(laneAllows('bast', 'PATCH', ENTRY)).toBe(true);
  });

  it('never picks, never deletes, and the entry pattern does not stand in for the pick route', () => {
    expect(laneAllows('bast', 'POST', PICK)).toBe(false);
    expect(laneAllows('bast', 'PATCH', PICK)).toBe(false);
    expect(laneAllows('bast', 'DELETE', ENTRY)).toBe(false);
    expect(laneAllows('bast', 'PUT', POOL)).toBe(false);
  });

  it('the front session reads the pool and nothing more', () => {
    expect(laneAllows('front-session', 'GET', POOL)).toBe(true);
    expect(laneAllows('front-session', 'POST', POOL)).toBe(false);
    expect(laneAllows('front-session', 'PATCH', ENTRY)).toBe(false);
    expect(laneAllows('front-session', 'POST', PICK)).toBe(false);
  });

  it('no other lane reaches the pool', () => {
    for (const lane of LANES.filter((l) => l !== 'bast')) {
      if (lane !== 'front-session') expect(laneAllows(lane, 'GET', POOL), lane).toBe(false);
      expect(laneAllows(lane, 'POST', POOL), lane).toBe(false);
      expect(laneAllows(lane, 'PATCH', ENTRY), lane).toBe(false);
      expect(laneAllows(lane, 'POST', PICK), lane).toBe(false);
    }
  });
});
