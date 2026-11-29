import { z } from 'zod';
import { Prisma, type QuestFlourish } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { ApiError } from '@/lib/api/errors';
import type { AuthPayload } from '@/lib/auth/middleware';
import type { QuestBoardCaller } from '../owner';
import { questBoardActor } from '../owner';
import {
  ADD_MAX,
  FLOURISH_KINDS,
  FLOURISH_SCOPES,
  WEIGHT_MAX,
  WEIGHT_MIN,
  newFlourishSchema,
  type FinisherArt,
  type QuestFlourishEntry,
} from './format';
import { contentHash } from './hash';
import { pickFlourishes, type PickEvent, type RandomSource } from './pick';

/**
 * The Quest Board pool's server side (task 792d7a14; spec 3.11 to 3.14). Routes stay thin and call these.
 */

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Shapes

export function toEntry(row: QuestFlourish): QuestFlourishEntry {
  return {
    id: row.id,
    kind: row.kind as QuestFlourishEntry['kind'],
    scope: row.scope as QuestFlourishEntry['scope'],
    text: row.text,
    character: row.character,
    art: (row.art ?? null) as FinisherArt | null,
    weight: row.weight,
    active: row.active,
    source: row.source as QuestFlourishEntry['source'],
    added_by_user_id: row.added_by_user_id,
    added_by_lane: row.added_by_lane,
    content_hash: row.content_hash,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.11 GET /api/quest-board/pool

const boolParam = z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' || v === '' ? false : v), z.boolean());

export const poolQuerySchema = z.object({
  kind: z.enum(FLOURISH_KINDS).optional(),
  scope: z.enum(FLOURISH_SCOPES).optional(),
  include_inactive: boolParam.optional(),
});

export type PoolQuery = z.infer<typeof poolQuerySchema>;

export async function listPool(query: PoolQuery): Promise<{ entries: QuestFlourishEntry[] }> {
  const rows = await prisma.questFlourish.findMany({
    where: {
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.scope ? { scope: query.scope } : {}),
      ...(query.include_inactive ? {} : { active: true }),
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });
  return { entries: rows.map(toEntry) };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.12 POST /api/quest-board/pool/pick

export const pickBodySchema = z.object({
  event: z.enum(['finish', 'board_cleared']),
  item_id: z.string().min(1).max(300).optional(),
});

export async function pickForEvent(event: PickEvent, random: RandomSource = Math.random): Promise<{ finisher: QuestFlourishEntry | null; celebration: QuestFlourishEntry | null }> {
  const rows = await prisma.questFlourish.findMany({
    where: event === 'finish'
      ? { active: true, OR: [{ kind: 'finisher', scope: 'card' }, { kind: 'celebration', scope: 'card' }] }
      : { active: true, kind: 'celebration', scope: 'board_cleared' },
    orderBy: { id: 'asc' },
  });
  const picked = pickFlourishes(event, {
    finishers: rows.filter((r) => r.kind === 'finisher'),
    cardCelebrations: rows.filter((r) => r.kind === 'celebration' && r.scope === 'card'),
    clearedCelebrations: rows.filter((r) => r.kind === 'celebration' && r.scope === 'board_cleared'),
  }, random);
  const ids = [picked.finisher?.id, picked.celebration?.id].filter((id): id is string => !!id);
  if (ids.length > 0) {
    await prisma.questFlourish.updateMany({
      where: { id: { in: ids } },
      data: { times_picked: { increment: 1 }, last_picked_at: new Date() },
    });
  }
  return {
    finisher: picked.finisher ? toEntry(picked.finisher) : null,
    celebration: picked.celebration ? toEntry(picked.celebration) : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.13 POST /api/quest-board/pool

export const addBodySchema = z.object({
  entries: z.array(z.unknown()).min(1).max(ADD_MAX),
});

export interface AddSkip {
  text: string;
  reason: 'repeat' | 'invalid';
  detail?: string;
}

function skipText(raw: unknown): string {
  const t = raw && typeof raw === 'object' && 'text' in raw ? (raw as { text?: unknown }).text : undefined;
  return typeof t === 'string' ? t.slice(0, 200) : '';
}

function issueDetail(error: z.ZodError): string {
  return error.issues.slice(0, 3).map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ').slice(0, 300);
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Adds what is valid and new; skips the rest with a reason. A repeat (same content_hash, already in the pool or earlier in
 * this batch) is skipped, not an error. Only the owner's session may write source mike.
 */
export async function addEntries(
  auth: Pick<AuthPayload, 'userId' | 'lane'>,
  caller: QuestBoardCaller,
  rawEntries: unknown[],
): Promise<{ added: QuestFlourishEntry[]; skipped: AddSkip[] }> {
  const { lane } = questBoardActor(caller, auth);
  const skipped: AddSkip[] = [];
  const valid: { data: ReturnType<typeof newFlourishSchema.parse>; hash: string }[] = [];
  const seen = new Set<string>();

  for (const raw of rawEntries) {
    const parsed = newFlourishSchema.safeParse(raw);
    if (!parsed.success) {
      skipped.push({ text: skipText(raw), reason: 'invalid', detail: issueDetail(parsed.error) });
      continue;
    }
    if (parsed.data.source === 'mike' && caller !== 'owner') {
      skipped.push({ text: parsed.data.text, reason: 'invalid', detail: 'source mike is only for Mike\'s own session' });
      continue;
    }
    const hash = contentHash(parsed.data);
    if (seen.has(hash)) {
      skipped.push({ text: parsed.data.text, reason: 'repeat' });
      continue;
    }
    seen.add(hash);
    valid.push({ data: parsed.data, hash });
  }

  const existing = valid.length
    ? new Set((await prisma.questFlourish.findMany({ where: { content_hash: { in: valid.map((v) => v.hash) } }, select: { content_hash: true } })).map((r) => r.content_hash))
    : new Set<string>();

  const added: QuestFlourishEntry[] = [];
  for (const { data, hash } of valid) {
    if (existing.has(hash)) {
      skipped.push({ text: data.text, reason: 'repeat' });
      continue;
    }
    try {
      const row = await prisma.questFlourish.create({
        data: {
          kind: data.kind,
          scope: data.scope,
          text: data.text,
          character: data.character?.trim() ? data.character.trim() : null,
          art: data.kind === 'finisher' && data.art ? (data.art as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          weight: data.weight ?? 1,
          source: data.source,
          added_by_user_id: auth.userId,
          added_by_lane: lane,
          content_hash: hash,
        },
      });
      added.push(toEntry(row));
    } catch (error) {
      if (isUniqueViolation(error)) {
        skipped.push({ text: data.text, reason: 'repeat' });
        continue;
      }
      throw error;
    }
  }
  return { added, skipped };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3.14 PATCH /api/quest-board/pool/:id

export const patchBodySchema = z.object({
  active: z.boolean().optional(),
  weight: z.number().int().min(WEIGHT_MIN).max(WEIGHT_MAX).optional(),
}).strict().refine((b) => b.active !== undefined || b.weight !== undefined, 'send active or weight');

export const poolIdSchema = z.string().uuid();

export async function patchEntry(id: string, body: z.infer<typeof patchBodySchema>): Promise<{ entry: QuestFlourishEntry }> {
  const found = await prisma.questFlourish.findUnique({ where: { id } });
  if (!found) throw new ApiError('Not found', 404, 'not_found');
  const row = await prisma.questFlourish.update({
    where: { id },
    data: {
      ...(body.active !== undefined ? { active: body.active } : {}),
      ...(body.weight !== undefined ? { weight: body.weight } : {}),
    },
  });
  return { entry: toEntry(row) };
}
