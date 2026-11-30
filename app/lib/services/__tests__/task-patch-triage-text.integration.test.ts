// @vitest-environment node
/**
 * A text edit on a Triage card is a change Mike must see before releasing (task b6ba58b0): patchTask raises triage_rev and writes a change
 * line, "Why changed by ..." when the why moved and "Card text changed by ..." otherwise. A checklist tick, a tag, and any edit to a card that
 * is not in Triage write nothing.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '@/lib/db/prisma';
import type { AuthPayload } from '@/lib/auth/middleware';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import { BAST_USER_ID, MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { patchTask } from '@/lib/services/task-patch';
import { WHY_DESCRIPTION } from '@/lib/tasks/__tests__/fixtures/why';

describe.skipIf(!SCRATCH)('patchTask: a text edit on a Triage card (real database)', () => {
  const tag = `tpt${Date.now()}`;
  const ids: string[] = [];
  const MIKE: AuthPayload = { userId: MIKE_USER_ID, role: 'admin', email: 'mike@test', via: 'session' };
  const item = { id: 'r1', type: 'item' as const, text: 'Do the thing', completed: false, sort_order: 0 };
  const mk = async (status: 'triage' | 'not_started' = 'triage') => {
    const t = await prisma.task.create({ data: { title: `${tag} card`, status, triage_kind: 'task', description: WHY_DESCRIPTION, requirements: [item] } as never });
    ids.push(t.id);
    return t.id;
  };
  const rev = async (id: string) => (await prisma.task.findUniqueOrThrow({ where: { id } })).triage_rev;
  const lines = (id: string) => prisma.triageChange.findMany({ where: { task_id: id }, orderBy: { created_at: 'asc' } });

  beforeAll(async () => {
    await prisma.user.upsert({ where: { id: MIKE_USER_ID }, update: {}, create: { id: MIKE_USER_ID, email: `mike-${tag}@example.test`, password_hash: 'x', name: 'Mike', role: 'admin' } });
    await prisma.user.upsert({ where: { id: BAST_USER_ID }, update: {}, create: { id: BAST_USER_ID, email: `bast-${tag}@example.test`, password_hash: 'x', name: 'Bast', role: 'pm' } });
  });
  afterAll(async () => {
    await prisma.triageChange.deleteMany({ where: { task_id: { in: ids } } });
    await prisma.activityLog.deleteMany({ where: { entity_id: { in: ids } } });
    await prisma.task.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('an edited why raises triage_rev and writes "Why changed by Mike"', async () => {
    const id = await mk();
    const r0 = await rev(id);
    await patchTask({ actor: MIKE, id, body: { description: WHY_DESCRIPTION.replace('It lets the test release the card.', 'It lets the test release a better card.') } });
    expect(await rev(id)).toBe(r0 + 1);
    const [l] = await lines(id);
    expect([l.area, l.line, l.by]).toEqual(['text', 'Why changed by Mike', 'Mike']);
  });

  it('a what edit, a title edit or a checklist line edit writes "Card text changed by Mike"', async () => {
    const id = await mk();
    await patchTask({ actor: MIKE, id, body: { description: WHY_DESCRIPTION.replace('A test card.', 'A different test card.') } });
    await patchTask({ actor: MIKE, id, body: { title: `${tag} renamed` } });
    await patchTask({ actor: MIKE, id, body: { requirements: [{ ...item, text: 'Do the other thing' }] } });
    expect((await lines(id)).map((l) => l.line)).toEqual(['Card text changed by Mike', 'Card text changed by Mike', 'Card text changed by Mike']);
    expect(await rev(id)).toBe(3);
  });

  it('a checklist tick, a tag, the same text saved again, and any edit to a card out of Triage write nothing', async () => {
    const id = await mk();
    await patchTask({ actor: MIKE, id, body: { requirements: [{ ...item, completed: true, completed_at: new Date().toISOString(), completed_by: MIKE_USER_ID }] } });
    await patchTask({ actor: MIKE, id, body: { tags: ['a-tag'] } });
    await patchTask({ actor: MIKE, id, body: { description: WHY_DESCRIPTION } });
    expect(await lines(id)).toHaveLength(0);
    expect(await rev(id)).toBe(0);
    const out = await mk('not_started');
    await patchTask({ actor: MIKE, id: out, body: { description: WHY_DESCRIPTION.replace('It lets the test release the card.', 'Something else entirely now.') } });
    expect(await lines(out)).toHaveLength(0);
  });
});
