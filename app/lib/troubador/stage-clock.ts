/**
 * Troubador stage clocks (content pipeline spec, section 3.1; task c68ba92d).
 *
 * The content pipeline board needs to know when an article entered its status and when a run entered its stage, so
 * it can mark a piece stalled. Every writer that sets `Article.status` or `TroubadorRun.stage` builds its data with
 * these helpers, which stamp the clock only when the value actually changes. The guard test
 * `__tests__/stage-clock-writers.test.ts` fails when a writer forgets.
 */

export function articleStatusData<S extends string>(
  from: string | null | undefined,
  to: S
): { status: S; status_changed_at?: Date } {
  return to !== from ? { status: to, status_changed_at: new Date() } : { status: to };
}

export function runStageData<S extends string>(
  from: string | null | undefined,
  to: S
): { stage: S; stage_changed_at?: Date } {
  return to !== from ? { stage: to, stage_changed_at: new Date() } : { stage: to };
}
