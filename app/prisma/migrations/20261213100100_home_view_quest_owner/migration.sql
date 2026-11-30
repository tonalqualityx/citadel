-- Quest Board home switch (task 5a0a0348; spec 2.6 and 6.7). Mike picked The Arcade on 2026-11-29 (task f5364d8b) as
-- his home screen: his /dashboard now opens the Quest Board. Only the owner's row changes; no other user's row is touched.
-- Reversible from Settings (First screen). Its own migration because Postgres cannot use a new enum value in the
-- transaction that added it.
UPDATE "user_preferences"
SET "home_view" = 'quest', "updated_at" = NOW()
WHERE "user_id" = '3ecfb7be-20bb-43cb-9b4d-31c44337dc81';
