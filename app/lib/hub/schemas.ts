/** The hub's request bodies (spec 5.4 to 5.6), validated with zod; a key outside the grammar is 400. */
import { z } from 'zod';
import { isHubKey } from './keys';
import { MAX_KEYS, MAX_NOTE, MAX_PLACE, MAX_WORDS, REPORT_URL_PREFIX } from './rules';

const key = z.string().refine((k) => isHubKey(k), { message: 'Not a hub key' });
const note = z.string().trim().max(MAX_NOTE).optional();
/** Mike's exact words, sent by the front session with every change it makes on his word (task 181b9b49). */
const words = z.string().trim().min(1).max(MAX_WORDS).optional();

export const notNowSchema = z
  .object({
    keys: z.array(key).min(1).max(MAX_KEYS),
    scope: z.enum(['item', 'new']).optional(),
    reasons: z.array(z.enum(['too_big', 'waiting_other', 'need_info', 'wrong_day', 'someone_else'])).max(5).optional(),
    note,
    words,
  })
  .strict();

export const wrongSchema = z
  .object({
    keys: z.array(key).min(1).max(MAX_KEYS),
    reason: z.enum(['already_done', 'duplicate', 'not_mine', 'out_of_date']),
    note,
    words,
  })
  .strict();

export const undoSchema = z.object({ event_ids: z.array(z.string().uuid()).min(1).max(MAX_KEYS), words }).strict();

// ------------------------------------------------------------------------------------------------ chat changes (task 181b9b49)

const itemRef = z.string().refine((k) => isHubKey(k) && !k.startsWith('c:'), { message: 'Not an item ref' });

/** Put a card on Today: an item ref or a card key, at place 1 (the top) and down; no place is the end. */
export const pinSchema = z.object({ key, place: z.number().int().min(1).max(MAX_PLACE).optional(), words }).strict();

/** Take a card Mike put on Today off it: the key he pinned, or the card it shows as. */
export const unpinSchema = z.object({ key, words }).strict();

export const groupCreateSchema = z
  .object({ title: z.string().trim().min(1).max(200), refs: z.array(itemRef).min(1).max(MAX_KEYS), words })
  .strict();

export const groupPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    add: z.array(itemRef).max(MAX_KEYS).optional(),
    remove: z.array(itemRef).max(MAX_KEYS).optional(),
    close: z.literal(true).optional(),
    words,
  })
  .strict()
  .refine((b) => b.title !== undefined || (b.add?.length ?? 0) > 0 || (b.remove?.length ?? 0) > 0 || b.close, { message: 'Nothing to change' });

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

// ------------------------------------------------------------------------------------------------ incidents (step 3, 9.1.2)

/** No address anywhere in a line that reaches the timeline (spec 10, Security). */
const NO_ADDRESS_RE = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i;
const line = (max: number) => z.string().trim().min(1).max(max).refine((v) => !NO_ADDRESS_RE.test(v), { message: 'No email address in a timeline line' });
const isoDate = z.string().datetime({ offset: true });

export const incidentEventsSchema = z
  .object({
    events: z
      .array(
        z
          .object({
            kind: z.enum(['check', 'tried', 'result', 'note', 'email_in', 'email_out', 'draft_note']),
            at: isoDate,
            text: line(500),
            by: line(40),
            ref: z.string().trim().min(1).max(300),
            thread_key: z.string().max(300).optional(),
            url: z.string().trim().max(1000).refine((u) => u.startsWith('https://') || u.startsWith('/'), { message: 'A link starts with https:// or /' }).optional(),
            task_id: z.string().uuid().optional(),
          })
          .strict(),
      )
      .max(100)
      .default([]),
    summary: line(500).optional(),
    checked_at: isoDate.optional(),
    up: z.boolean().optional(),
  })
  .strict();

export const incidentThreadSchema = z.object({ thread_key: z.string().min(1).max(300) }).strict();

export const incidentPatchSchema = z
  .object({
    state: z.literal('closed'),
    close_reason: z.enum(['fixed', 'false_alarm', 'mike', 'watchdog_closed']),
    note: line(500).optional(),
  })
  .strict();

export const incidentListSchema = z.object({ scope: z.literal('feed') });

/** PUT /api/hub/home (spec 8.3): on puts the hub on Mike's first screen, off puts the Quest Board back. `source` is his words. */
export const hubHomeSchema = z
  .object({
    on: z.boolean(),
    source: z.string().trim().min(1).max(300),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ step 4, deals (9.2)

const UUID = z.string().uuid();
const amount = z.number().finite().positive().max(99_999_999);
const plain = (max: number) => z.string().trim().min(1).max(max);
/** The hub's deal fields on `PATCH /api/accords/:id` (9.2.1). Owner and bast only. */
export const DEAL_FIELD_KEYS = ['deal_step', 'work_type', 'ask_summary', 'price_low', 'price_high'] as const;
export const dealFieldsSchema = z.object({
  deal_step: z.number().int().min(1).max(8).nullable().optional(),
  work_type: z.string().trim().max(80).nullable().optional(),
  ask_summary: z.string().trim().max(4000).nullable().optional(),
  price_low: amount.nullable().optional(),
  price_high: amount.nullable().optional(),
});

export const priceOptionsSchema = z
  .object({
    options: z
      .array(z.object({ kind: z.enum(['lean', 'recommended', 'full']), amount, reason: plain(2000), basis: plain(2000) }).strict())
      .length(3),
  })
  .strict();

export const pickSchema = z.object({ unpick: z.boolean().optional() }).strict();

const threadKey = z.string().max(300).regex(/^thread:[^\s:]+@[^\s:]+:[^\s:]+$/, 'thread_key must be thread:<account>:<thread id>');
export const followupSchema = z
  .object({
    thread_key: threadKey,
    last_message_at: z.string().datetime({ offset: true }),
    last_message_ref: plain(500),
    last_from: z.enum(['us', 'them']),
  })
  .strict();

export const followupDraftSchema = z
  .object({
    draft_id: plain(64),
    draft_url: z.string().url().max(1000).refine((u) => u.startsWith('https://mail.google.com/'), { message: 'draft_url must be a Gmail link' }),
  })
  .strict();

export const dealIdSchema = UUID;

/** Step 5 (9.3.2): a money item key, `qbo:<invoice id>`, `stripe:<kind>:<id>` or `stop:<task id>`. */
export const moneyItemKeySchema = z.string().max(120).regex(/^(?:qbo:[A-Za-z0-9._-]{1,64}|stripe:(?:failed|overdue|canceled):[A-Za-z0-9_]{1,100}|stop:[0-9a-f-]{36})$/);

/** PUT /api/hub/money/drafts/:item_key: the reminder drafted in Mike's inbox for the item's current amount. */
export const moneyDraftSchema = z
  .object({
    client_id: UUID.nullable().optional(),
    draft_id: plain(64),
    draft_url: z.string().url().max(1000).refine((u) => u.startsWith('https://mail.google.com/'), { message: 'draft_url must be a Gmail link' }),
    for_amount: z.number().positive().max(10_000_000),
  })
  .strict();
