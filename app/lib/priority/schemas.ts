/**
 * Request shapes for the run routes (spec ~/Documents/projects/priority-rework/spec.md 9.2 to 9.4; task 6f6fe575).
 */
import { z } from 'zod';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const runBodySchema = z.object({
  kind: z.enum(['morning', 'preview']),
  force: z.boolean().optional(),
});

export const runsQuerySchema = z.object({
  from: z.string().regex(DATE_RE, 'YYYY-MM-DD').optional(),
  to: z.string().regex(DATE_RE, 'YYYY-MM-DD').optional(),
  kind: z.enum(['morning', 'preview']).optional(),
});

export const deliveryBodySchema = z.object({
  message_text: z.string().min(1).max(20000),
  delivered_at: z.string().datetime({ offset: true }),
  delivery: z.object({ path: z.enum(['tmux', 'fallback']), detail: z.string().max(2000) }),
});

export const rankQuerySchema = z.object({
  against_run: z.string().uuid().optional(),
});

export const runIdSchema = z.string().uuid();
