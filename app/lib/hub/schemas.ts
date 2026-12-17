/** The hub's request bodies (spec 5.4 to 5.6), validated with zod; a key outside the grammar is 400. */
import { z } from 'zod';
import { isHubKey } from './keys';
import { MAX_KEYS, MAX_NOTE, REPORT_URL_PREFIX } from './rules';

const key = z.string().refine((k) => isHubKey(k), { message: 'Not a hub key' });
const note = z.string().trim().max(MAX_NOTE).optional();

export const notNowSchema = z
  .object({
    keys: z.array(key).min(1).max(MAX_KEYS),
    scope: z.enum(['item', 'new']).optional(),
    reasons: z.array(z.enum(['too_big', 'waiting_other', 'need_info', 'wrong_day', 'someone_else'])).max(5).optional(),
    note,
  })
  .strict();

export const wrongSchema = z
  .object({
    keys: z.array(key).min(1).max(MAX_KEYS),
    reason: z.enum(['already_done', 'duplicate', 'not_mine', 'out_of_date']),
    note,
  })
  .strict();

export const undoSchema = z.object({ event_ids: z.array(z.string().uuid()).min(1).max(MAX_KEYS) }).strict();

export const newItemSchema = z
  .object({
    kind: z.literal('report'),
    slug: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,200}$/),
    title: z.string().trim().min(1).max(300),
    url: z.string().trim().max(1000).refine((u) => u.startsWith(REPORT_URL_PREFIX), { message: `The url must start with ${REPORT_URL_PREFIX}` }),
    task_id: z.string().uuid().optional(),
    mike_task_ids: z.array(z.string().uuid()).max(50).optional(),
    question_ids: z.array(z.string().regex(/^[0-9a-f-]{36}:[0-9a-f-]{36}$/)).max(50).optional(),
    sent_at: z.string().datetime({ offset: true }),
  })
  .strict();

export const handoffQuerySchema = z.object({
  state: z.enum(['open', 'done', 'void']).optional(),
  project_id: z.string().uuid().optional(),
});

export const handoffPatchSchema = z
  .object({
    state: z.literal('done'),
    outcome: z.enum(['split', 'dropped', 'reassigned', 'closed', 'kept', 'rewritten']),
    outcome_note: z.string().trim().max(1000).optional(),
  })
  .strict();
