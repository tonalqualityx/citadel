-- Content pipeline feed (task c68ba92d; spec implementation/plans/content-pipeline-screen.md, sections 3.1 and 5).
-- Additive only: two Troubador stage clocks (backfilled), and the store for pieces machine pipelines report.

-- Troubador stage clocks
ALTER TABLE "troubador_articles" ADD COLUMN "status_changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "troubador_runs" ADD COLUMN "stage_changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill: an article entered its status at the newest logged move into that status, else its last update.
UPDATE "troubador_articles" a
SET "status_changed_at" = COALESCE(
  (SELECT MAX(l."created_at") FROM "activity_logs" l
    WHERE l."entity_type" = 'article'
      AND l."action" = 'status_changed'
      AND l."entity_id" = a."id"
      AND l."changes"->'status'->>'to' = a."status"::text),
  a."updated_at");

UPDATE "troubador_runs" SET "stage_changed_at" = "updated_at";

-- CreateTable
CREATE TABLE "content_pieces" (
    "id" UUID NOT NULL,
    "pipeline" VARCHAR(40) NOT NULL,
    "piece_key" VARCHAR(200) NOT NULL,
    "run_key" VARCHAR(100),
    "title" VARCHAR(500) NOT NULL,
    "stage" VARCHAR(40) NOT NULL,
    "stage_started_at" TIMESTAMP(3) NOT NULL,
    "last_report_at" TIMESTAMP(3) NOT NULL,
    "fault_reason" TEXT,
    "fault_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "end_reason" VARCHAR(40),
    "published_url" VARCHAR(500),
    "published_at" TIMESTAMP(3),
    "detail" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "content_pieces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_piece_events" (
    "id" UUID NOT NULL,
    "piece_id" UUID NOT NULL,
    "stage" VARCHAR(40),
    "at" TIMESTAMP(3) NOT NULL,
    "fault_reason" TEXT,
    "end_reason" VARCHAR(40),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_piece_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "content_pieces_pipeline_piece_key_key" ON "content_pieces"("pipeline", "piece_key");

-- CreateIndex
CREATE INDEX "content_pieces_pipeline_ended_at_idx" ON "content_pieces"("pipeline", "ended_at");

-- CreateIndex
CREATE INDEX "content_pieces_stage_started_at_idx" ON "content_pieces"("stage_started_at");

-- CreateIndex
CREATE INDEX "content_piece_events_piece_id_at_idx" ON "content_piece_events"("piece_id", "at");

-- AddForeignKey
ALTER TABLE "content_piece_events" ADD CONSTRAINT "content_piece_events_piece_id_fkey" FOREIGN KEY ("piece_id") REFERENCES "content_pieces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
