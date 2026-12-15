import { z } from 'zod';
import { ORDER_CHECK_CHANGES, ORDER_CHECK_STATES, REASON_MAX, REASON_MIN } from './rows';

/** The reason is shown on the card: the agent's own words, one or two plain sentences (spec 6.2 step 5). */
export const reasonSchema = z.string().trim().min(REASON_MIN).max(REASON_MAX);

const edgeSchema = z
  .object({
    blocker_id: z.string().uuid(),
    blocked_id: z.string().uuid(),
    why: z.string().trim().max(300).optional(),
  })
  .strict();

export const listQuerySchema = z.object({
  state: z.enum(ORDER_CHECK_STATES).optional(),
  project_id: z.string().uuid().optional(),
  task_id: z.string().uuid().optional(),
  owed_before: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const createSchema = z
  .object({
    task_id: z.string().uuid(),
    project_id: z.string().uuid(),
    change: z.enum(ORDER_CHECK_CHANGES),
    how: z.string().regex(/^[a-z_]{1,20}$/),
    reason: reasonSchema,
  })
  .strict();

export const resultSchema = z
  .object({
    check_ids: z.array(z.string().uuid()).min(1).max(200),
    edges_add: z.array(edgeSchema).max(200).default([]),
    edges_remove: z.array(edgeSchema).max(200).default([]),
    reason: reasonSchema,
  })
  .strict();

export const setupSchema = z.object({ reason: reasonSchema }).strict();
