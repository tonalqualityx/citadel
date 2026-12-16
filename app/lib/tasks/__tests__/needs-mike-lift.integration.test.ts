// @vitest-environment node
/**
 * needs-mike comes off a card once nothing holds it for Mike (task 8572d041), against a real scratch Postgres: his answer frees the
 * question's card and the cards it blocks, his closed task frees the cards it blocks and the card it was filed for, the daily sweep
 * frees the rest, and every hold (open question, open Mike task, key waiting, failure flag, triage, a fresh change) keeps the tag.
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
import { MIKE_USER_ID, BOT_USER_IDS, BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { POST as addQ } from '@/app/api/tasks/[id]/questions/route';
import { POST as answerQ } from '@/app/api/tasks/[id]/questions/[qid]/answer/route';
import { POST as sweepRoute } from '@/app/api/tasks/needs-mike-sweep/route';
import { patchTask } from '@/lib/services/task-patch';
import { sweepNeedsMike, taskIdFromLink, taskIdsLinkedIn, mikeHoldsOn, SWEEP_GRACE_MS } from '../needs-mike-lift';
import { WHY_DESCRIPTION } from '@/lib/tasks/__tests__/fixtures/why';

const authMock = requireAuth as Mock;
const NM = 'needs-mike';
const taskParams = (id: string) => ({ params: Promise.resolve({ id }) });
const qParams = (id: string, qid: string) => ({ params: Promise.resolve({ id, qid }) });
const req = (body?: unknown) => new NextRequest('http://localhost/api/x', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const QUESTION = (question: string) => ({
  question,
  what_it_is: 'The launch needs a call before the worker goes on.',
  sources: [{ who: 'Mike', said: 'Ask me before launch', at: '2026-12-15' }],
  checked: 'The staged site and the plan were both read.',
  unknown: 'Which of the two fixes Mike wants.',
  if_nobody: 'The card waits.',
  if_nobody_action: 'wait',
});
const OLD = new Date(Date.now() - 2 * SWEEP_GRACE_MS);

describe('taskIdFromLink', () => {
  it('reads the task id from a Citadel task link and nothing else', () => {
    expect(taskIdFromLink('https://citadel.becomeindelible.com/tasks/8572D041-f1c8-45e7-95d8-20c7fa45c6cd')).toBe('8572d041-f1c8-45e7-95d8-20c7fa45c6cd');
    expect(taskIdFromLink('https://example.com/page')).toBeNull();
    expect(taskIdFromLink(null)).toBeNull();
  });
  it('reads every task linked in a description, once each', () => {
    const a = '8572d041-f1c8-45e7-95d8-20c7fa45c6cd';
    const b = '098d2b98-944a-4181-b4ac-b1a6e19fd996';
    const desc = JSON.stringify([{ type: 'link', href: `https://citadel.becomeindelible.com/tasks/${a}` }, { text: `see /tasks/${b} and /tasks/${a.toUpperCase()}` }]);
    expect(taskIdsLinkedIn(desc)).toEqual([a, b]);
    expect(taskIdsLinkedIn(null)).toEqual([]);
  });
});

describe.skipIf(!SCRATCH)('needs-mike lift (real database)', () => {
  const tag = `nml${Date.now()}`;
  const taskIds: string[] = [];
  const mike = (): AuthPayload => ({ userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session' });
  const chat = (): AuthPayload => ({ userId: BOT_USER_IDS[0], role: 'pm', email: 'bot@test', via: 'api_key', apiKeyId: 'k3', lane: 'bast-chat', laneEnforced: true });
  const as = (a: AuthPayload) => authMock.mockResolvedValue(a);

  const mkTask = async (title: string, extra: Record<string, unknown> = {}) => {
    const t = await prisma.task.create({ data: { title: `${tag} ${title}`, status: 'not_started', description: WHY_DESCRIPTION, ...extra } as never });
    taskIds.push(t.id);
    return t.id;
  };
  const tags = async (id: string) => (await prisma.task.findUniqueOrThrow({ where: { id } })).tags;
  const age = (id: string) => prisma.$executeRaw`UPDATE tasks SET updated_at = ${OLD} WHERE id = ${id}::uuid`;
  const ask = async (taskId: string, question: string) => {
    as(chat());
    const res = await addQ(req(QUESTION(question)), taskParams(taskId));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    return (await res.json()) as { id: string };
  };
  const answer = async (taskId: string, qid: string, text: string) => {
    const row = await prisma.taskQuestion.findUniqueOrThrow({ where: { id: qid } });
    as(mike());
    const res = await answerQ(req({ version: row.updated_at.toISOString(), text }), qParams(taskId, qid));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  };
  const close = async (id: string, status: 'done' | 'abandoned' = 'done') => {
    const actor = await prisma.user.findUniqueOrThrow({ where: { id: MIKE_USER_ID } });
    await patchTask({ actor: { ...mike(), name: actor.name } as never, id, body: { status } });
  };

  beforeAll(async () => {
    await prisma.user.upsert({ where: { id: MIKE_USER_ID }, update: {}, create: { id: MIKE_USER_ID, email: `mike-${tag}@example.test`, password_hash: 'x', name: 'Mike', role: 'admin' } });
    await prisma.user.upsert({ where: { id: BAST_USER_ID }, update: {}, create: { id: BAST_USER_ID, email: `bast-${tag}@example.test`, password_hash: 'x', name: 'Bast', role: 'pm' } });
  });
  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { entity_id: { in: taskIds } } });
    await prisma.activityLog.deleteMany({ where: { entity_id: { in: taskIds } } });
    await prisma.secretDrop.deleteMany({ where: { task_id: { in: taskIds } } });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
    await prisma.$disconnect();
  });

  describe('Mike answers a question', () => {
    it('takes needs-mike off the question\'s card and off the cards it blocks, and leaves other tags alone', async () => {
      const home = await mkTask('speed card', { tags: [NM, 'repo:vcdp'] });
      const other = await mkTask('launch card', { status: 'blocked', tags: [NM] });
      const q = await ask(home, 'Smaller phone image or later fonts?');
      await prisma.taskQuestion.update({ where: { id: q.id }, data: { blocks: { connect: [{ id: other }] } } });
      await answer(home, q.id, 'Neither: crop the master and serve phone sizes.');
      expect(await tags(home)).toEqual(['repo:vcdp']);
      expect(await tags(other)).toEqual([]);
    });

    it('keeps needs-mike while another question on the card is still open', async () => {
      const home = await mkTask('two questions', { tags: [NM] });
      const a = await ask(home, 'First call?');
      await ask(home, 'Second call?');
      await answer(home, a.id, 'Yes.');
      expect(await tags(home)).toEqual([NM]);
    });
  });

  describe('Mike closes his task', () => {
    it('frees the card it blocks and the card its link names; the card it blocks is released to the worker', async () => {
      const blocked = await mkTask('QA sweep', { tags: [NM] });
      const named = await mkTask('launch card named by link', { tags: [NM, 'keep'] });
      const his = await mkTask('his rulings', { assignee_id: MIKE_USER_ID, origin_url: `https://citadel.becomeindelible.com/tasks/${named}` });
      await prisma.task.update({ where: { id: blocked }, data: { status: 'blocked', blocked_by: { connect: [{ id: his }] } } });
      await close(his);
      const b = await prisma.task.findUniqueOrThrow({ where: { id: blocked } });
      expect(b.tags).toEqual([]);
      expect(b.status).toBe('not_started');
      expect(await tags(named)).toEqual(['keep']);
      const note = await prisma.comment.findFirst({ where: { task_id: blocked }, orderBy: { created_at: 'desc' } });
      expect(note).toMatchObject({ user_id: BAST_USER_ID, is_internal: true, client_visible: false });
      expect(note?.content).toContain(`/tasks/${his}`);
    });

    it('frees a card his task links in its description, the way create-task.py files it', async () => {
      const named = await mkTask('linked in description', { tags: [NM] });
      const desc = JSON.stringify([{ type: 'paragraph', content: [{ type: 'link', href: `https://citadel.becomeindelible.com/tasks/${named}`, content: [] }] }]);
      const his = await mkTask('his step with a source link', { assignee_id: MIKE_USER_ID, description: desc });
      await age(named);
      expect(await mikeHoldsOn(prisma, { id: named, tags: [NM] })).toEqual(['mike_task_for']);
      expect((await sweepNeedsMike()).lifted).not.toContain(named);
      await close(his);
      expect(await tags(named)).toEqual([]);
    });

    it('abandoning his task frees the card too', async () => {
      const named = await mkTask('abandon target', { tags: [NM] });
      const his = await mkTask('his abandoned step', { assignee_id: MIKE_USER_ID, origin_url: `https://citadel.becomeindelible.com/tasks/${named}` });
      await close(his, 'abandoned');
      expect(await tags(named)).toEqual([]);
    });

    it('a task that is not Mike\'s frees nothing, and a second open task of his keeps the tag', async () => {
      const card = await mkTask('two of his', { tags: [NM] });
      const notHis = await mkTask('bast step', { assignee_id: BAST_USER_ID });
      const his1 = await mkTask('his first', { assignee_id: MIKE_USER_ID });
      const his2 = await mkTask('his second', { assignee_id: MIKE_USER_ID });
      await prisma.task.update({ where: { id: card }, data: { status: 'blocked', blocked_by: { connect: [{ id: notHis }, { id: his1 }, { id: his2 }] } } });
      await close(notHis);
      await close(his1);
      expect(await tags(card)).toEqual([NM]);
      await close(his2);
      expect(await tags(card)).toEqual([]);
    });
  });

  describe('the daily sweep', () => {
    it('frees a stale card with nothing behind it and keeps every held one', async () => {
      const free = await mkTask('sweep free', { tags: [NM] });
      const fresh = await mkTask('sweep fresh', { tags: [NM] });
      const triage = await mkTask('sweep triage', { status: 'triage', tags: [NM] });
      const failed = await mkTask('sweep failed', { tags: [NM, 'retry-cap'] });
      const asked = await mkTask('sweep asked', { tags: [NM] });
      await ask(asked, 'Still open?');
      const keyWait = await mkTask('sweep key', { tags: [NM, 'awaiting-key'] });
      await prisma.secretDrop.create({ data: { key_name: 'TEST_KEY', label: 'test', task_id: keyWait, public_key: {}, expires_at: new Date(Date.now() + 86_400_000) } });
      const pointed = await mkTask('sweep pointed', { tags: [NM] });
      await mkTask('his open step', { assignee_id: MIKE_USER_ID, origin_url: `https://citadel.becomeindelible.com/tasks/${pointed}` });
      for (const id of [free, triage, failed, asked, keyWait, pointed]) await age(id);

      expect(await mikeHoldsOn(prisma, { id: asked, tags: [NM] })).toEqual(['open_question']);
      expect(await mikeHoldsOn(prisma, { id: keyWait, tags: [NM] })).toEqual(['key_waiting']);
      expect(await mikeHoldsOn(prisma, { id: pointed, tags: [NM] })).toEqual(['mike_task_for']);

      const out = await sweepNeedsMike();
      expect(out.lifted).toContain(free);
      for (const id of [fresh, triage, failed, asked, keyWait, pointed]) expect(out.lifted).not.toContain(id);
      expect(await tags(free)).toEqual([]);
      expect(await tags(fresh)).toEqual([NM]);
      expect(await tags(failed)).toEqual([NM, 'retry-cap']);
      const note = await prisma.comment.findFirst({ where: { task_id: free } });
      expect(note?.content).toMatch(/^needs-mike is off: .* ~ Bast$/);
      // Idempotent: a second run changes nothing it already changed.
      expect((await sweepNeedsMike()).lifted).not.toContain(free);
    });

    it('the route answers pm and admin only', async () => {
      as({ userId: BAST_USER_ID, role: 'tech', email: 't@test', via: 'session' });
      expect((await sweepRoute()).status).toBe(403);
      as(mike());
      const res = await sweepRoute();
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ checked: expect.any(Number), lifted: expect.any(Number) });
    });
  });
});
