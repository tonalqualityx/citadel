import { z } from 'zod';
import { ACT_ACTIONS, ASK_KINDS, FINISH_OUTCOMES, MAX_LINKS } from './types';
import { BOARD_REF_MAX_LENGTH } from './ref';

/**
 * Request bodies and queries for the Quest Board routes (task 95cfe4ed; spec 3.1 to 3.8). zod checks every body; a failure is
 * 400 `invalid`. The ref grammar, the item cap (422 too_many) and the card-restating rule (422 restates_card) are checked by the
 * service, where the card's own names are known.
 */

/** An https:// address or an in-app path starting with a single "/" (spec 4.7): no javascript: or any other scheme. */
export function isSafeHref(href: string): boolean {
  if (/[\s\u0000-\u001f\u007f]/.test(href)) return false;
  if (href.startsWith('/')) return !href.startsWith('//') && !href.startsWith('/\\');
  return /^https:\/\/[^/\s]+/i.test(href);
}

export const linkSchema = z.object({
  label: z.string().trim().min(1).max(100),
  href: z.string().max(1000).refine(isSafeHref, 'href must be https:// or an in-app path starting with /'),
});

const uuid = z.string().uuid().transform((s) => s.toLowerCase());

const itemFields = {
  label: z.string().trim().min(1).max(300).optional(),
  reason: z.string().trim().min(1).max(300).optional(),
  ask_kind: z.enum(ASK_KINDS).optional(),
  size_minutes: z.number().int().min(1).max(480).optional(),
  client_id: uuid.optional(),
  project_id: uuid.optional(),
  site_id: uuid.optional(),
  links: z.array(linkSchema).max(MAX_LINKS).optional(),
  review_of_task_id: uuid.optional(),
};

export const setItemSchema = z.object({
  ref: z.string().min(1).max(BOARD_REF_MAX_LENGTH),
  emergency: z.boolean().optional(),
  ...itemFields,
}).strict();
export type QuestSetItem = z.infer<typeof setItemSchema>;

/** PUT /api/quest-board/today. The 60 item cap is checked by the service so it answers 422 too_many, not 400. */
export const setBodySchema = z.object({
  based_on_version: z.number().int().min(0).optional(),
  items: z.array(setItemSchema),
}).strict().superRefine((b, ctx) => {
  const seen = new Set<string>();
  b.items.forEach((it, i) => {
    if (seen.has(it.ref)) ctx.addIssue({ code: 'custom', path: ['items', i, 'ref'], message: 'The same ref is listed twice' });
    seen.add(it.ref);
  });
});
export type QuestSetBody = z.infer<typeof setBodySchema>;

/**
 * POST /api/quest-board/items: one item plus where it goes among the open cards (default the end). The at-once watcher marks
 * its additions with `group_key` `new` and the run unit they stand for (spec priority-rework 3.3, 10.3).
 */
export const addBodySchema = setItemSchema.extend({
  position: z.number().int().min(0).optional(),
  group_key: z.literal('new').optional(),
  unit_key: z.string().trim().min(1).max(BOARD_REF_MAX_LENGTH).optional(),
}).strict();
export type QuestAddBody = z.infer<typeof addBodySchema>;

/** POST /api/quest-board/reorder: the open cards in their new order, by board item id or by ref. */
export const reorderBodySchema = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).strict(),
  z.object({ refs: z.array(z.string().min(1).max(BOARD_REF_MAX_LENGTH)).min(1).max(200) }).strict(),
]);
export type QuestReorderBody = z.infer<typeof reorderBodySchema>;

/** PATCH /api/quest-board/items/:id: edit what the writer said about the card. Null clears an optional field. */
export const editBodySchema = z.object({
  label: z.string().trim().min(1).max(300).nullable().optional(),
  reason: z.string().trim().min(1).max(300).nullable().optional(),
  ask_kind: z.enum(ASK_KINDS).optional(),
  size_minutes: z.number().int().min(1).max(480).nullable().optional(),
  client_id: uuid.nullable().optional(),
  project_id: uuid.nullable().optional(),
  site_id: uuid.nullable().optional(),
  links: z.array(linkSchema).max(MAX_LINKS).optional(),
  review_of_task_id: uuid.nullable().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'Send at least one field');
export type QuestEditBody = z.infer<typeof editBodySchema>;

/** POST /api/quest-board/items/:id/act */
export const actBodySchema = z.object({
  action: z.enum(ACT_ACTIONS),
  outcome: z.enum(FINISH_OUTCOMES).optional(),
  finisher_id: z.string().uuid().optional(),
  celebration_id: z.string().uuid().optional(),
}).strict();
export type QuestActBody = z.infer<typeof actBodySchema>;

export const itemIdSchema = z.string().uuid();

/** GET /api/quest-board?since_version=&since_date= */
export const boardQuerySchema = z.object({
  since_version: z.coerce.number().int().min(0).optional(),
  since_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** GET /api/quest-board/skips?days= */
export const skipsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(14).optional(),
});
