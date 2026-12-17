-- Dashboard version C step 5 (task 2c5e8ea8; spec 3.4): drafted reminders for money owed. Additive.

-- CreateTable
CREATE TABLE "hub_money_drafts" (
    "id" UUID NOT NULL,
    "item_key" VARCHAR(120) NOT NULL,
    "client_id" UUID,
    "draft_id" VARCHAR(64) NOT NULL,
    "draft_url" VARCHAR(1000) NOT NULL,
    "drafted_at" TIMESTAMP(3) NOT NULL,
    "for_amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hub_money_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hub_money_drafts_item_key_key" ON "hub_money_drafts"("item_key");
