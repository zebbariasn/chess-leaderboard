-- Admin panel ("Admin" tab, admin/): manage games, online games and players, with an audit log.
-- See docs/admin.md. Rollback: supabase/rollback/admin_panel_down.sql
--
-- Security model:
--   * Every admin_* RPC checks the caller with _require_admin() (signed in + players.is_admin).
--   * Execute is revoked from public/anon on every function; internal helpers (_*) are also
--     revoked from authenticated. log_admin_action is for the admin-users Edge Function only
--     (service_role).
--   * admin_actions has RLS on and no policies, and no grants to anon/authenticated: it is read
--     only through admin_list_actions().
--   * players.email stays out of the client column grant; admins read it through
--     admin_list_players().
--   * No hard deletes: games are cancelled ('cancelled') and can be restored.

-- ───────────────────────────── Audit log ─────────────────────────────

create table public.admin_actions (
  id          bigint generated always as identity primary key,
  admin_id    uuid not null references public.players (id),
  action      text not null,
  target_type text not null check (target_type in ('match', 'online_game', 'player')),
  target_id   text not null,
  details     jsonb not null default '{}'::jsonb,  -- { before: {...}, after: {...} }; never secrets
  created_at  timestamptz not null default now()
);

create index admin_actions_created_at_idx on public.admin_actions (created_at desc);

alter table public.admin_actions enable row level security;
revoke all on public.admin_actions from public, anon, authenticated;

-- Online games ended by an admin: status 'aborted', termination 'admin', no result, no match.
alter table public.online_games drop constraint online_games_termination_check;
alter table public.online_games add constraint online_games_termination_check
  check (termination in ('checkmate', 'stalemate', 'insufficient_material', 'threefold_repetition',
                         'fifty_moves', 'resignation', 'agreement', 'timeout', 'admin'));

-- ───────────────────────────── Internal helpers ─────────────────────────────

-- The caller's player id if they are an admin; raises otherwise.
create function public._require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
begin
  if me is null then
    raise exception 'You must be signed in';
  end if;
  if not exists (select 1 from public.players where id = me and is_admin) then
    raise exception 'Only admins can do this';
  end if;
  return me;
end;
$$;

-- Appends one row to the audit log. Called by the admin RPCs (as the function owner) and by the
-- admin-users Edge Function (service_role), which passes the admin it verified from the JWT.
create function public.log_admin_action(
  p_admin_id    uuid,
  p_action      text,
  p_target_type text,
  p_target_id   text,
  p_details     jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.players where id = p_admin_id and is_admin) then
    raise exception 'Only admins can do this';
  end if;
  insert into public.admin_actions (admin_id, action, target_type, target_id, details)
  values (p_admin_id, p_action, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb));
end;
$$;

-- The fields of a match that the audit log keeps.
create function public._admin_match_json(m public.matches)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object('played_on', m.played_on, 'white_id', m.white_id, 'black_id', m.black_id,
                            'result', m.result, 'status', m.status);
$$;

-- ───────────────────────────── Games ─────────────────────────────
-- Listing uses the matches table directly (readable by everyone); only writes need RPCs.

-- Record a game between two players (unchanged behavior) and log it.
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
  m        public.matches;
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
  returning * into m;

  perform public.log_admin_action(me, 'record_match', 'match', m.id::text,
                                  jsonb_build_object('after', public._admin_match_json(m)));
  return m.id;
end;
$$;

-- Change a game's status:
--   'confirmed' from pending (confirm) or from cancelled / rejected (restore)
--   'rejected'  from pending (reject)
--   'cancelled' from pending, confirmed or rejected (cancel: soft delete, leaves the ranking)
create function public.admin_set_match_status(p_match_id bigint, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me     uuid := public._require_admin();
  m      public.matches;
  v_action text;
begin
  select * into m from public.matches where id = p_match_id for update;
  if m.id is null then
    raise exception 'Game not found';
  end if;

  v_action := case
    when p_status = 'confirmed' and m.status = 'pending' then 'confirm_match'
    when p_status = 'confirmed' and m.status in ('cancelled', 'rejected') then 'restore_match'
    when p_status = 'rejected' and m.status = 'pending' then 'reject_match'
    when p_status = 'cancelled' and m.status in ('pending', 'confirmed', 'rejected') then 'cancel_match'
  end;
  if v_action is null then
    raise exception 'This status change is not allowed';
  end if;

  update public.matches
     set status = p_status, resolved_at = now()
   where id = p_match_id;

  perform public.log_admin_action(me, v_action, 'match', p_match_id::text,
    jsonb_build_object('before', jsonb_build_object('status', m.status),
                       'after', jsonb_build_object('status', p_status)));
end;
$$;

-- Correct a game's players, result or date. The status doesn't change.
create function public.admin_update_match(
  p_match_id  bigint,
  p_white_id  uuid,
  p_black_id  uuid,
  p_result    text,
  p_played_on date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me     uuid := public._require_admin();
  old_m  public.matches;
  new_m  public.matches;
begin
  select * into old_m from public.matches where id = p_match_id for update;
  if old_m.id is null then
    raise exception 'Game not found';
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

  if (old_m.white_id, old_m.black_id, old_m.result, old_m.played_on)
     = (p_white_id, p_black_id, p_result, p_played_on) then
    return;  -- nothing changed: nothing to log
  end if;

  update public.matches
     set white_id = p_white_id, black_id = p_black_id, result = p_result, played_on = p_played_on
   where id = p_match_id
  returning * into new_m;

  perform public.log_admin_action(me, 'edit_match', 'match', p_match_id::text,
    jsonb_build_object('before', public._admin_match_json(old_m),
                       'after', public._admin_match_json(new_m)));
end;
$$;

-- End an invited or active online game: aborted, no result, no match for the ranking.
create function public.admin_abort_online_game(p_game_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public._require_admin();
  g  public.online_games;
begin
  select * into g from public.online_games where id = p_game_id for update;
  if g.id is null then
    raise exception 'Game not found';
  end if;
  if g.status not in ('invited', 'active') then
    raise exception 'This game is not in progress';
  end if;

  update public.online_games
     set status = 'aborted', result = null, termination = 'admin', draw_offer_by = null,
         ended_at = now(), version = version + 1
   where id = p_game_id;

  perform public.log_admin_action(me, 'abort_online_game', 'online_game', p_game_id::text,
    jsonb_build_object('before', jsonb_build_object('status', g.status, 'white_id', g.white_id,
                                                    'black_id', g.black_id, 'ranked', g.ranked,
                                                    'ply', cardinality(g.moves)),
                       'after', jsonb_build_object('status', 'aborted')));
end;
$$;

-- ───────────────────────────── Players ─────────────────────────────

-- Every player with their email (admins only) and how many games they have that count or may
-- count (pending + confirmed).
create function public.admin_list_players()
returns table (
  id           uuid,
  display_name text,
  email        text,
  has_account  boolean,
  is_admin     boolean,
  games_played integer,
  created_at   timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_admin();
  return query
  select p.id, p.display_name, p.email, p.user_id is not null, p.is_admin,
         (select count(*)::integer from public.matches m
           where p.id in (m.white_id, m.black_id) and m.status in ('pending', 'confirmed')),
         p.created_at
    from public.players p
   order by lower(p.display_name);
end;
$$;

create function public.admin_rename_player(p_player_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me       uuid := public._require_admin();
  new_name text := trim(p_name);
  old_name text;
begin
  select display_name into old_name from public.players where id = p_player_id for update;
  if old_name is null then
    raise exception 'Player not found';
  end if;
  if new_name is null or length(new_name) < 2 or length(new_name) > 30 then
    raise exception 'Name must be between 2 and 30 characters';
  end if;
  if exists (select 1 from public.players where lower(display_name) = lower(new_name) and id <> p_player_id) then
    raise exception 'That name is already taken';
  end if;
  if new_name = old_name then
    return;
  end if;

  update public.players set display_name = new_name where id = p_player_id;

  perform public.log_admin_action(me, 'rename_player', 'player', p_player_id::text,
    jsonb_build_object('before', jsonb_build_object('display_name', old_name),
                       'after', jsonb_build_object('display_name', new_name)));
end;
$$;

-- Grant or remove the admin role. You can't remove your own, and there is always at least one.
create function public.admin_set_admin(p_player_id uuid, p_is_admin boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me     uuid;
  target public.players;
begin
  -- Check first so non-admins can't take the locks, then serialize role changes
  -- (two admins removing each other at once can't leave zero admins) and re-check under the lock.
  perform public._require_admin();
  perform 1 from public.players where is_admin for update;
  me := public._require_admin();

  select * into target from public.players where id = p_player_id for update;
  if target.id is null then
    raise exception 'Player not found';
  end if;
  if p_is_admin is null then
    raise exception 'Choose whether the player is an admin';
  end if;
  if target.is_admin = p_is_admin then
    return;
  end if;
  if p_is_admin and target.user_id is null then
    raise exception 'This player has no account yet';
  end if;
  if not p_is_admin and target.id = me then
    raise exception 'You cannot remove your own admin role';
  end if;
  if not p_is_admin and (select count(*) from public.players where is_admin) <= 1 then
    raise exception 'There must be at least one admin';
  end if;

  update public.players set is_admin = p_is_admin where id = p_player_id;

  perform public.log_admin_action(me, case when p_is_admin then 'grant_admin' else 'revoke_admin' end,
    'player', p_player_id::text,
    jsonb_build_object('before', jsonb_build_object('is_admin', target.is_admin),
                       'after', jsonb_build_object('is_admin', p_is_admin)));
end;
$$;

-- Set (or clear, with null / '') the email a player without an account will be linked with when
-- they sign up (see handle_new_user). Must be a unique @ccs.cl address.
create function public.admin_set_player_email(p_player_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me        uuid := public._require_admin();
  target    public.players;
  new_email text := nullif(lower(trim(p_email)), '');
begin
  select * into target from public.players where id = p_player_id for update;
  if target.id is null then
    raise exception 'Player not found';
  end if;
  if target.user_id is not null then
    raise exception 'This player already has an account';
  end if;
  if new_email is not null and new_email !~ '^[a-z0-9._%+-]+@ccs\.cl$' then
    raise exception 'Email must be a @ccs.cl address';
  end if;
  if new_email is not null and (
       exists (select 1 from public.players where lower(email) = new_email and id <> p_player_id)
       or exists (select 1 from auth.users where lower(email) = new_email)) then
    raise exception 'That email is already in use';
  end if;
  if new_email is not distinct from target.email then
    return;
  end if;

  update public.players set email = new_email where id = p_player_id;

  perform public.log_admin_action(me, 'set_player_email', 'player', p_player_id::text,
    jsonb_build_object('before', jsonb_build_object('email', target.email),
                       'after', jsonb_build_object('email', new_email)));
end;
$$;

-- ───────────────────────────── Audit log (read) ─────────────────────────────

create function public.admin_list_actions(p_limit integer default 100)
returns table (
  id          bigint,
  admin_id    uuid,
  admin_name  text,
  action      text,
  target_type text,
  target_id   text,
  details     jsonb,
  created_at  timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_admin();
  return query
  select a.id, a.admin_id, p.display_name, a.action, a.target_type, a.target_id, a.details, a.created_at
    from public.admin_actions a
    join public.players p on p.id = a.admin_id
   order by a.created_at desc, a.id desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- ───────────────────────────── Grants ─────────────────────────────
-- Supabase grants execute on new functions to anon/authenticated by default: revoke explicitly.

revoke execute on function public._require_admin() from public, anon, authenticated;
revoke execute on function public._admin_match_json(public.matches) from public, anon, authenticated;
revoke execute on function public.log_admin_action(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.log_admin_action(uuid, text, text, text, jsonb) to service_role;

revoke execute on function public.admin_report_match(uuid, uuid, text, date) from public, anon;
revoke execute on function public.admin_set_match_status(bigint, text) from public, anon;
revoke execute on function public.admin_update_match(bigint, uuid, uuid, text, date) from public, anon;
revoke execute on function public.admin_abort_online_game(bigint) from public, anon;
revoke execute on function public.admin_list_players() from public, anon;
revoke execute on function public.admin_rename_player(uuid, text) from public, anon;
revoke execute on function public.admin_set_admin(uuid, boolean) from public, anon;
revoke execute on function public.admin_set_player_email(uuid, text) from public, anon;
revoke execute on function public.admin_list_actions(integer) from public, anon;
grant execute on function public.admin_report_match(uuid, uuid, text, date) to authenticated;
grant execute on function public.admin_set_match_status(bigint, text) to authenticated;
grant execute on function public.admin_update_match(bigint, uuid, uuid, text, date) to authenticated;
grant execute on function public.admin_abort_online_game(bigint) to authenticated;
grant execute on function public.admin_list_players() to authenticated;
grant execute on function public.admin_rename_player(uuid, text) to authenticated;
grant execute on function public.admin_set_admin(uuid, boolean) to authenticated;
grant execute on function public.admin_set_player_email(uuid, text) to authenticated;
grant execute on function public.admin_list_actions(integer) to authenticated;
