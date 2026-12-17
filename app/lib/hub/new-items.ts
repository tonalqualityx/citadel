/** The report feed (spec 5.5): a report page sent to Mike lands in the New spot. Upsert on (user, report:<slug>). */
import type { PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import type { newItemSchema } from './schemas';

export async function upsertReport(db: PrismaClient, ownerId: string, body: z.infer<typeof newItemSchema>): Promise<{ ref_key: string }> {
  const ref_key = `report:${body.slug}`;
  const data = {
    title: body.title,
    url: body.url,
    task_id: body.task_id ?? null,
    mike_task_ids: body.mike_task_ids ?? [],
    question_ids: body.question_ids ?? [],
    sent_at: new Date(body.sent_at),
  };
  await db.hubNewItem.upsert({
    where: { user_id_ref_key: { user_id: ownerId, ref_key } },
    create: { user_id: ownerId, kind: 'report', ref_key, ...data },
    update: { title: data.title, url: data.url },
  });
  return { ref_key };
}
