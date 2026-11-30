// @vitest-environment node
/**
 * POST /api/tasks/:id/triage/release against a real scratch Postgres: the front session's key releases a Triage card only on Mike's clear yes to
 * the question it asked with the card's why in it, for the card as it stood when he saw it (task b6ba58b0); Citadel records the question and his
 * answer on the card; any other caller, and any request the check refuses, changes nothing.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import type { Mock } from 'vitest';

vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireAuth: vi.fn(),
}));

import { prisma } from '@/lib/db/prisma';
import { requireAuth, type AuthPayload } from '@/lib/auth/middleware';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { DOX_USER_ID } from '@/lib/dox/identity';
import { runHomeUndo } from '@/lib/home/act';
import { loadCards } from '@/lib/tasks/triage-card';
import { patchTask } from '@/lib/services/task-patch';
import { recordRequest, releaseOnMikesYes } from '@/lib/front-session/release';
import { POST } from '../route';
import { GET as getTriage, PATCH as patchTriage } from '../../route';
import { WHY_DESCRIPTION } from '@/lib/tasks/__tests__/fixtures/why';

const authMock = requireAuth as Mock;
const omit = (o: Record<string, unknown>, k: string) => Object.fromEntries(Object.entries(o).filter(([key]) => key !== k));
const params = (id: string) => ({ params: Promise.resolve({ id }) });
/** The Undo lines on Mike's home screen this suite's releases wrote; teardown deletes these and nothing else. */
const actionIds: string[] = [];
const post = async (id: string, body: unknown) => {
  const res = await POST(new NextRequest(new URL(`http://localhost/api/tasks/${id}/triage/release`), { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) } as never), params(id));
  if (res.status === 200) actionIds.push((await res.clone().json()).release.action_id);
  return res;
};

describe.skipIf(!SCRATCH)('front session release on Mike\'s clear yes (real database)', () => {
  const tag = `fsr${Date.now()}`;
  const ids: string[] = [];
  let otherId: string;

  const front = (): AuthPayload => ({ userId: BAST_USER_ID, role: 'pm', email: 'bast@test', via: 'api_key', apiKeyId: 'kf', lane: 'front-session', laneEnforced: true });
  const WHY = 'It lets the test release the card.';
  const QUESTION = `Here is why it matters:\n\n${WHY}\n\nShould I release it?`;
  const BASE = { question: QUESTION, answer: 'Yes', said_where: 'Claude app, front session', said_at: new Date(Date.now() - 60_000).toISOString() };
  /** The body for a card as it stands now: the question with its why, his yes, and the version whose why was shown. */
  const yes = async (id: string, over: Record<string, unknown> = {}): Promise<Record<string, unknown> & typeof BASE & { release_version: string }> => ({ ...BASE, release_version: (await loadCards(prisma, [id]))[0]?.release_version ?? 'x'.repeat(32), ...over });
  const row = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } });
  const mk = async (title: string, data: Record<string, unknown> = {}) => {
    const t = await prisma.task.create({ data: { title: `${tag} ${title}`, status: 'triage', triage_kind: 'task', tags: ['keep-me'], description: WHY_DESCRIPTION, ...data } as never });
    ids.push(t.id);
    return t.id;
  };
  const comments = (id: string) => prisma.comment.findMany({ where: { task_id: id }, orderBy: { created_at: 'asc' } });

  beforeAll(async () => {
    await prisma.user.upsert({ where: { id: MIKE_USER_ID }, update: {}, create: { id: MIKE_USER_ID, email: `mike-${tag}@example.test`, password_hash: 'x', name: 'Mike', role: 'admin' } });
    await prisma.user.upsert({ where: { id: BAST_USER_ID }, update: {}, create: { id: BAST_USER_ID, email: `bast-${tag}@example.test`, password_hash: 'x', name: 'Bast', role: 'pm' } });
    otherId = (await prisma.user.create({ data: { email: `oth-${tag}@example.test`, password_hash: 'x', name: 'Other', role: 'admin' } })).id;
  });
  afterAll(async () => {
    await prisma.homeAction.deleteMany({ where: { id: { in: actionIds } } });
    await prisma.triageChange.deleteMany({ where: { task_id: { in: ids } } });
    await prisma.comment.deleteMany({ where: { task_id: { in: ids } } });
    await prisma.activityLog.deleteMany({ where: { entity_id: { in: ids } } });
    await prisma.task.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: otherId } });
    await prisma.$disconnect();
  });

  it("releases the card as the Release tap does on a yes to the release question, and records the question and his answer on the card", async () => {
    const id = await mk('release me');
    authMock.mockResolvedValue(front());
    const sent = await yes(id, { asked_at: new Date(Date.now() - 120_000).toISOString() });
    const res = await post(id, sent);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.release.ok).toBe(true);
    expect(body.reading).toBe('yes_to_question');
    const after = await row(id);
    expect(after.status).toBe('not_started');
    expect(after.assignee_id).toBe(DOX_USER_ID); // a sorted release hands the card to Dox, as the tap does
    expect(after.tags).toEqual(expect.arrayContaining(['keep-me', 'from-triage']));
    const [c] = await comments(id);
    expect(c.id).toBe(body.comment_id);
    expect(c.content).toMatch(/^Released from Triage by the front session on Mike's yes\./);
    expect(c.content).toContain(`Bast asked (${BASE.said_where}, ${new Date(sent.asked_at as string).toISOString()}):\n"${QUESTION}"`);
    expect(c.content).toContain(`Mike answered (${BASE.said_where}, ${new Date(BASE.said_at).toISOString()}):\n"Yes"`);
    expect([c.is_internal, c.client_visible, c.actor_lane, c.user_id]).toEqual([true, false, 'front-session', BAST_USER_ID]);
    const line = await prisma.triageChange.findFirstOrThrow({ where: { task_id: id, area: 'release' } });
    expect(line.line).toBe("Released by the front session on Mike's yes");
    expect(line.note).toBe(`"Yes" (${BASE.said_where})`);
    expect(line.by_lane).toBe('front-session');
    expect(line.detail).toEqual({ door: 'front_session', question: QUESTION, answer: 'Yes', asked_at: sent.asked_at, said_at: BASE.said_at, said_where: BASE.said_where, release_version: sent.release_version, conversation_id: null, question_seq: null, answer_seq: null });
    // Mike's 72 hour Undo covers it, like any release from his home screen.
    await runHomeUndo(prisma, MIKE_USER_ID, body.release.action_id, new Date(Date.now() + 60_000));
    expect((await row(id)).status).toBe('triage');
  });

  it("his own \"release it\" after a message that showed the why releases, with no release question needed", async () => {
    const id = await mk('release it');
    authMock.mockResolvedValue(front());
    const res = await post(id, await yes(id, { question: `The why: ${WHY}`, answer: 'Release it.' }));
    expect(res.status).toBe(200);
    expect((await res.json()).reading).toBe('release_instruction');
    expect((await row(id)).status).toBe('not_started');
  });

  it('refuses each answer that is not a deliberate yes with the why shown, in plain words with the card\'s why, and changes nothing', async () => {
    const id = await mk('refusals');
    authMock.mockResolvedValue(front());
    const cases: [Record<string, unknown>, string][] = [
      [{ answer: "That's the project, it should cover billing too" }, 'not_clear_yes'],
      [{ answer: 'Yes, but change the title first' }, 'not_clear_yes'],
      [{ answer: 'This is great. Let\'s release it' }, 'not_clear_yes'],
      [{ answer: 'yes?' }, 'not_clear_yes'],
      [{ question: 'Should I release it?' }, 'why_not_shown'],
      [{ question: 'Want me to rename it?', answer: 'Release it' }, 'why_not_shown'],
      [{ question: `${WHY}\n\nShould I wait before I release it?` }, 'question_not_release'],
      [{ question: `${WHY}\n\nShould I release it? Also want me to add billing?` }, 'question_not_release'],
    ];
    const card = (await loadCards(prisma, [id]))[0];
    for (const [over, code] of cases) {
      const res = await post(id, await yes(id, over));
      expect(res.status, JSON.stringify(over)).toBe(409);
      const b = await res.json();
      expect(b.code, JSON.stringify(over)).toBe(code);
      expect(b.error).toContain('Nothing was released');
      expect(b.why).toBe(WHY);
      expect(b.release_version).toBe(card.release_version);
      expect(typeof b.release_line).toBe('string');
    }
    expect((await row(id)).status).toBe('triage');
    expect(await comments(id)).toHaveLength(0);
    expect(await prisma.triageChange.count({ where: { task_id: id } })).toBe(0);
  });

  it('a card whose why changed after the version shown is refused card_changed, saying what changed and carrying the new why; asked again, it releases', async () => {
    const id = await mk('why edited');
    authMock.mockResolvedValue(front());
    const shown = await yes(id);
    const newWhy = 'It lets the test release the card after an edit.';
    const edited = await patchTask({ actor: { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session' }, id, body: { description: WHY_DESCRIPTION.replace(WHY, newWhy) } });
    expect(edited.ok).toBe(true);
    const refused = await post(id, shown);
    expect(refused.status).toBe(409);
    const b = await refused.json();
    expect(b.code).toBe('card_changed');
    expect(b.what_changed).toBe('Why changed by Mike');
    expect(b.why).toBe(newWhy);
    expect(b.release_version).not.toBe(shown.release_version);
    expect((await row(id)).status).toBe('triage');
    expect(await comments(id)).toHaveLength(0);
    // the old question with the new version: the new why was never shown
    const stale = await post(id, { ...shown, release_version: b.release_version });
    expect((await stale.json()).code).toBe('why_not_shown');
    // shown the new why and asked again: his yes releases
    const ok = await post(id, { ...shown, release_version: b.release_version, question: `${newWhy}\n\nShould I release it?` });
    expect(ok.status).toBe(200);
  });

  it('a checklist line or title edit after the version shown is refused card_changed too; a checklist tick is not a change', async () => {
    authMock.mockResolvedValue(front());
    const mikeAuth: AuthPayload = { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session' };
    const item = { id: 'r1', type: 'item' as const, text: 'Do the thing', completed: false, sort_order: 0 };
    const titled = await mk('title edit', { requirements: [item] });
    const shownT = await yes(titled);
    await patchTask({ actor: mikeAuth, id: titled, body: { title: `${tag} title edited` } });
    const r1 = await post(titled, shownT);
    expect(await r1.json()).toMatchObject({ code: 'card_changed', what_changed: 'Card text changed by Mike' });
    const ticked = await mk('tick', { requirements: [item] });
    const shown = await yes(ticked);
    await patchTask({ actor: mikeAuth, id: ticked, body: { requirements: [{ ...item, completed: true, completed_at: new Date().toISOString(), completed_by: MIKE_USER_ID }] } });
    expect((await post(ticked, shown)).status).toBe(200);
    const lined = await mk('line edit', { requirements: [item] });
    const shownL = await yes(lined);
    await patchTask({ actor: mikeAuth, id: lined, body: { requirements: [{ ...item, text: 'Do the other thing' }] } });
    expect((await (await post(lined, shownL)).json()).code).toBe('card_changed');
  });

  it('a card with no why: 409 needs_why with a plain reason, nothing moves and nothing is written', async () => {
    const id = await mk('no why', { description: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: 'One sentence idea.' }], children: [] }]) });
    authMock.mockResolvedValue(front());
    const refused = await post(id, await yes(id));
    expect(refused.status).toBe(409);
    const body = await refused.json();
    expect(body.code).toBe('needs_why');
    expect(body.error ?? body.message).toContain('needs a why');
    expect(body.why).toBeNull();
    const after = await row(id);
    expect(after.status).toBe('triage');
    expect(after.assignee_id).toBeNull();
    expect(await comments(id)).toHaveLength(0);
  });

  it('an unsorted card: refused as not sorted, then the front session sorts it, reads the new version and it releases on his yes', async () => {
    const id = await mk('unsorted from the front session', { triage_kind: null, created_by_id: MIKE_USER_ID });
    authMock.mockResolvedValue(front());
    const refused = await post(id, await yes(id));
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe('not_sorted');
    expect((await row(id)).status).toBe('triage');
    expect(await comments(id)).toHaveLength(0); // the request was taken back out
    const before = await yes(id);
    // release.py show --kind: the same key sorts the card, then reads it for the version to show Mike
    const sorted = await patchTriage(new NextRequest(new URL(`http://localhost/api/tasks/${id}/triage`), { method: 'PATCH', body: JSON.stringify({ kind: 'project_setup' }) } as never), params(id));
    expect(sorted.status).toBe(200);
    expect(await sorted.json()).toMatchObject({ kind: 'project_setup', release_ready: true });
    // sorting moved the version: a yes to the card before the sort is refused
    expect((await (await post(id, before)).json()).code).toBe('card_changed');
    const res = await post(id, await yes(id));
    expect(res.status).toBe(200);
    const after = await row(id);
    expect(after.status).toBe('not_started');
    expect(after.project_id).toBeNull();
    expect(after.assignee_id).toBe(DOX_USER_ID);
    expect(after.tags).toEqual(expect.arrayContaining(['keep-me', 'kickoff', 'from-triage']));
    const all = await comments(id);
    expect(all).toHaveLength(1);
    expect(all[0].content).toMatch(/^Released from Triage by the front session/);
    const kindLine = await prisma.triageChange.findFirstOrThrow({ where: { task_id: id, area: 'card' } });
    expect(kindLine.line).toBe('Kind set by the front session');
  });

  it('GET /api/tasks/:id/triage with the front-session key returns the card with its why and release_version', async () => {
    const id = await mk('read me');
    authMock.mockResolvedValue(front());
    const res = await getTriage(new NextRequest(new URL(`http://localhost/api/tasks/${id}/triage`)), params(id));
    expect(res.status).toBe(200);
    const card = await res.json();
    expect(card.why).toBe(WHY);
    expect(card.release_version).toBe((await loadCards(prisma, [id]))[0].release_version);
  });

  it('refuses the old body, a body without the question or the answer, empty fields, bad times, a question dated after the answer, an extra field and non-JSON; nothing changes', async () => {
    const id = await mk('bad bodies');
    authMock.mockResolvedValue(front());
    const good = await yes(id);
    const needsQuestion: unknown[] = [
      { mike_words: 'Release it', said_where: BASE.said_where, said_at: BASE.said_at },
      { mike_words: 'Release it', said_where: BASE.said_where, said_at: BASE.said_at, release_version: good.release_version },
      { ...good, mike_words: 'Release it' },
      { said_where: BASE.said_where, said_at: BASE.said_at },
      {},
      omit(good, 'question'),
      omit(good, 'answer'),
    ];
    for (const b of needsQuestion) {
      const res = await post(id, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expect((await res.json()).code, JSON.stringify(b)).toBe('release_needs_question');
    }
    const bad: unknown[] = [
      { ...good, answer: '   ' },
      { ...good, question: '' },
      omit(good, 'release_version'),
      { ...good, said_where: '' },
      { ...good, said_at: 'yesterday' },
      { ...good, asked_at: 'yesterday' },
      { ...good, said_at: new Date(Date.now() + 3600_000).toISOString() },
      { ...good, said_at: new Date(Date.now() + 6 * 60_000).toISOString() }, // past the five minute clock-skew allowance
      { ...good, asked_at: new Date(Date.parse(BASE.said_at) + 1000).toISOString() },
      { ...good, extra: 'field' },
      'not json',
    ];
    for (const b of bad) {
      const res = await post(id, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
    }
    expect((await row(id)).status).toBe('triage');
    expect(await comments(id)).toHaveLength(0);
  });

  it('refuses every other caller (Mike signed in, his own key, the chat lane, the triage desk, the worker lane, a shadow front-session key, another admin); nothing changes', async () => {
    const id = await mk('not yours');
    const body = await yes(id);
    const others: AuthPayload[] = [
      { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session' },
      { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'api_key', apiKeyId: 'k0' },
      { userId: BAST_USER_ID, role: 'pm', email: 'bast@test', via: 'api_key', apiKeyId: 'k3', lane: 'bast-chat', laneEnforced: true },
      { userId: BAST_USER_ID, role: 'pm', email: 'bast@test', via: 'api_key', apiKeyId: 'k4', lane: 'triage-desk', laneEnforced: true },
      { userId: BAST_USER_ID, role: 'pm', email: 'bast@test', via: 'api_key', apiKeyId: 'k5', lane: 'bast', laneEnforced: true },
      { userId: BAST_USER_ID, role: 'pm', email: 'bast@test', via: 'api_key', apiKeyId: 'k6', lane: 'front-session', laneEnforced: false },
      { userId: BAST_USER_ID, role: 'pm', email: 'bast@test', via: 'session', lane: 'front-session', laneEnforced: true },
      { userId: otherId, role: 'admin', email: 'o@test', via: 'session' },
      // the same enforced scope on a key that is not Bast's (the lane is minted for Bast only)
      { userId: otherId, role: 'admin', email: 'o@test', via: 'api_key', apiKeyId: 'k7', lane: 'front-session', laneEnforced: true },
      { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'api_key', apiKeyId: 'k8', lane: 'front-session', laneEnforced: true },
    ];
    for (const a of others) {
      authMock.mockResolvedValue(a);
      const res = await post(id, body);
      expect(res.status, JSON.stringify(a)).toBe(403);
      expect((await res.json()).code).toBe('front_session_only');
    }
    expect((await row(id)).status).toBe('triage');
    expect(await comments(id)).toHaveLength(0);
  });

  it('allows a said_at up to five minutes ahead of the server clock (clock skew)', async () => {
    const id = await mk('skew');
    authMock.mockResolvedValue(front());
    const res = await post(id, await yes(id, { said_at: new Date(Date.now() + 4 * 60_000).toISOString() }));
    expect(res.status).toBe(200);
    expect((await row(id)).status).toBe('not_started');
  });

  it('the record is on the card before it moves: when it cannot be written, the card never leaves Triage', async () => {
    const id = await mk('record fails');
    const failing = async () => {
      throw new Error('record write failed');
    };
    await expect(releaseOnMikesYes(prisma, front(), id, await yes(id), new Date(), { record: failing })).rejects.toThrow('record write failed');
    const after = await row(id);
    expect(after.status).toBe('triage');
    expect(after.tags).toEqual(['keep-me']);
    expect(await comments(id)).toHaveLength(0);
    // and the card can then be released normally
    authMock.mockResolvedValue(front());
    expect((await post(id, await yes(id))).status).toBe(200);
  });

  it('a release that fails after the card moved keeps the record on the card, worded as a failed request, never as a release', async () => {
    const id = await mk('fails after move');
    const movesThenFails = async () => {
      await prisma.task.update({ where: { id }, data: { status: 'not_started' } });
      throw new Error('later write failed');
    };
    await expect(releaseOnMikesYes(prisma, front(), id, await yes(id), new Date(), { release: movesThenFails as never })).rejects.toThrow('later write failed');
    expect((await row(id)).status).toBe('not_started');
    const kept = await comments(id);
    expect(kept).toHaveLength(1);
    expect(kept[0].content).toContain(`"${QUESTION}"`);
    expect(kept[0].content).toContain('that request returned an error (error)');
    expect(kept[0].content).toContain('this request or another release moved it');
    expect(kept[0].content).not.toContain('Released from Triage');
  });

  it('when the final rewording of the comment fails, what stays on the card is the request wording, which is still true', async () => {
    const failFinish = async () => {
      throw new Error('comment update failed');
    };
    const ok = await mk('finish fails after release');
    const res = await releaseOnMikesYes(prisma, front(), ok, await yes(ok), new Date(), { finish: failFinish });
    actionIds.push(res.release.action_id);
    expect((await row(ok)).status).toBe('not_started');
    const [a] = await comments(ok);
    expect(a.content.startsWith("The front session asked to release this card from Triage on Mike's yes.")).toBe(true);
    const moved = await mk('finish fails after failed release');
    const movesThenFails = async () => {
      await prisma.task.update({ where: { id: moved }, data: { status: 'not_started' } });
      throw new Error('later write failed');
    };
    await expect(releaseOnMikesYes(prisma, front(), moved, await yes(moved), new Date(), { release: movesThenFails as never, finish: failFinish })).rejects.toThrow('later write failed');
    const [b] = await comments(moved);
    expect(b.content.startsWith("The front session asked to release this card from Triage on Mike's yes.")).toBe(true);
    expect(b.content).not.toContain('Released from Triage');
  });

  it('two releases of the same card at once: one wins, and only the winner leaves a release record', async () => {
    const id = await mk('race');
    authMock.mockResolvedValue(front());
    const body = await yes(id);
    const results = await Promise.all([post(id, body), post(id, { ...body, answer: 'Go ahead' })]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).not.toBe(200);
    expect((await row(id)).status).toBe('not_started');
    const all = await comments(id);
    expect(all.filter((c) => c.content.startsWith('Released from Triage'))).toHaveLength(1);
    for (const c of all.filter((x) => !x.content.startsWith('Released from Triage'))) expect(c.content).toContain('that request returned an error');
  });

  it('a release that fails with the card still in Triage takes the record back out', async () => {
    const id = await mk('fails before move');
    const fails = async () => {
      throw new Error('refused');
    };
    await expect(releaseOnMikesYes(prisma, front(), id, await yes(id), new Date(), { release: fails as never })).rejects.toThrow('refused');
    expect((await row(id)).status).toBe('triage');
    expect(await comments(id)).toHaveLength(0);
  });

  it('the record is already on the card when the release runs', async () => {
    const id = await mk('record first');
    let seenStatus: string | null = null;
    let seenContent: string | null = null;
    const spy = async (db: typeof prisma, taskId: string, auth: AuthPayload, ask: Parameters<typeof recordRequest>[3]) => {
      const c = await recordRequest(db, taskId, auth, ask);
      seenStatus = (await row(taskId)).status;
      seenContent = (await comments(taskId))[0].content;
      return c;
    };
    const res = await releaseOnMikesYes(prisma, front(), id, await yes(id), new Date(), { record: spy });
    actionIds.push(res.release.action_id);
    expect(seenStatus).toBe('triage');
    expect(seenContent).toMatch(/^The front session asked to release this card/);
    expect((await row(id)).status).toBe('not_started');
    const after = await comments(id);
    expect(after.map((c) => c.id)).toEqual([res.comment_id]);
    expect(after[0].content).toMatch(/^Released from Triage by the front session/);
  });

  it('the front-session key still cannot move a card out of Triage through the task PATCH path', async () => {
    const id = await mk('patch path');
    await expect(patchTask({ actor: front(), id, body: { status: 'not_started' } })).rejects.toMatchObject({ statusCode: 403, code: 'triage_exit_forbidden' });
    expect((await row(id)).status).toBe('triage');
  });

  it('answers as the Release tap does: 404 off Triage, 409 for an unsorted card or a stale release_version; nothing is left on the card', async () => {
    authMock.mockResolvedValue(front());
    const done = await mk('already out', { status: 'not_started' });
    expect((await post(done, await yes(done))).status).toBe(404);
    expect((await post('not-a-uuid', await yes(done))).status).toBe(404);
    const unsorted = await mk('unsorted', { triage_kind: null });
    const r1 = await post(unsorted, await yes(unsorted));
    expect(r1.status).toBe(409);
    expect((await r1.json()).code).toBe('not_sorted');
    const stale = await mk('stale');
    const body = await yes(stale);
    await prisma.task.update({ where: { id: stale }, data: { triage_rev: { increment: 1 } } });
    const r2 = await post(stale, body);
    expect(r2.status).toBe(409);
    expect((await r2.json()).code).toBe('card_changed');
    for (const id of [done, unsorted, stale]) expect(await comments(id)).toHaveLength(0);
    expect((await row(stale)).status).toBe('triage');
  });
});
