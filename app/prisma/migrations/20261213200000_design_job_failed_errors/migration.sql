-- Designer Portal page builds loop while each attempt fixes something (task 15487c66; Verification item 3 in
-- ~/.claude/CLAUDE.md, Mike 2026-12-01). The job keeps every failure it reported so a build that repeats an earlier
-- failure is parked instead of looping. Additive only.
ALTER TABLE "design_jobs" ADD COLUMN "failed_errors" TEXT[] DEFAULT ARRAY[]::TEXT[];
