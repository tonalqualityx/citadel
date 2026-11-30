-- Quest Board home switch (task 5a0a0348; spec 2.6, ~/Documents/projects/quest-board/architecture.md).
-- Additive only: one new enum value. Every row keeps the value it has.
ALTER TYPE "HomeView" ADD VALUE IF NOT EXISTS 'quest';
