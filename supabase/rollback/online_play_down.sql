-- Undoes supabase/migrations/20261211000000_online_play.sql. Deletes every online game.
-- Ranked games already played stay in the ranking: they are normal confirmed rows in matches.
--
-- Run it in the Supabase SQL editor, or:  supabase db query --remote "$(cat supabase/rollback/online_play_down.sql)"
-- Then delete the Edge Function (supabase functions delete make-move) and mark the migration as reverted:
--   supabase migration repair --status reverted 20261211000000

alter publication supabase_realtime drop table public.online_games;

drop function if exists public.apply_online_move(bigint, uuid, integer, text, text, text, text);
drop function if exists public.claim_online_timeout(bigint);
drop function if exists public.respond_online_draw(bigint, boolean);
drop function if exists public.offer_online_draw(bigint);
drop function if exists public.resign_online_game(bigint);
drop function if exists public.cancel_online_game(bigint);
drop function if exists public.respond_online_game(bigint, boolean);
drop function if exists public.invite_online_game(uuid, text, integer, integer, boolean);
drop function if exists public.online_server_time();
drop function if exists public._online_game_for_player(bigint, uuid);
drop function if exists public._online_flag(public.online_games);
drop function if exists public._online_finish(bigint, text, text);
drop function if exists public._online_remaining_ms(public.online_games);
drop function if exists public._online_can_mate(text, text);
drop table if exists public.online_games;
