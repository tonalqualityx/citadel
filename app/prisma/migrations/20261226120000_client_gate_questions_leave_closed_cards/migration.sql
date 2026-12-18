-- An open question to a client that still blocks live work is the gate holding that work until the client answers (handbook
-- section 10). Before task 2fa90cb1 such a question could sit on a card that was already done or dropped. Each one moves to the
-- oldest live card it blocks, where it keeps the gate; nothing is withdrawn and no card is released. Data only, run once; the
-- close path (lib/tasks/question-close.ts) does the same from now on. Rows it moved on 2026-12-18 (question -> from card):
-- 3a329ef5, 32e0d231, 405d3686, 164137da, f22870d9, 998c01ae -> d93d1f32; 1640c9c8, 9af6ce0a, ad018635 -> 885f305a.
UPDATE "task_questions" AS q
SET "task_id" = moved."to_card"
FROM (
  SELECT q2."id",
    (SELECT b."A" FROM "_QuestionBlocks" AS b JOIN "tasks" AS t2 ON t2."id" = b."A"
     WHERE b."B" = q2."id" AND t2."id" <> q2."task_id" AND t2."is_deleted" = false AND t2."status"::text NOT IN ('done', 'abandoned')
     ORDER BY t2."created_at", t2."id" LIMIT 1) AS "to_card"
  FROM "task_questions" AS q2
  JOIN "tasks" AS t ON t."id" = q2."task_id"
  WHERE q2."state" = 'open' AND q2."asked_of_contact_id" IS NOT NULL AND (t."status"::text IN ('done', 'abandoned') OR t."is_deleted" = true)
) AS moved
WHERE q."id" = moved."id" AND moved."to_card" IS NOT NULL;
