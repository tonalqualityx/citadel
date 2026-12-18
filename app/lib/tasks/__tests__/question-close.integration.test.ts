// @vitest-environment node
/**
 * A card's questions close with it (dashboard version C step 2, task 066d4fd5; spec 7.6), against a real scratch Postgres.
 * Marking a card done (or dropping it) withdraws every open question homed on that card, one that also blocks another card
 * included; that card is released and told (Dox named when he asked). Questions homed on the project, and other cards'
 * questions, stay open. A card that only moves to review keeps its questions.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { MIKE_USER_ID, BAST_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { DOX_USER_ID } from '@/lib/dox/identity';
import { patchTask } from '@/lib/services/task-patch';
import { WHY_DESCRIPTION } from '@/lib/tasks/__tests__/fixtures/why';
import { closedWithCardComment, closedWithCardReason, movedWithCardComment } from '../question-close';

describe('question close words', () => {
  it('names the day and whether the card was finished or dropped', () => {
    const at = new Date('2031-03-12T15:00:00Z');
    expect(closedWithCardReason('done', at)).toBe('Closed with its card on March 12, 2031.');
    expect(closedWithCardReason('abandoned', at)).toBe('Its card was dropped on March 12, 2031.');
  });
  it('tells the blocked card, and names Dox only when he asked', () => {
    const card = { id: '11111111-1111-4111-8111-111111111111', title: 'Pick the fonts' };
    expect(closedWithCardComment('Serif or sans?', card, false)).toBe(
      'The question "Serif or sans?" closed with its card Pick the fonts (https://citadel.becomeindelible.com/tasks/11111111-1111-4111-8111-111111111111), so this card no longer waits on it. ~ Bast',
    );
    expect(closedWithCardComment('Serif or sans?', card, true)).toMatch(/^@Dox The question "Serif or sans\?" closed with its card .* If the answer still matters, ask it again on the project\. ~ Bast$/);
    expect(closedWithCardComment('Serif or sans?', card, true)).not.toMatch(/[–—]/);
  });
});

describe.skipIf(!SCRATCH)('a card\'s questions close with it (real database)', () => {
  const tag = `qc${Date.now()}`;
  const taskIds: string[] = [];
  let projectId = '';
  let clientId = '';

  const mkTask = async (title: string, extra: Record<string, unknown> = {}) => {
    const t = await prisma.task.create({ data: { title: `${tag} ${title}`, status: 'not_started', description: WHY_DESCRIPTION, project_id: projectId, ...extra } as never });
    taskIds.push(t.id);
    return t.id;
  };
  const ask = async (home: { task_id?: string; project_id?: string }, question: string, extra: Record<string, unknown> = {}) =>
    (
      await prisma.taskQuestion.create({
        data: { ...home, question, what_it_is: 'x', sources: [], checked: 'x', unknown: 'x', if_nobody: 'The card waits.', if_nobody_action: 'wait', ...extra } as never,
      })
    ).id;
  const q = (id: string) => prisma.taskQuestion.findUniqueOrThrow({ where: { id } });
  const task = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } });
  const close = async (id: string, status: 'done' | 'abandoned' | 'review') => {
    const actor = await prisma.user.findUniqueOrThrow({ where: { id: MIKE_USER_ID } });
    const out = await patchTask({ actor: { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session', name: actor.name } as never, id, body: { status } });
    expect(out.ok).toBe(true);
  };

  beforeAll(async () => {
    await prisma.user.upsert({ where: { id: MIKE_USER_ID }, update: {}, create: { id: MIKE_USER_ID, email: `mike-${tag}@example.test`, password_hash: 'x', name: 'Mike', role: 'admin' } });
    await prisma.user.upsert({ where: { id: BAST_USER_ID }, update: {}, create: { id: BAST_USER_ID, email: `bast-${tag}@example.test`, password_hash: 'x', name: 'Bast', role: 'pm' } });
    clientId = (await prisma.client.create({ data: { name: `${tag} Co`, type: 'direct', status: 'active' } })).id;
    projectId = (await prisma.project.create({ data: { name: `${tag} project`, client_id: clientId, status: 'in_progress' } })).id;
  });
  afterAll(async () => {
    if (!SCRATCH) return;
    await prisma.notification.deleteMany({ where: { entity_id: { in: taskIds } } });
    await prisma.activityLog.deleteMany({ where: { entity_id: { in: taskIds } } });
    await prisma.comment.deleteMany({ where: { task_id: { in: taskIds } } });
    await prisma.taskQuestion.deleteMany({ where: { OR: [{ task_id: { in: taskIds } }, ...(projectId ? [{ project_id: projectId }] : [])] } });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (clientId) await prisma.clientContact.deleteMany({ where: { client_id: clientId } });
    if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
    await prisma.$disconnect();
  });

  it('done closes every open question homed on the card, releases and tells the cards they blocked, and leaves the rest open', async () => {
    const home = await mkTask('pick the fonts', { status: 'in_progress', tags: ['held-for-questions', 'repo:x'] });
    const waits = await mkTask('build the type scale', { status: 'blocked' });
    const doxWaits = await mkTask('write the style guide', { status: 'blocked' });
    const other = await mkTask('pick the photos');
    const q1 = await ask({ task_id: home }, 'Serif or sans?', { blocks: { connect: [{ id: waits }] } });
    const q2 = await ask({ task_id: home }, 'Which weight for body text?', { asked_by_user_id: DOX_USER_ID, asked_by_lane: 'dox', blocks: { connect: [{ id: doxWaits }] } });
    const answered = await ask({ task_id: home }, 'Old question already answered', { state: 'answered', answered_at: new Date(), answer_text: 'Yes' });
    const onProject = await ask({ project_id: projectId }, 'Which launch week?');
    const onOther = await ask({ task_id: other }, 'Stock or shoot?');

    await close(home, 'done');

    for (const id of [q1, q2]) {
      const row = await q(id);
      expect(row.state).toBe('withdrawn');
      expect(row.withdrawn_reason).toMatch(/^Closed with its card on [A-Z][a-z]+ \d{1,2}, \d{4}\.$/);
      expect(row.withdrawn_at).not.toBeNull();
    }
    expect((await q(answered)).state).toBe('answered');
    expect((await q(onProject)).state).toBe('open');
    expect((await q(onOther)).state).toBe('open');

    // The card's own hold marker goes with its last open question.
    expect((await task(home)).tags).toEqual(['repo:x']);

    // The cards the questions blocked are released and told; Dox is named on the one he asked.
    expect((await task(waits)).status).toBe('not_started');
    expect((await task(doxWaits)).status).toBe('not_started');
    const told = await prisma.comment.findMany({ where: { task_id: { in: [waits, doxWaits] } } });
    const plain = told.find((c) => c.task_id === waits)!;
    expect(plain.content).toBe(`The question "Serif or sans?" closed with its card ${tag} pick the fonts (https://citadel.becomeindelible.com/tasks/${home}), so this card no longer waits on it. ~ Bast`);
    expect(plain).toMatchObject({ user_id: BAST_USER_ID, is_internal: true, client_visible: false, mentioned_user_ids: [] });
    const dox = told.find((c) => c.task_id === doxWaits)!;
    expect(dox.content.startsWith('@Dox ')).toBe(true);
    expect(dox.mentioned_user_ids).toEqual([DOX_USER_ID]);
    expect((await task(doxWaits)).tags).toContain('asked-dox');
    expect(told).toHaveLength(2);

    // Nothing was said on the card that kept its own question.
    expect(await prisma.comment.count({ where: { task_id: other } })).toBe(0);
  });

  it('a dropped card closes its questions with the dropped reason', async () => {
    const home = await mkTask('a card we dropped');
    const qid = await ask({ task_id: home }, 'Still needed?');
    await close(home, 'abandoned');
    const row = await q(qid);
    expect(row.state).toBe('withdrawn');
    expect(row.withdrawn_reason).toMatch(/^Its card was dropped on /);
  });

  // Task 2fa90cb1 (handbook section 10, waiting on a client is its own gate): a question to the client that still blocks live
  // work is not closed with the card that sent it. It moves to the oldest live card it blocks, which stays blocked.
  it('an open question to a client that blocks live work moves to that card instead of closing, and the card stays blocked', async () => {
    const contact = (await prisma.clientContact.create({ data: { client_id: clientId, name: `Lan ${tag}`, email: `lan-${tag}@example.test` } })).id;
    const send = await mkTask('send the questions to the client', { status: 'in_progress' });
    const first = await mkTask('load the new prices', { status: 'blocked' });
    const second = await mkTask('update the builder fees', { status: 'blocked' });
    const finished = await mkTask('an older card already done', { status: 'done' });
    const gate = await ask({ task_id: send }, 'Which fees for 2027?', { asked_of_contact_id: contact, blocks: { connect: [{ id: second }, { id: first }, { id: finished }] } });
    const nothingLive = await ask({ task_id: send }, 'Anything else?', { asked_of_contact_id: contact, blocks: { connect: [{ id: finished }] } });
    await close(send, 'done');
    const row = await q(gate);
    expect(row).toMatchObject({ state: 'open', task_id: first });
    expect((await task(first)).status).toBe('blocked');
    expect((await task(second)).status).toBe('blocked');
    const note = await prisma.comment.findFirstOrThrow({ where: { task_id: first } });
    expect(note.content).toBe(movedWithCardComment('Which fees for 2027?', { id: send, title: `${tag} send the questions to the client` }));
    // A client question that holds no live work closes with its card like any other.
    expect((await q(nothingLive)).state).toBe('withdrawn');
  });

  it('the backfill moves an open client question off a card already closed, and leaves the rest', async () => {
    const contact = (await prisma.clientContact.create({ data: { client_id: clientId, name: `Ash ${tag}`, email: `ash-${tag}@example.test` } })).id;
    const sent = await mkTask('sent long ago', { status: 'done' });
    const held = await mkTask('held for the answer', { status: 'blocked' });
    const gate = await ask({ task_id: sent }, 'Keep the walnut?', { asked_of_contact_id: contact, blocks: { connect: [{ id: held }] } });
    const mine = await ask({ task_id: sent }, 'A question of Mike\'s', { blocks: { connect: [{ id: held }] } });
    const sql = readFileSync(path.join(process.cwd(), 'prisma/migrations/20261226120000_client_gate_questions_leave_closed_cards/migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(sql);
    expect(await q(gate)).toMatchObject({ state: 'open', task_id: held });
    expect(await q(mine)).toMatchObject({ state: 'open', task_id: sent }); // not a client question: the hub hides it, the sweep withdraws it
    expect((await task(held)).status).toBe('blocked');
    await prisma.$executeRawUnsafe(sql); // run twice: nothing more moves
    expect(await q(gate)).toMatchObject({ task_id: held });
  });

  it('a card that only moves to review keeps its questions open', async () => {
    const home = await mkTask('a card in review', { status: 'in_progress' });
    const qid = await ask({ task_id: home }, 'Ready to show?');
    await close(home, 'review');
    expect((await q(qid)).state).toBe('open');
  });
});
