-- Priority rework (project 76f2a754, spec 3.3; task 67eb8b4b): the Quest Board mirrors the morning run's groups. Additive only.
ALTER TABLE "quest_board_items" ADD COLUMN "group_key" VARCHAR(16);
ALTER TABLE "quest_board_items" ADD COLUMN "unit_key" VARCHAR(300);
ALTER TABLE "quest_board_items" ADD COLUMN "run_id" UUID;
ALTER TABLE "quest_board_items" ADD COLUMN "line" JSONB;
