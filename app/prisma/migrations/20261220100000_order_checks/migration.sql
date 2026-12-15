-- Project order check (project 66a6b50b; spec ~/Documents/projects/project-order-check/work/spec.md, section 4; task 52884972).
-- Additive only: three enums, the order_checks table, and the trigger on tasks that notices every join and leave of a project.

-- CreateEnum
CREATE TYPE "OrderCheckChange" AS ENUM ('joined', 'left');

-- CreateEnum
CREATE TYPE "OrderCheckState" AS ENUM ('owed', 'checked', 'void');

-- CreateEnum
CREATE TYPE "OrderCheckOutcome" AS ENUM ('changed', 'no_change', 'setup');

-- CreateTable
CREATE TABLE "order_checks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "task_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "change" "OrderCheckChange" NOT NULL,
    "how" VARCHAR(20) NOT NULL,
    "state" "OrderCheckState" NOT NULL DEFAULT 'owed',
    "owed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dependents" UUID[] DEFAULT ARRAY[]::UUID[],
    "blockers" UUID[] DEFAULT ARRAY[]::UUID[],
    "outcome" "OrderCheckOutcome",
    "reason" TEXT,
    "edges_added" JSONB NOT NULL DEFAULT '[]',
    "edges_removed" JSONB NOT NULL DEFAULT '[]',
    "after" JSONB,
    "batch_id" UUID,
    "checked_at" TIMESTAMP(3),
    "checked_by_id" UUID,
    "checked_lane" VARCHAR(40),

    CONSTRAINT "order_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_checks_project_id_state_idx" ON "order_checks"("project_id", "state");

-- CreateIndex
CREATE INDEX "order_checks_task_id_idx" ON "order_checks"("task_id");

-- CreateIndex
CREATE INDEX "order_checks_state_owed_at_idx" ON "order_checks"("state", "owed_at");


-- Whether a task satisfies the cards that wait on it: isBlockerSatisfied (lib/services/dependencies.ts) written in SQL. A test pins the two to
-- the same answers (lib/order-checks/__tests__/trigger.integration.test.ts).
CREATE OR REPLACE FUNCTION order_check_satisfied(t_status TEXT, t_needs_review BOOLEAN, t_approved BOOLEAN, t_project UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT t_status = 'done' AND (
    COALESCE((SELECT p.dependencies_ordering_only FROM projects p WHERE p.id = t_project), false)
    OR NOT COALESCE(t_needs_review, false)
    OR COALESCE(t_approved, false)
  )
$$;

-- A project owes order checks while it is live or waiting (Dox's sweepable statuses) and not deleted (spec section 3).
CREATE OR REPLACE FUNCTION order_check_checkable(p UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM projects WHERE id = p AND NOT is_deleted
      AND status::text IN ('ready', 'in_progress', 'review', 'quote', 'queue', 'suspended')
  )
$$;

-- What a card that leaves still held (spec 4.3). "_TaskDependencies": "A" is the task that waits, "B" its blocker (Prisma's implicit
-- relation TaskDependencies; pinned by the real-database test). `held` is false when the card was done and satisfied as it left: then it held
-- no task and dependents is empty. blockers: the card's own blockers, not deleted, not abandoned and not satisfied.
CREATE OR REPLACE FUNCTION order_check_holds(card UUID, held BOOLEAN, OUT dependents UUID[], OUT blockers UUID[])
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF held THEN
    SELECT COALESCE(array_agg(d.id ORDER BY d.id), ARRAY[]::UUID[]) INTO dependents
      FROM "_TaskDependencies" e JOIN tasks d ON d.id = e."A"
     WHERE e."B" = card AND NOT d.is_deleted
       AND d.status::text IN ('not_started', 'in_progress', 'review', 'blocked');
  ELSE
    dependents := ARRAY[]::UUID[];
  END IF;
  SELECT COALESCE(array_agg(b.id ORDER BY b.id), ARRAY[]::UUID[]) INTO blockers
    FROM "_TaskDependencies" e JOIN tasks b ON b.id = e."B"
   WHERE e."A" = card AND NOT b.is_deleted AND b.status::text <> 'abandoned'
     AND NOT order_check_satisfied(b.status::text, b.needs_review, b.approved, b.project_id);
END
$$;

-- Notices every join and leave of a project by any writer and writes an order_checks row (spec 4.3), settling on the spot the
-- changes that are facts (spec 4.4). It never blocks the write that fired it: an error is a warning and the gap check finds the gap.
CREATE OR REPLACE FUNCTION order_check_membership()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  old_in BOOLEAN := false;
  new_in BOOLEAN;
  moved BOOLEAN := true;
  v_how TEXT;
  v_dep UUID[];
  v_blk UUID[];
  v_now TIMESTAMP(3) := (now() AT TIME ZONE 'UTC');
BEGIN
  BEGIN
    new_in := NEW.project_id IS NOT NULL AND NOT NEW.is_deleted AND NEW.status::text NOT IN ('triage', 'abandoned');
    IF TG_OP = 'UPDATE' THEN
      old_in := OLD.project_id IS NOT NULL AND NOT OLD.is_deleted AND OLD.status::text NOT IN ('triage', 'abandoned');
      moved := NEW.project_id IS DISTINCT FROM OLD.project_id;
    END IF;

    -- Left: the card was in the old project and is not in it now.
    IF old_in AND (NOT new_in OR moved) THEN
      -- (d) its own joined row for that project, still owed, is void.
      UPDATE order_checks
         SET state = 'void', reason = 'Left the project before its order was checked.', checked_at = v_now, checked_lane = 'citadel'
       WHERE task_id = NEW.id AND project_id = OLD.project_id AND change = 'joined' AND state = 'owed';
      IF order_check_checkable(OLD.project_id) THEN
        v_how := CASE
          WHEN NEW.is_deleted AND NOT OLD.is_deleted THEN 'deleted'
          WHEN NEW.status::text = 'abandoned' THEN 'abandoned'
          WHEN moved THEN 'moved_off'
          ELSE 'triaged'
        END;
        SELECT h.dependents, h.blockers INTO v_dep, v_blk
          FROM order_check_holds(NEW.id, NOT order_check_satisfied(OLD.status::text, OLD.needs_review, OLD.approved, OLD.project_id)) h;
        IF cardinality(v_dep) = 0 THEN
          -- (a) nothing open was still waiting on it.
          INSERT INTO order_checks (task_id, project_id, change, how, state, owed_at, dependents, blockers, outcome, reason, checked_at, checked_lane)
          VALUES (NEW.id, OLD.project_id, 'left', v_how, 'checked', v_now, v_dep, v_blk, 'no_change',
                  'Nothing open was still waiting on it, so no other task''s order changes.', v_now, 'citadel');
        ELSE
          INSERT INTO order_checks (task_id, project_id, change, how, owed_at, dependents, blockers)
          VALUES (NEW.id, OLD.project_id, 'left', v_how, v_now, v_dep, v_blk);
        END IF;
      END IF;
    END IF;

    -- Joined: the card is in the new project and was not in it before. A card that joins already done owes nothing.
    IF new_in AND (NOT old_in OR moved) AND NEW.status::text <> 'done' AND order_check_checkable(NEW.project_id) THEN
      v_how := CASE
        WHEN TG_OP = 'INSERT' THEN 'created'
        WHEN moved THEN 'moved_on'
        WHEN OLD.is_deleted AND NOT NEW.is_deleted THEN 'undeleted'
        WHEN OLD.status::text = 'triage' THEN 'released'
        WHEN OLD.status::text = 'abandoned' THEN 'reopened'
        ELSE 'moved_on'
      END;
      IF EXISTS (
        SELECT 1 FROM tasks o
         WHERE o.project_id = NEW.project_id AND o.id <> NEW.id AND NOT o.is_deleted
           AND o.status::text IN ('not_started', 'in_progress', 'review', 'blocked')
      ) THEN
        INSERT INTO order_checks (task_id, project_id, change, how, owed_at)
        VALUES (NEW.id, NEW.project_id, 'joined', v_how, v_now);
      ELSE
        -- (b) nothing else on the project is open.
        INSERT INTO order_checks (task_id, project_id, change, how, state, owed_at, outcome, reason, checked_at, checked_lane)
        VALUES (NEW.id, NEW.project_id, 'joined', v_how, 'checked', v_now, 'no_change',
                'No other open task on the project, so there is nothing to order it against.', v_now, 'citadel');
      END IF;
    END IF;

    -- (c) a card with an owed joined row is finished (and satisfies what waits on it) before its order was checked.
    IF TG_OP = 'UPDATE' AND NEW.status::text = 'done' AND OLD.status::text <> 'done'
       AND order_check_satisfied(NEW.status::text, NEW.needs_review, NEW.approved, NEW.project_id) THEN
      UPDATE order_checks
         SET state = 'checked', outcome = 'no_change', checked_at = v_now, checked_lane = 'citadel',
             reason = 'Finished before its order was checked; anything still open already comes after it.'
       WHERE task_id = NEW.id AND change = 'joined' AND state = 'owed';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'order_check_membership skipped task %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END
$$;

CREATE TRIGGER order_check_membership
AFTER INSERT OR UPDATE OF project_id, status, is_deleted ON tasks
FOR EACH ROW EXECUTE FUNCTION order_check_membership();
