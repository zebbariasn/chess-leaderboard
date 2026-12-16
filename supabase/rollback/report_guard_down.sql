-- Undoes supabase/migrations/20261216000000_report_guard.sql: restores report_match without the duplicate guard.
-- Run in the Supabase SQL editor, then: supabase migration repair --status reverted 20261216000000
create or replace function public.report_match(
  p_opponent_id uuid,
  p_my_color    text,
  p_result      text,
  p_played_on   date default current_date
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
    raise exception 'You must be signed in to report a game';
  end if;
  if p_opponent_id = me then
    raise exception 'You cannot play against yourself';
  end if;
  -- The opponent must have an account, otherwise nobody could confirm the game.
  if not exists (select 1 from public.players where id = p_opponent_id and user_id is not null) then
    raise exception 'Your opponent has not signed up yet';
  end if;
  if p_my_color not in ('white', 'black') then
    raise exception 'Color must be white or black';
  end if;
  if p_played_on > current_date then
    raise exception 'The game date cannot be in the future';
  end if;

  insert into public.matches (played_on, white_id, black_id, result, reported_by)
  values (
    p_played_on,
    case when p_my_color = 'white' then me else p_opponent_id end,
    case when p_my_color = 'white' then p_opponent_id else me end,
    p_result,
    me
  )
  returning id into match_id;

  return match_id;
end;
$$;

revoke execute on function public.report_match(uuid, text, text, date) from public, anon;
grant execute on function public.report_match(uuid, text, text, date) to authenticated;
