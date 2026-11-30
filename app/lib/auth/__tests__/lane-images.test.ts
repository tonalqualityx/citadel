import { describe, it, expect } from 'vitest';
import { LANES, laneAllows } from '../lane-scopes';

// Client and site pictures (project 976f672f, task aacf1257; spec 4.2): the bast lane reaches the five image routes, for the
// fetcher. No other lane does.
const ID = '3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11';
const ROUTES: [string, string][] = [
  ['GET', '/api/images/targets'],
  ['GET', '/api/images/icons'],
  ['POST', '/api/images/resolve'],
  ['POST', `/api/images/clients/${ID}`],
  ['PATCH', `/api/images/sites/${ID}`],
  ['PATCH', `/api/images/projects/${ID}`],
];

describe('lanes: image routes', () => {
  it('the bast lane reaches every image route', () => {
    for (const [m, p] of ROUTES) expect(laneAllows('bast', m, p), `${m} ${p}`).toBe(true);
  });

  it('nothing deletes a picture', () => {
    expect(laneAllows('bast', 'DELETE', `/api/images/clients/${ID}`)).toBe(false);
  });

  it('no other lane reaches an image route', () => {
    for (const lane of LANES.filter((l) => l !== 'bast')) {
      for (const [m, p] of ROUTES) expect(laneAllows(lane, m, p), `${lane} ${m} ${p}`).toBe(false);
    }
  });
});
