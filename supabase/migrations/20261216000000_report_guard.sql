-- Duplicate guard for report_match: the same reporter cannot file an identical
-- pending game (same opponent, colors, result and date) within 15 minutes.
-- Several real games per day between the same players remain allowed.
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
  my_white uuid;
  my_black uuid;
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

  my_white := case when p_my_color = 'white' then me else p_opponent_id end;
  my_black := case when p_my_color = 'white' then p_opponent_id else me end;

  if exists (
    select 1 from public.matches
     where reported_by = me
       and status = 'pending'
       and white_id = my_white
       and black_id = my_black
       and result = p_result
       and played_on = p_played_on
       and created_at > now() - interval '15 minutes'
  ) then
    raise exception 'You already reported this game';
  end if;

  insert into public.matches (played_on, white_id, black_id, result, reported_by)
  values (p_played_on, my_white, my_black, p_result, me)
  returning id into match_id;

  return match_id;
end;
$$;

revoke execute on function public.report_match(uuid, text, text, date) from public, anon;
grant execute on function public.report_match(uuid, text, text, date) to authenticated;
