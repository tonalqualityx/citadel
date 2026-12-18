-- The hub changed from the front session chat (task 181b9b49): Mike's words on hub events, cards he put on Today, and groups
-- made by hand. Additive.

-- AlterTable
ALTER TABLE "hub_events" ADD COLUMN "words" TEXT;

-- CreateTable
CREATE TABLE "hub_pins" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "key" VARCHAR(300) NOT NULL,
    "place" INTEGER NOT NULL,
    "words" TEXT,
    "actor" VARCHAR(12) NOT NULL,
    "lane" VARCHAR(40),
    "removed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hub_pins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hub_groups" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "refs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "words" TEXT,
    "actor" VARCHAR(12) NOT NULL,
    "lane" VARCHAR(40),
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hub_groups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hub_pins_user_id_day_idx" ON "hub_pins"("user_id", "day");

-- CreateIndex
CREATE INDEX "hub_groups_user_id_closed_at_idx" ON "hub_groups"("user_id", "closed_at");
