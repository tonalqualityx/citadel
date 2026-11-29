-- Quest Board days, items and history (task 95cfe4ed; spec ~/Documents/projects/quest-board/architecture.md 2.1 to 2.3).
-- Additive only.
-- CreateTable
CREATE TABLE "quest_board_days" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "set_at" TIMESTAMP(3),
    "set_by" VARCHAR(20),
    "carried_from" DATE,
    "cleared_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quest_board_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quest_board_items" (
    "id" UUID NOT NULL,
    "day_id" UUID NOT NULL,
    "ref_key" VARCHAR(300) NOT NULL,
    "task_id" UUID,
    "question_id" UUID,
    "position" INTEGER NOT NULL,
    "label" VARCHAR(300),
    "reason" VARCHAR(300),
    "ask_kind" VARCHAR(12) NOT NULL DEFAULT 'do',
    "size_minutes" INTEGER,
    "client_id" UUID,
    "project_id" UUID,
    "site_id" UUID,
    "links" JSONB NOT NULL DEFAULT '[]',
    "review_of_task_id" UUID,
    "emergency_at" TIMESTAMP(3),
    "emergency_by" VARCHAR(12),
    "emergency_outcome" VARCHAR(16),
    "state" VARCHAR(12) NOT NULL DEFAULT 'open',
    "state_at" TIMESTAMP(3),
    "state_by" VARCHAR(12),
    "state_version" INTEGER NOT NULL DEFAULT 0,
    "outcome" VARCHAR(16),
    "not_today_count" INTEGER NOT NULL DEFAULT 0,
    "talk_at" TIMESTAMP(3),
    "finisher_id" UUID,
    "celebration_id" UUID,
    "added_by" VARCHAR(12) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quest_board_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quest_board_events" (
    "id" UUID NOT NULL,
    "day_id" UUID NOT NULL,
    "item_id" UUID,
    "ref_key" VARCHAR(300) NOT NULL,
    "action" VARCHAR(24) NOT NULL,
    "actor" VARCHAR(16) NOT NULL,
    "lane" VARCHAR(40),
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quest_board_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "quest_board_days_owner_user_id_date_key" ON "quest_board_days"("owner_user_id", "date");

-- CreateIndex
CREATE INDEX "quest_board_items_day_id_state_position_idx" ON "quest_board_items"("day_id", "state", "position");

-- CreateIndex
CREATE INDEX "quest_board_items_task_id_idx" ON "quest_board_items"("task_id");

-- CreateIndex
CREATE INDEX "quest_board_items_question_id_idx" ON "quest_board_items"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "quest_board_items_day_id_ref_key_key" ON "quest_board_items"("day_id", "ref_key");

-- CreateIndex
CREATE INDEX "quest_board_events_day_id_created_at_idx" ON "quest_board_events"("day_id", "created_at");

-- CreateIndex
CREATE INDEX "quest_board_events_ref_key_created_at_idx" ON "quest_board_events"("ref_key", "created_at");

-- AddForeignKey
ALTER TABLE "quest_board_days" ADD CONSTRAINT "quest_board_days_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quest_board_items" ADD CONSTRAINT "quest_board_items_day_id_fkey" FOREIGN KEY ("day_id") REFERENCES "quest_board_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quest_board_items" ADD CONSTRAINT "quest_board_items_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quest_board_items" ADD CONSTRAINT "quest_board_items_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "task_questions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quest_board_events" ADD CONSTRAINT "quest_board_events_day_id_fkey" FOREIGN KEY ("day_id") REFERENCES "quest_board_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

