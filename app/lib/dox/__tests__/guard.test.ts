import { describe, it, expect } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import {
  DOX_PROJECT_HEADER,
  checkCreateTags,
  doxFiledForMike,
  doxOwnUnstartedTask,
  doxProjectOf,
  guardDoxComment,
  guardDoxProjectCreate,
  guardDoxProjectPatch,
  guardDoxSnapshotRead,
  guardDoxTaskCreate,
  guardDoxTaskPatch,
  guardDoxTaskWrite,
  guardDoxWaitCreate,
  guardDoxWaitPatch,
  isDoxLane,
  mayReadSnapshot,
  requireObject,
} from '../guard';
import { DOX_USER_ID, authorLabel, isDoxLaneValue } from '../identity';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';

// The rules that need the database (the project in play, the open pass, assignees, hold state) are covered through the real routes in
// dox.integration.test.ts and dox-escapes.integration.test.ts. This file holds the pure parts.
const P = '7f1c0000-0000-4000-8000-000000000001';
const CARD = '7f1c0000-0000-4000-8000-000000000009';
const BAST = { lane: 'bast' };
const hdr = (p?: string): Pick<Headers, 'get'> => ({ get: (n: string) => (n.toLowerCase() === DOX_PROJECT_HEADER && p ? p : null) });
const status = (fn: () => unknown): { status: number; code: string | null } | null => {
  try {
    fn();
    return null;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return { status: (e as ApiError).statusCode, code: (e as ApiError).code ?? null };
  }
};

describe('Dox identity', () => {
  it('shows Dox as the author of the Dox lane and the user name for anyone else', () => {
    expect(authorLabel('dox', 'Bast')).toBe('Dox');
    expect(authorLabel('bast', 'Bast')).toBe('Bast');
    expect(authorLabel(null, 'Sabeen')).toBe('Sabeen');
    expect(authorLabel(null, null)).toBe('Unknown');
    expect(isDoxLaneValue('bast,dox')).toBe(true);
    expect(isDoxLaneValue('doxx')).toBe(false);
  });
});

describe('Dox guard: every function is a no-op for another caller', () => {
  it('returns bodies untouched and never throws for non-Dox lanes', async () => {
    const body = { title: 'x', status: 'triage', anything: 1 };
    expect(await guardDoxTaskCreate(BAST, hdr(), body)).toBe(body);
    expect(await guardDoxTaskPatch(BAST, hdr(), body, { status: 'x', project_id: P, tags: [] })).toBe(body);
    await expect(guardDoxProjectPatch({}, hdr(), { status: 'cancelled' }, { id: P, status: 'x', open_task_count: 0, done_task_count: 0, total_task_count: 0 })).resolves.toBeUndefined();
    await expect(guardDoxWaitCreate(BAST, hdr(), { template_key: 'charter.price_review' })).resolves.toBeUndefined();
    await expect(guardDoxWaitPatch(BAST, hdr(), P, { action: 'resolve', resolution: 'sent' })).resolves.toBeUndefined();
    await expect(guardDoxTaskWrite(BAST, hdr(), { status: 'not_started', project_id: P })).resolves.toBeUndefined();
    await expect(guardDoxSnapshotRead(BAST, P)).resolves.toBeUndefined();
    expect(await guardDoxProjectCreate(BAST, hdr(), null)).toBeNull();
    expect(guardDoxComment(BAST, { client_visible: true })).toBeNull();
    expect(isDoxLane(BAST)).toBe(false);
  });
  it('a key carrying two lanes is still the Dox lane (no === on the lane string)', () => {
    expect(isDoxLane({ lane: 'dox' })).toBe(true);
    expect(isDoxLane({ lane: 'bast,dox' })).toBe(true);
    expect(isDoxLane({ lane: 'dox,bast-chat' })).toBe(true);
    expect(isDoxLane({ lane: 'doxx' })).toBe(false);
    expect(isDoxLane({})).toBe(false);
  });
});

describe('Dox guard: pure checks', () => {
  it('a null, list or bare body is a 400, never a crash', async () => {
    for (const v of [null, [], 'x', 3, undefined]) {
      expect(status(() => requireObject(v))).toEqual({ status: 400, code: 'dox_bad_body' });
    }
    const dox = { lane: 'dox' };
    await expect(guardDoxTaskCreate(dox, hdr(P), null)).rejects.toMatchObject({ statusCode: 400 });
    await expect(guardDoxTaskPatch(dox, hdr(P), null, { status: 'not_started', project_id: P, tags: [] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(guardDoxProjectPatch(dox, hdr(P), null, { id: P, status: 'ready', open_task_count: 0, done_task_count: 0, total_task_count: 0 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(guardDoxProjectCreate(dox, hdr(P), null)).rejects.toMatchObject({ statusCode: 400 });
  });
  it('created tasks may carry only from-dox and setup:<card id>', () => {
    expect(checkCreateTags(undefined)).toEqual([]);
    expect(checkCreateTags(['from-dox', `setup:${CARD}`, 'from-dox'])).toEqual(['from-dox', `setup:${CARD}`]);
    for (const bad of ['kickoff', 'needs-mike', 'client-approved', 'security', 'setup:not-an-id', 'setup:', 'From-Dox']) {
      expect(status(() => checkCreateTags(['from-dox', bad])), bad).toEqual({ status: 403, code: 'dox_tag_closed' });
    }
    expect(status(() => checkCreateTags('kickoff'))?.status).toBe(400);
    // one model tier, never Fable's
    expect(checkCreateTags(['from-dox', 'tier:grunt'])).toEqual(['from-dox', 'tier:grunt']);
    expect(checkCreateTags(['tier:reasoning'])).toEqual(['tier:reasoning']);
    expect(checkCreateTags(['from-dox', 'tier:craft'])).toEqual(['from-dox', 'tier:craft']);
    expect(status(() => checkCreateTags(['tier:craft', 'tier:standard']))).toEqual({ status: 403, code: 'dox_tag_closed' });
    expect(status(() => checkCreateTags(['tier:craft', 'tier:frontier']))).toEqual({ status: 403, code: 'dox_tag_closed' });
    expect(status(() => checkCreateTags(['tier:frontier']))).toEqual({ status: 403, code: 'dox_tag_closed' });
    expect(status(() => checkCreateTags(['tier:grunt', 'tier:standard']))).toEqual({ status: 403, code: 'dox_tag_closed' });
    // one repo, for a card with no site
    expect(checkCreateTags(['from-dox', 'tier:grunt', 'repo:indelible-ops'])).toEqual(['from-dox', 'tier:grunt', 'repo:indelible-ops']);
    for (const bad of ['repo:', 'repo:Indelible', 'repo:a b', 'repo:../x', 'repo:-x']) {
      expect(status(() => checkCreateTags([bad])), bad).toEqual({ status: 403, code: 'dox_tag_closed' });
    }
    expect(status(() => checkCreateTags(['repo:a', 'repo:b']))).toEqual({ status: 403, code: 'dox_tag_closed' });
  });
  it('created tasks may carry the spec, build and final-step marks his setup tools send (task fc577002)', () => {
    expect(checkCreateTags(['from-dox', 'architecture-spec', 'tier:standard', `setup:${CARD}`])).toEqual(['from-dox', 'architecture-spec', 'tier:standard', `setup:${CARD}`]);
    expect(checkCreateTags(['from-dox', 'software-build'])).toEqual(['from-dox', 'software-build']);
    expect(checkCreateTags(['from-dox', 'finalize-step', `setup:${CARD}`])).toEqual(['from-dox', 'finalize-step', `setup:${CARD}`]);
    for (const bad of ['Architecture-Spec', 'software-builds', 'finalize', 'no-architecture-spec', 'review-card']) {
      expect(status(() => checkCreateTags(['from-dox', bad])), bad).toEqual({ status: 403, code: 'dox_tag_closed' });
    }
  });
  it('his own text: only a from-dox task he filed, in a project, not started or blocked', () => {
    const own = { created_by_id: DOX_USER_ID, tags: ['from-dox'], project_id: P, status: 'not_started' };
    expect(doxOwnUnstartedTask(own)).toBe(true);
    expect(doxOwnUnstartedTask({ ...own, status: 'blocked' })).toBe(true);
    for (const t of [
      { ...own, created_by_id: MIKE_USER_ID },
      { ...own, created_by_id: null },
      { ...own, tags: [] },
      { ...own, project_id: null },
      { ...own, status: 'in_progress' },
      { ...own, status: 'review' },
      { ...own, status: 'triage' },
      { ...own, status: 'done' },
    ]) {
      expect(doxOwnUnstartedTask(t), JSON.stringify(t)).toBe(false);
    }
  });
  it('a description or checklist edit: his own unstarted task passes the field check; anyone else\'s task, or a started one, is refused before the binding', async () => {
    const dox = { lane: 'dox' };
    const own = { status: 'not_started', project_id: P, tags: ['from-dox'], created_by_id: DOX_USER_ID };
    for (const body of [{ description: 'x' }, { requirements: [] }]) {
      for (const head of [{ ...own, created_by_id: MIKE_USER_ID }, { ...own, status: 'in_progress' }, { ...own, tags: [] }]) {
        await expect(guardDoxTaskPatch(dox, hdr(P), body, head), JSON.stringify([body, head])).rejects.toMatchObject({ statusCode: 403, code: 'dox_field_closed' });
      }
      await expect(guardDoxTaskPatch(dox, hdr(P), body, { ...own, client_visible: true, requested_by_contact_id: CARD }), JSON.stringify(body)).rejects.toMatchObject({ statusCode: 403 });
    }
    await expect(guardDoxTaskPatch(dox, hdr(P), { title: 'x' }, own)).rejects.toMatchObject({ statusCode: 403, code: 'dox_field_closed' });
  });
  it('a task Dox filed for Mike closes with the status alone, no project in play needed; nobody else\'s task does', async () => {
    const dox = { lane: 'dox' };
    expect(doxFiledForMike({ created_by_id: DOX_USER_ID, assignee_id: MIKE_USER_ID })).toBe(true);
    for (const t of [{ created_by_id: MIKE_USER_ID, assignee_id: MIKE_USER_ID }, { created_by_id: DOX_USER_ID, assignee_id: BAST_USER_ID }, { created_by_id: DOX_USER_ID, assignee_id: null }, { assignee_id: MIKE_USER_ID }]) {
      expect(doxFiledForMike(t), JSON.stringify(t)).toBe(false);
    }
    const head = { status: 'blocked', project_id: P, tags: ['from-dox'], created_by_id: DOX_USER_ID, assignee_id: MIKE_USER_ID };
    expect(await guardDoxTaskPatch(dox, hdr(), { status: 'done' }, head)).toEqual({ status: 'done' });
    for (const s of ['done', 'abandoned', 'triage']) {
      await expect(guardDoxTaskPatch(dox, hdr(), { status: 'done' }, { ...head, status: s }), s).rejects.toMatchObject({ statusCode: 403 });
    }
  });
  it('a comment is internal; a client-visible one or a client question is refused', () => {
    expect(guardDoxComment({ lane: 'dox' }, {})).toEqual({ is_internal: true });
    expect(status(() => guardDoxComment({ lane: 'dox' }, { client_visible: true }))?.code).toBe('dox_client_closed');
    expect(status(() => guardDoxComment({ lane: 'dox' }, { client_question: true }))?.code).toBe('dox_client_closed');
  });
  it('the snapshot is for the Dox lane or the owner session, not another key', () => {
    const owner = 'owner-1';
    expect(mayReadSnapshot({ lane: 'dox', via: 'api_key', userId: 'bot', role: 'pm' }, owner)).toBe(true);
    expect(mayReadSnapshot({ lane: 'bast,dox', via: 'api_key', userId: 'bot', role: 'pm' }, owner)).toBe(true);
    expect(mayReadSnapshot({ via: 'session', userId: owner, role: 'admin' }, owner)).toBe(true);
    expect(mayReadSnapshot({ via: 'session', userId: 'other', role: 'admin' }, owner)).toBe(false);
    expect(mayReadSnapshot({ via: 'api_key', userId: owner, role: 'admin' }, owner)).toBe(false);
    expect(mayReadSnapshot({ lane: 'bast', via: 'api_key', userId: 'bot', role: 'pm' }, owner)).toBe(false);
  });
  it('reads the project header only when it is an id', () => {
    expect(doxProjectOf(hdr(P))).toBe(P);
    expect(doxProjectOf(hdr('not-an-id'))).toBeNull();
    expect(doxProjectOf(hdr())).toBeNull();
  });
});

// Task ef8dd80f: the setup calls on a project's setup card. The project binding runs against a stub of the three reads it makes (the project, its
// brief, the open pass), so the allowed cases reach the tag merge; the routes' own integration tests keep the real database cases.
describe('Dox guard: the setup calls on a project\'s setup card', () => {
  const OTHER = '7f1c0000-0000-4000-8000-000000000002';
  const dox = { lane: 'dox' };
  const db = {
    project: { findFirst: async ({ where }: { where: { id: string } }) => (where.id === P ? { id: P, status: 'in_progress', type: 'internal', client_id: null, name: 'p' } : null) },
    engagementBrief: { findUnique: async () => ({ id: 'brief-1' }) },
    engagementPass: { findMany: async () => [{ id: 'pass-1', lane: 'dox', mode: 'live' }] },
  } as unknown as Parameters<typeof guardDoxTaskPatch>[4];
  const setup = { id: CARD, status: 'in_progress', project_id: P, tags: ['kickoff', 'from-triage'], assignee_id: DOX_USER_ID, created_by_id: MIKE_USER_ID };
  const patch = (body: unknown, head: Parameters<typeof guardDoxTaskPatch>[3] = setup, h = hdr(P)) => guardDoxTaskPatch(dox, h, body, head, db);

  it('adds no-architecture-spec and a build-or-job label on the setup card of the project in play', async () => {
    expect(await patch({ tags_add: ['no-architecture-spec', 'project:job'] })).toEqual({ tags: ['kickoff', 'from-triage', 'no-architecture-spec', 'project:job'] });
    expect(await patch({ tags_add: ['project:build'] })).toEqual({ tags: ['kickoff', 'from-triage', 'project:build'] });
    // on a not-started or done setup card too: only Triage status is closed
    expect(await patch({ tags_add: ['project:job'] }, { ...setup, status: 'done' })).toEqual({ tags: ['kickoff', 'from-triage', 'project:job'] });
  });
  it('project:build and project:job are one label: adding one takes the other off', async () => {
    expect(await patch({ tags_add: ['project:build'] }, { ...setup, tags: [...setup.tags, 'project:job', 'no-architecture-spec'] })).toEqual({ tags: ['kickoff', 'from-triage', 'no-architecture-spec', 'project:build'] });
    expect(await patch({ tags_add: ['project:job'] }, { ...setup, tags: [...setup.tags, 'project:build'] })).toEqual({ tags: ['kickoff', 'from-triage', 'project:job'] });
    // adding the label the card already has leaves one copy
    expect(await patch({ tags_add: ['project:job'] }, { ...setup, tags: [...setup.tags, 'project:job'] })).toEqual({ tags: ['kickoff', 'from-triage', 'project:job'] });
    // both at once is two labels, refused
    await expect(patch({ tags_add: ['project:build', 'project:job'] })).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
  });
  it('takes the three off the setup card', async () => {
    const head = { ...setup, tags: [...setup.tags, 'no-architecture-spec', 'project:build'] };
    expect(await patch({ tags_remove: ['no-architecture-spec'] }, head)).toEqual({ tags: ['kickoff', 'from-triage', 'project:build'] });
    expect(await patch({ tags_remove: ['project:build'] }, head)).toEqual({ tags: ['kickoff', 'from-triage', 'no-architecture-spec'] });
    expect(await patch({ tags_remove: ['project:job'] }, { ...setup, tags: [...setup.tags, 'project:job'] })).toEqual({ tags: ['kickoff', 'from-triage'] });
  });
  it('refuses another project\'s setup card, no header, a card that is not a setup card, and a Triage-status card', async () => {
    // the card's project is not the one in play
    await expect(patch({ tags_add: ['project:job'] }, setup, hdr(OTHER))).rejects.toMatchObject({ statusCode: 403, code: 'dox_outside_project' });
    await expect(patch({ tags_add: ['project:job'] }, setup, hdr())).rejects.toMatchObject({ code: 'dox_no_project' });
    // a task of the project that was not released from Triage
    for (const body of [{ tags_add: ['no-architecture-spec'] }, { tags_add: ['project:build'] }, { tags_remove: ['project:job'] }]) {
      await expect(patch(body, { ...setup, tags: ['from-dox'], assignee_id: BAST_USER_ID }), JSON.stringify(body)).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
    }
    // a released card with no project
    await expect(patch({ tags_add: ['project:job'] }, { ...setup, project_id: null })).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
    // a card still in Triage: the looks-done mark only
    await expect(patch({ tags_add: ['project:job'] }, { ...setup, status: 'triage' })).rejects.toMatchObject({ statusCode: 403, code: 'dox_triage_closed' });
    await expect(patch({ tags_remove: ['no-architecture-spec'] }, { ...setup, status: 'triage' })).rejects.toMatchObject({ statusCode: 403, code: 'dox_triage_closed' });
  });
  it('opens nothing else on the setup card', async () => {
    for (const t of ['needs-mike', 'kickoff', 'project:other', 'Project:Job', 'architecture-spec', 'tier:frontier']) {
      await expect(patch({ tags_add: [t] }), t).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
    }
    for (const t of ['kickoff', 'from-triage', 'needs-mike']) {
      await expect(patch({ tags_remove: [t] }), t).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
    }
    await expect(patch({ title: 'x', tags_add: ['project:job'] })).rejects.toMatchObject({ statusCode: 403, code: 'dox_field_closed' });
    await expect(patch({ status: 'review', tags_add: ['project:job'] })).rejects.toMatchObject({ statusCode: 403, code: 'dox_status_closed' });
  });
});

// Task 9752efcb: Dox takes awaiting-clarification off a card once the question that parked it is answered (the ThermalNetics copy-load card, 2026-12-11).
describe('Dox guard: clearing awaiting-clarification', () => {
  const dox = { lane: 'dox' };
  const db = {
    project: { findFirst: async ({ where }: { where: { id: string } }) => (where.id === P ? { id: P, status: 'in_progress', type: 'internal', client_id: null, name: 'p' } : null) },
    engagementBrief: { findUnique: async () => ({ id: 'brief-1' }) },
    engagementPass: { findMany: async () => [{ id: 'pass-1', lane: 'dox', mode: 'live' }] },
  } as unknown as Parameters<typeof guardDoxTaskPatch>[4];
  const parked = { id: CARD, status: 'not_started', project_id: P, tags: ['awaiting-clarification', 'asked-dox'], assignee_id: BAST_USER_ID, created_by_id: MIKE_USER_ID };
  const patch = (body: unknown, head: Parameters<typeof guardDoxTaskPatch>[3] = parked) => guardDoxTaskPatch(dox, hdr(P), body, head, db);

  it('takes awaiting-clarification off a card parked on a question, leaving its other tags', async () => {
    expect(await patch({ tags_remove: ['awaiting-clarification'] })).toEqual({ tags: ['asked-dox'] });
    expect(await patch({ tags_remove: ['awaiting-clarification', 'asked-dox'] })).toEqual({ tags: [] });
  });
  it('never lifts it from a card Mike or a live session also holds', async () => {
    for (const t of ['needs-mike', 'cockpit-owned']) {
      await expect(patch({ tags_remove: ['awaiting-clarification'] }, { ...parked, tags: [...parked.tags, t] }), t).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
    }
  });
  it('still cannot take off needs-mike, scheduled or another tag Mike set', async () => {
    for (const t of ['needs-mike', 'scheduled', 'client-approved']) {
      await expect(patch({ tags_remove: [t] }, { ...parked, tags: [...parked.tags, t] }), t).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
    }
  });
});

describe('Dox guard: carrying Mike\'s Fable call', () => {
  const dox = { lane: 'dox' };
  const SETUP = '7f1c0000-0000-4000-8000-0000000000a1';
  const BUILD = '7f1c0000-0000-4000-8000-0000000000a2';
  /** A db whose project holds the given cards; the queries answer from them the way prisma's `hasEvery`, `has` and `notIn` would. */
  const dbWith = (cards: { id: string; tags: string[] }[]) => {
    const has = (c: { tags: string[] }, f: { has?: string; hasEvery?: string[] }) => (f.has ? c.tags.includes(f.has) : (f.hasEvery ?? []).every((t) => c.tags.includes(t)));
    return {
      project: { findFirst: async () => ({ id: P, client_id: 'c', status: 'ready', type: 'project', name: 'p' }) },
      engagementBrief: { findUnique: async () => ({ id: 'b' }) },
      engagementPass: { findMany: async () => [{ id: 'ps', lane: 'dox', mode: 'live' }] },
      task: {
        findFirst: async ({ where }: { where: { tags: { hasEvery: string[] } } }) => cards.find((c) => has(c, where.tags)) ?? null,
        count: async ({ where }: { where: { tags: { has: string }; id: { notIn: string[] } } }) => cards.filter((c) => has(c, where.tags) && !where.id.notIn.includes(c.id)).length,
      },
    } as never;
  };
  const setupCard = (fable: boolean) => ({ id: SETUP, tags: ['from-triage', ...(fable ? ['tier:frontier'] : [])] });

  it('refuses tier:frontier on a new task when the setup card carries no Fable call', async () => {
    await expect(guardDoxTaskCreate(dox, hdr(P), { title: 't', project_id: P, tags: ['tier:frontier'] }, dbWith([setupCard(false)]))).rejects.toMatchObject({ statusCode: 403, code: 'dox_tag_closed' });
  });
  it('refuses a second Fable card, a second tier tag, a Triage card and a task with no project', async () => {
    const db = dbWith([setupCard(true), { id: BUILD, tags: ['tier:frontier'] }]);
    await expect(guardDoxTaskCreate(dox, hdr(P), { title: 't', project_id: P, tags: ['tier:frontier'] }, db)).rejects.toMatchObject({ code: 'dox_tag_closed' });
    const ok = dbWith([setupCard(true)]);
    await expect(guardDoxTaskCreate(dox, hdr(P), { title: 't', project_id: P, tags: ['tier:frontier', 'tier:grunt'] }, ok)).rejects.toMatchObject({ code: 'dox_tag_closed' });
    await expect(guardDoxTaskCreate(dox, hdr(P), { title: 't', project_id: P, status: 'triage', tags: ['tier:frontier'] }, ok)).rejects.toMatchObject({ code: 'dox_tag_closed' });
    await expect(guardDoxTaskCreate(dox, hdr(), { title: 't', client_id: P, tags: ['tier:frontier'] }, ok)).rejects.toMatchObject({ code: 'dox_tag_closed' });
  });
  it('lets the first Fable card through on a project whose setup card holds Mike\'s call, and keeps the other tags', async () => {
    const out = await guardDoxTaskCreate(dox, hdr(P), { title: 't', project_id: P, tags: ['from-dox', 'tier:frontier', 'repo:citadel'] }, dbWith([setupCard(true), { id: BUILD, tags: ['tier:standard'] }]));
    expect(out.tags).toEqual(['from-dox', 'repo:citadel', 'tier:frontier']);
  });
  it('carries the tag onto an existing task of the project, replacing its tier, and refuses the setup card and a taken project', async () => {
    const task = { id: BUILD, status: 'not_started', project_id: P, tags: ['from-dox', 'tier:standard'] };
    const out = await guardDoxTaskPatch(dox, hdr(P), { tags_add: ['tier:frontier'] }, task, dbWith([setupCard(true), task]));
    expect(out.tags).toEqual(['from-dox', 'tier:frontier']);
    await expect(guardDoxTaskPatch(dox, hdr(P), { tags_add: ['tier:frontier'] }, task, dbWith([setupCard(false), task]))).rejects.toMatchObject({ code: 'dox_tag_closed' });
    await expect(guardDoxTaskPatch(dox, hdr(P), { tags_add: ['tier:frontier'] }, task, dbWith([setupCard(true), task, { id: 'other', tags: ['tier:frontier'] }]))).rejects.toMatchObject({ code: 'dox_tag_closed' });
    await expect(guardDoxTaskPatch(dox, hdr(P), { tags_add: ['tier:frontier', 'tier:grunt'] }, task, dbWith([setupCard(true), task]))).rejects.toMatchObject({ code: 'dox_tag_closed' });
    const setup = { id: SETUP, status: 'not_started', project_id: P, tags: ['from-triage', 'tier:frontier'], assignee_id: DOX_USER_ID };
    await expect(guardDoxTaskPatch(dox, hdr(P), { tags_add: ['tier:frontier'] }, { ...setup, tags: ['from-triage'] }, dbWith([setupCard(true)]))).rejects.toMatchObject({ code: 'dox_tag_closed' });
  });
});
