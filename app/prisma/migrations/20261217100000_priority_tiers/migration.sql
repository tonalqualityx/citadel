-- Priority rework (project 76f2a754, spec 3.1): a tier (1 highest, 3 lowest) on every client and site, and an update
-- window on every site. Additive only. Every existing row gets tier 2, not yet reviewed, and off-hours only.
CREATE TYPE "SiteUpdateWindow" AS ENUM ('off_hours', 'any_time');

ALTER TABLE "clients"
  ADD COLUMN "tier" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "tier_reviewed_at" TIMESTAMP(3),
  ADD COLUMN "tier_reviewed_by_id" UUID;

ALTER TABLE "sites"
  ADD COLUMN "tier" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "tier_reviewed_at" TIMESTAMP(3),
  ADD COLUMN "tier_reviewed_by_id" UUID,
  ADD COLUMN "update_window" "SiteUpdateWindow" NOT NULL DEFAULT 'off_hours',
  ADD COLUMN "update_window_reviewed_at" TIMESTAMP(3);

-- Prisma does not manage CHECK constraints, so these cause no migrate drift.
ALTER TABLE "clients" ADD CONSTRAINT "clients_tier_chk" CHECK ("tier" BETWEEN 1 AND 3);
ALTER TABLE "sites" ADD CONSTRAINT "sites_tier_chk" CHECK ("tier" BETWEEN 1 AND 3);

ALTER TABLE "clients" ADD CONSTRAINT "clients_tier_reviewed_by_id_fkey" FOREIGN KEY ("tier_reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sites" ADD CONSTRAINT "sites_tier_reviewed_by_id_fkey" FOREIGN KEY ("tier_reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
