-- When a card was last put at its place on Today (task 181b9b49): a move wins a tie with an older pin at the same place, and a
-- Not now is compared to it. Additive.

-- AlterTable
ALTER TABLE "hub_pins" ADD COLUMN "placed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
