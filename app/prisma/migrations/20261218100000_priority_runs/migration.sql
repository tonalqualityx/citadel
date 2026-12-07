-- Priority rework (project 76f2a754, spec 3.2; task 6f6fe575): one stored build of Mike's ranking per row. Additive only.
CREATE TABLE "priority_runs" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "ruleset" VARCHAR(20) NOT NULL,
    "built_at" TIMESTAMP(3) NOT NULL,
    "units" JSONB NOT NULL,
    "groups" JSONB NOT NULL,
    "day" JSONB NOT NULL,
    "counts" JSONB NOT NULL,
    "message_text" TEXT,
    "delivered_at" TIMESTAMP(3),
    "delivery" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "priority_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "priority_runs_owner_user_id_date_kind_idx" ON "priority_runs"("owner_user_id", "date", "kind");

ALTER TABLE "priority_runs" ADD CONSTRAINT "priority_runs_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
