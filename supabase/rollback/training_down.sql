-- Undo the training migrations (20261207000000_training.sql and 20261207000001_training_seed.sql).
-- Deletes every puzzle and every training attempt. The leaderboard is not affected.
--
-- Run it in the Supabase SQL editor, or:  supabase db query --remote --yes "$(cat supabase/rollback/training_down.sql)"
-- Then remove the two migration files and mark them as reverted:
--   supabase migration repair --status reverted 20261207000000 20261207000001

drop function if exists public.training_catalog(text, text, text[], int, int, int, text);
drop function if exists public.training_filters(text);
drop function if exists public.training_categories();
drop function if exists public.training_standings();
drop function if exists public.submit_puzzle_attempt(text, boolean, int, boolean);
drop function if exists public.daily_puzzles(date);
drop function if exists public.training_today();
drop table if exists public.puzzle_attempts;
drop table if exists public.puzzles;
