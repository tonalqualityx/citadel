-- Client and site images (project 976f672f, task aacf1257; spec ~/Documents/projects/citadel-client-logos/architecture.md).
-- Additive only. image_fetch_requested_at is added with no default first, so existing rows stay null (the backfill task
-- handles them), and the default is set afterwards so only new rows are stamped.

-- CreateEnum
CREATE TYPE "ImageSource" AS ENUM ('agent', 'person');

-- CreateEnum
CREATE TYPE "ImageFetchStatus" AS ENUM ('ok', 'no_url', 'unreachable', 'no_logo', 'failed');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "icon" VARCHAR(40),
ADD COLUMN     "icon_source" "ImageSource",
ADD COLUMN     "image_fetch_note" VARCHAR(500),
ADD COLUMN     "image_fetch_requested_at" TIMESTAMP(3),
ADD COLUMN     "image_fetch_status" "ImageFetchStatus",
ADD COLUMN     "image_fetched_at" TIMESTAMP(3),
ADD COLUMN     "logo_dark_url" VARCHAR(1000),
ADD COLUMN     "logo_source" "ImageSource",
ADD COLUMN     "logo_source_url" VARCHAR(1000),
ADD COLUMN     "logo_url" VARCHAR(1000);
ALTER TABLE "clients" ALTER COLUMN "image_fetch_requested_at" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "image_fetch_note" VARCHAR(500),
ADD COLUMN     "image_fetch_requested_at" TIMESTAMP(3),
ADD COLUMN     "image_fetch_status" "ImageFetchStatus",
ADD COLUMN     "image_fetched_at" TIMESTAMP(3),
ADD COLUMN     "logo_dark_url" VARCHAR(1000),
ADD COLUMN     "logo_source" "ImageSource",
ADD COLUMN     "logo_source_url" VARCHAR(1000),
ADD COLUMN     "logo_url" VARCHAR(1000),
ADD COLUMN     "thumbnail_taken_at" TIMESTAMP(3),
ADD COLUMN     "thumbnail_url" VARCHAR(1000);
ALTER TABLE "sites" ALTER COLUMN "image_fetch_requested_at" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "icon" VARCHAR(40),
ADD COLUMN     "icon_source" "ImageSource";
