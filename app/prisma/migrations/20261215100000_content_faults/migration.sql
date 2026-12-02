-- Content pipeline faults (task 536b99b3; spec implementation/plans/content-pipeline-screen.md, section 5.3).
-- Additive only: one row per system fault that stalls pieces, linking its fix card.

-- CreateTable
CREATE TABLE "content_faults" (
    "id" UUID NOT NULL,
    "fault_key" VARCHAR(200) NOT NULL,
    "open_key" VARCHAR(200),
    "pipeline" VARCHAR(40) NOT NULL,
    "stage" VARCHAR(40),
    "reason" TEXT NOT NULL,
    "piece_refs" TEXT[],
    "task_id" UUID,
    "task_linked" BOOLEAN NOT NULL DEFAULT false,
    "first_seen_at" TIMESTAMP(3) NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL,
    "cleared_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "content_faults_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "content_faults_open_key_key" ON "content_faults"("open_key");

-- CreateIndex
CREATE INDEX "content_faults_fault_key_idx" ON "content_faults"("fault_key");

-- CreateIndex
CREATE INDEX "content_faults_cleared_at_idx" ON "content_faults"("cleared_at");
