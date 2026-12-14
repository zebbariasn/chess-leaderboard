-- Undoes supabase/migrations/20261214000000_admin_panel.sql. Deletes the audit log (admin_actions).
-- Changes made through the panel stay (renamed players, edited / cancelled games, admin roles...).
--
-- Run it in the Supabase SQL editor, or:  supabase db query --remote "$(cat supabase/rollback/admin_panel_down.sql)"
-- Then delete the Edge Function (supabase functions delete admin-users) and mark the migration as reverted:
--   supabase migration repair --status reverted 20261214000000
begin;

drop function if exists public.admin_list_actions(integer);
drop function if exists public.admin_set_player_email(uuid, text);
drop function if exists public.admin_set_admin(uuid, boolean);
drop function if exists public.admin_rename_player(uuid, text);
drop function if exists public.admin_list_players();
drop function if exists public.admin_abort_online_game(bigint);
drop function if exists public.admin_update_match(bigint, uuid, uuid, text, date);
drop function if exists public.admin_set_match_status(bigint, text);

-- admin_report_match as in 20261207000002_admin.sql (without audit logging).
create or replace function public.admin_report_match(
  p_white_id  uuid,
  p_black_id  uuid,
  p_result    text,
  p_played_on date default (now() at time zone 'America/Santiago')::date
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  me       uuid := public.current_player_id();
  match_id bigint;
begin
  if me is null then
    raise exception 'You must be signed in to record a game';
  end if;
  if not exists (select 1 from public.players where id = me and is_admin) then
    raise exception 'Only admins can record games for other players';
  end if;
  if p_white_id is null or p_black_id is null then
    raise exception 'Choose both players';
  end if;
  if p_white_id = p_black_id then
    raise exception 'White and black must be different players';
  end if;
  if (select count(*) from public.players where id in (p_white_id, p_black_id)) <> 2 then
    raise exception 'Player not found';
  end if;
  if p_result is null or p_result not in ('1-0', '0-1', '1/2-1/2') then
    raise exception 'Result must be 1-0, 0-1 or 1/2-1/2';
  end if;
  if p_played_on is null or p_played_on > (now() at time zone 'America/Santiago')::date then
    raise exception 'The game date cannot be in the future';
  end if;

  insert into public.matches (played_on, white_id, black_id, result, status, reported_by, resolved_at)
  values (p_played_on, p_white_id, p_black_id, p_result, 'confirmed', me, now())
  returning id into match_id;

  return match_id;
end;
$$;

revoke execute on function public.admin_report_match(uuid, uuid, text, date) from public, anon;
grant execute on function public.admin_report_match(uuid, uuid, text, date) to authenticated;

drop function if exists public._admin_match_json(public.matches);
drop function if exists public.log_admin_action(uuid, text, text, text, jsonb);
drop function if exists public._require_admin();
drop table if exists public.admin_actions;

-- Games aborted by an admin keep status 'aborted'; their termination goes back to null.
update public.online_games set termination = null where termination = 'admin';
alter table public.online_games drop constraint online_games_termination_check;
alter table public.online_games add constraint online_games_termination_check
  check (termination in ('checkmate', 'stalemate', 'insufficient_material', 'threefold_repetition',
                         'fifty_moves', 'resignation', 'agreement', 'timeout'));

commit;
