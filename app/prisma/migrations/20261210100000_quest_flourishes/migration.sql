-- Quest Board finishers and celebrations pool (task 792d7a14; spec ~/Documents/projects/quest-board/architecture.md 2.4).
-- Additive only.
CREATE TABLE "quest_flourishes" (
    "id" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "scope" VARCHAR(16) NOT NULL,
    "text" VARCHAR(200) NOT NULL,
    "character" VARCHAR(80),
    "art" JSONB,
    "weight" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "source" VARCHAR(12) NOT NULL,
    "added_by_user_id" UUID,
    "added_by_lane" VARCHAR(40),
    "content_hash" VARCHAR(64) NOT NULL,
    "times_picked" INTEGER NOT NULL DEFAULT 0,
    "last_picked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quest_flourishes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "quest_flourishes_content_hash_key" ON "quest_flourishes"("content_hash");

CREATE INDEX "quest_flourishes_kind_scope_active_idx" ON "quest_flourishes"("kind", "scope", "active");
