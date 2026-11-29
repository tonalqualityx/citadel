import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { handleApiError } from '@/lib/api/errors';

/** Every Quest Board answer is no-store (spec 3). */
export const QUEST_BOARD_NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * The Quest Board's error answer (spec 3): a validation failure or a body that is not JSON is 400 with code `invalid`; every other error goes through
 * handleApiError (404 not_found and the other ApiError codes keep their code). The answer is always no-store.
 */
export function questBoardError(error: unknown): NextResponse {
  const res = error instanceof ZodError
    ? NextResponse.json({ error: 'Validation failed', code: 'invalid', details: error.issues }, { status: 400 })
    : error instanceof SyntaxError
      ? NextResponse.json({ error: 'The body is not valid JSON', code: 'invalid' }, { status: 400 })
      : handleApiError(error);
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
