-- Dashboard version C, step 1 (project af34bcb1; task 7dd16cd6; spec ~/Documents/projects/dashboard-version-c/work/architecture.md 3.1).
-- Additive only: five new tables for Mike's own state on the new dashboard.

-- CreateTable
CREATE TABLE "hub_settings" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "new_from" TIMESTAMP(3) NOT NULL,
    "home_switched_at" TIMESTAMP(3),
    "home_switched_source" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hub_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hub_item_state" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" VARCHAR(300) NOT NULL,
    "bumps" INTEGER NOT NULL DEFAULT 0,
    "not_now_at" TIMESTAMP(3),
    "return_at" TIMESTAMP(3),
    "not_now_reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "not_now_note" TEXT,
    "wrong_at" TIMESTAMP(3),
    "wrong_reason" VARCHAR(20),
    "wrong_note" TEXT,
    "new_cleared_at" TIMESTAMP(3),
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hub_item_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hub_events" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" VARCHAR(300) NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,
    "actor" VARCHAR(12) NOT NULL,
    "lane" VARCHAR(40),
    "undo_of" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hub_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hub_handoffs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" VARCHAR(300) NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "reason" VARCHAR(20),
    "reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,
    "task_id" UUID,
    "question_id" UUID,
    "project_id" UUID,
    "thread_key" VARCHAR(300),
    "comment_id" UUID,
    "state" VARCHAR(10) NOT NULL DEFAULT 'open',
    "outcome" VARCHAR(20),
    "outcome_note" TEXT,
    "handled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hub_handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hub_new_items" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "ref_key" VARCHAR(300) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "url" VARCHAR(1000) NOT NULL,
    "task_id" UUID,
    "mike_task_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "question_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sent_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hub_new_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hub_settings_user_id_key" ON "hub_settings"("user_id");

-- CreateIndex
CREATE INDEX "hub_item_state_user_id_return_at_idx" ON "hub_item_state"("user_id", "return_at");

-- CreateIndex
CREATE UNIQUE INDEX "hub_item_state_user_id_key_key" ON "hub_item_state"("user_id", "key");

-- CreateIndex
CREATE INDEX "hub_events_user_id_key_created_at_idx" ON "hub_events"("user_id", "key", "created_at");

-- CreateIndex
CREATE INDEX "hub_handoffs_state_created_at_idx" ON "hub_handoffs"("state", "created_at");

-- CreateIndex
CREATE INDEX "hub_handoffs_project_id_state_idx" ON "hub_handoffs"("project_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "hub_new_items_user_id_ref_key_key" ON "hub_new_items"("user_id", "ref_key");

-- AddForeignKey
ALTER TABLE "hub_settings" ADD CONSTRAINT "hub_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hub_item_state" ADD CONSTRAINT "hub_item_state_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

