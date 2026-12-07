-- Admins: players who can record games between any two players.
-- Nobody is an admin by default; see README ("Admins") to make someone one.
-- Rollback: supabase/rollback/admin_down.sql

alter table public.players add column is_admin boolean not null default false;

-- Clients read every column except email (now including is_admin). Writes still only go through RPCs:
-- anon/authenticated have no insert/update/delete grants on players and RLS has no write policies.
grant select (is_admin) on public.players to anon, authenticated;

-- Record a game between two players. It counts right away (no confirmation).
--   p_result: '1-0', '0-1' or '1/2-1/2' (white's point of view)
create function public.admin_report_match(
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
