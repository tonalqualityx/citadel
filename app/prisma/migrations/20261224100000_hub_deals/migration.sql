-- Dashboard version C, step 4 (project af34bcb1; task baedf855; spec ~/Documents/projects/dashboard-version-c/work/architecture.md 3.3).
-- Additive only: a deal's stage, words and price range on accords, and its three price options.

-- AlterTable
ALTER TABLE "accords" ADD COLUMN     "ask_summary" TEXT,
ADD COLUMN     "deal_step" SMALLINT,
ADD COLUMN     "deal_step_at" TIMESTAMP(3),
ADD COLUMN     "price_high" DECIMAL(10,2),
ADD COLUMN     "price_low" DECIMAL(10,2),
ADD COLUMN     "source_thread_key" VARCHAR(300),
ADD COLUMN     "source_unit_key" VARCHAR(300),
ADD COLUMN     "work_type" VARCHAR(80);

ALTER TABLE "accords" ADD CONSTRAINT "accords_deal_step_check" CHECK ("deal_step" IS NULL OR ("deal_step" >= 1 AND "deal_step" <= 8));

-- CreateTable
CREATE TABLE "deal_price_options" (
    "id" UUID NOT NULL,
    "accord_id" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "basis" TEXT NOT NULL,
    "written_by" VARCHAR(12) NOT NULL,
    "written_at" TIMESTAMP(3) NOT NULL,
    "picked_at" TIMESTAMP(3),
    "picked_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deal_price_options_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "accords_source_unit_key_idx" ON "accords"("source_unit_key");

-- CreateIndex
CREATE INDEX "accords_source_thread_key_idx" ON "accords"("source_thread_key");

-- CreateIndex
CREATE UNIQUE INDEX "deal_price_options_accord_id_kind_key" ON "deal_price_options"("accord_id", "kind");

-- AddForeignKey
ALTER TABLE "deal_price_options" ADD CONSTRAINT "deal_price_options_accord_id_fkey" FOREIGN KEY ("accord_id") REFERENCES "accords"("id") ON DELETE CASCADE ON UPDATE CASCADE;
