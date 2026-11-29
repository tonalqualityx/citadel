import { z } from 'zod';

/**
 * Quest Board finishers and celebrations: the pool format (task 792d7a14; spec 2.4 and 6.4,
 * ~/Documents/projects/quest-board/architecture.md). Shared by the screens, the add route and the
 * weekly finisher hunt, whose local check mirrors these lists. Browser safe: no node imports here.
 *
 * Finisher art is a closed set of mark keys drawn by our own SVG (components/domain/quest-board/
 * shared/marks.tsx) plus an optional stamp. The database never holds markup. A new mark shape is a
 * code change to MARK_KEYS and its SVG; every other new entry is a row added with no deploy.
 */

export const MARK_KEYS = ['x', 'claws', 'slash', 'cross_slash', 'burst', 'shuriken', 'sai_cross', 'boom', 'beam', 'fist'] as const;
export const COLOR_KEYS = ['red', 'gold', 'ink', 'blue', 'green', 'purple', 'orange'] as const;
export const FONT_KEYS = ['impact', 'comic', 'brush'] as const;
export const FLOURISH_KINDS = ['finisher', 'celebration'] as const;
export const FLOURISH_SCOPES = ['card', 'board_cleared'] as const;
export const FLOURISH_SOURCES = ['seed', 'weekly', 'bast', 'mike'] as const;

export type MarkKey = (typeof MARK_KEYS)[number];
export type ColorKey = (typeof COLOR_KEYS)[number];
export type FontKey = (typeof FONT_KEYS)[number];
export type FlourishKind = (typeof FLOURISH_KINDS)[number];
export type FlourishScope = (typeof FLOURISH_SCOPES)[number];
export type FlourishSource = (typeof FLOURISH_SOURCES)[number];

export const TEXT_MAX = 200;
export const CHARACTER_MAX = 80;
export const STAMP_MAX = 24;
export const ANGLE_LIMIT = 35;
export const WEIGHT_MIN = 1;
export const WEIGHT_MAX = 5;
export const ADD_MAX = 100;

export interface FinisherStamp {
  text: string;
  angle_deg: number;
  color: ColorKey;
  font: FontKey;
}

export interface FinisherArt {
  mark: MarkKey | null;
  stamp: FinisherStamp | null;
  mark_color?: ColorKey;
}

/** A pool row as the API returns it: the 2.4 row minus the pick counters. */
export interface QuestFlourishEntry {
  id: string;
  kind: FlourishKind;
  scope: FlourishScope;
  text: string;
  character: string | null;
  art: FinisherArt | null;
  weight: number;
  active: boolean;
  source: FlourishSource;
  added_by_user_id: string | null;
  added_by_lane: string | null;
  content_hash: string;
  created_at: string;
  updated_at: string;
}

/** Plain text only: no angle brackets, no web address, no control character. Pool text renders as React text, never markup. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const URL_LIKE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|ai|co|dev|app|ly|me)(\/|\b))/i;

export function plainTextProblem(value: string): string | null {
  if (/[<>]/.test(value)) return 'contains < or >';
  if (CONTROL.test(value)) return 'contains a control character';
  if (URL_LIKE.test(value)) return 'contains a web address';
  return null;
}

const plain = (max: number) =>
  z.string().max(max).superRefine((v, ctx) => {
    const problem = plainTextProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const finisherStampSchema = z.object({
  text: plain(STAMP_MAX).refine((v) => v.trim().length > 0, 'stamp text is empty'),
  angle_deg: z.number().finite().min(-ANGLE_LIMIT).max(ANGLE_LIMIT),
  color: z.enum(COLOR_KEYS),
  font: z.enum(FONT_KEYS),
}).strict();

export const finisherArtSchema = z.object({
  mark: z.enum(MARK_KEYS).nullable(),
  stamp: finisherStampSchema.nullable(),
  mark_color: z.enum(COLOR_KEYS).optional(),
}).strict().refine((a) => a.mark !== null || a.stamp !== null, 'art needs a mark or a stamp');

/** One entry the add route (3.13) takes. The weekly agent's local check mirrors this. */
export const newFlourishSchema = z.object({
  kind: z.enum(FLOURISH_KINDS),
  scope: z.enum(FLOURISH_SCOPES),
  text: plain(TEXT_MAX),
  character: plain(CHARACTER_MAX).nullable().optional(),
  art: finisherArtSchema.nullable().optional(),
  weight: z.number().int().min(WEIGHT_MIN).max(WEIGHT_MAX).optional(),
  source: z.enum(FLOURISH_SOURCES),
}).strict().superRefine((e, ctx) => {
  if (e.kind === 'finisher') {
    if (e.scope !== 'card') ctx.addIssue({ code: 'custom', path: ['scope'], message: 'a finisher is always scope card' });
    if (!e.art) ctx.addIssue({ code: 'custom', path: ['art'], message: 'a finisher needs art' });
  } else {
    if (e.art) ctx.addIssue({ code: 'custom', path: ['art'], message: 'a celebration has no art' });
    if (e.text.trim().length === 0) ctx.addIssue({ code: 'custom', path: ['text'], message: 'a celebration needs its line' });
  }
});

export type NewFlourish = z.infer<typeof newFlourishSchema>;

/** The normalized string content_hash is taken over (spec 6.5); the hash itself is server side (hash.ts). */
export function contentHashInput(e: { kind: string; scope: string; text: string; character?: string | null; art?: FinisherArt | null }): string {
  const text = e.text.replace(/\s+/g, ' ').trim().toLowerCase();
  const character = (e.character ?? '').trim().toLowerCase();
  const mark = e.art?.mark ?? '';
  return `${e.kind}|${e.scope}|${text}|${character}|${mark}`;
}
