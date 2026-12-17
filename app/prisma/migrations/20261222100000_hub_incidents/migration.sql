-- Dashboard version C, step 3 (project af34bcb1; task 8ba05a6f; spec ~/Documents/projects/dashboard-version-c/work/architecture.md 3.2).
-- Additive only: one incident per outage with its timeline, and a link to it from site down signals and tasks.

-- AlterTable
ALTER TABLE "home_site_incident" ADD COLUMN     "incident_id" UUID;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "incident_id" UUID;

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "client_id" UUID,
    "kind" VARCHAR(20) NOT NULL DEFAULT 'site_down',
    "title" VARCHAR(300) NOT NULL,
    "state" VARCHAR(10) NOT NULL DEFAULT 'open',
    "started_at" TIMESTAMP(3) NOT NULL,
    "last_checked_at" TIMESTAMP(3),
    "last_check_up" BOOLEAN,
    "summary" VARCHAR(500),
    "thread_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "closed_at" TIMESTAMP(3),
    "close_reason" VARCHAR(30),
    "created_by" VARCHAR(12) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_events" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "by" VARCHAR(40) NOT NULL,
    "ref" VARCHAR(300) NOT NULL,
    "thread_key" VARCHAR(300),
    "url" VARCHAR(1000),
    "task_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "incidents_site_id_state_idx" ON "incidents"("site_id", "state");

-- CreateIndex
CREATE INDEX "incident_events_incident_id_at_idx" ON "incident_events"("incident_id", "at");

-- CreateIndex
CREATE UNIQUE INDEX "incident_events_incident_id_kind_ref_key" ON "incident_events"("incident_id", "kind", "ref");

-- CreateIndex
CREATE INDEX "home_site_incident_incident_id_idx" ON "home_site_incident"("incident_id");

-- CreateIndex
CREATE INDEX "tasks_incident_id_idx" ON "tasks"("incident_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_events" ADD CONSTRAINT "incident_events_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

