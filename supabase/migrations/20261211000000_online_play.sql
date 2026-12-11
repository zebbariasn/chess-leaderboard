-- Online play: real-time games between two signed-in players, "ranked" (counts for the
-- ranking) or "normal". See docs/online.md. Rollback: supabase/rollback/online_play_down.sql
--
-- Lifecycle of online_games.status:
--   invited  → the opponent accepts (active) or declines (declined); the inviter can cancel
--              (cancelled). Unanswered invitations expire after 10 minutes (expired, set lazily).
--   active   → moves go through the make-move Edge Function, which validates them with chess.js
--              and calls apply_online_move (service_role only). Resign, draw offers and timeout
--              claims are RPCs below.
--   finished → result + termination are set. Ranked games insert one confirmed row in matches.
--   aborted  → resigned / flagged / drawn by agreement before both players moved: no result.
--
-- Clocks: white_ms / black_ms hold each side's remaining time as of last_move_at (server time).
-- The side to move is losing (now() - last_move_at). Every check uses now() inside the database.

create table public.online_games (
  id             bigint generated always as identity primary key,
  white_id       uuid not null references public.players (id),
  black_id       uuid not null references public.players (id),
  inviter_id     uuid not null references public.players (id),
  ranked         boolean not null default false,
  base_ms        integer not null check (base_ms > 0),
  increment_ms   integer not null default 0 check (increment_ms >= 0),
  status         text not null default 'invited'
                 check (status in ('invited', 'active', 'finished', 'declined', 'cancelled', 'expired', 'aborted')),
  fen            text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  moves          text[] not null default '{}',  -- UCI, e.g. {e2e4,e7e5,g1f3}; ply = cardinality(moves)
  turn           text not null default 'w' check (turn in ('w', 'b')),
  white_ms       integer not null,
  black_ms       integer not null,
  last_move_at   timestamptz,                   -- when the side to move's clock started running
  draw_offer_by  uuid references public.players (id),
  result         text check (result in ('1-0', '0-1', '1/2-1/2')),
  termination    text check (termination in ('checkmate', 'stalemate', 'insufficient_material',
                   'threefold_repetition', 'fifty_moves', 'resignation', 'agreement', 'timeout')),
  match_id       bigint references public.matches (id),
  version        integer not null default 0,    -- bumped on every write; clients keep the newest row
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '10 minutes',
  started_at     timestamptz,
  ended_at       timestamptz,
  check (white_id <> black_id),
  check (inviter_id in (white_id, black_id))
);

create index online_games_white_id_idx on public.online_games (white_id);
create index online_games_black_id_idx on public.online_games (black_id);
create index online_games_status_idx on public.online_games (status);

alter table public.online_games enable row level security;

-- Any signed-in player may read (and spectate) games. Nobody writes directly.
create policy "online games are readable by signed-in players"
  on public.online_games for select to authenticated using (true);

revoke insert, update, delete, truncate on public.online_games from anon, authenticated;

-- Realtime: clients subscribe to postgres_changes filtered by id / white_id / black_id.
alter publication supabase_realtime add table public.online_games;

-- ───────────────────────────── Internal helpers ─────────────────────────────
-- Not callable by clients (execute revoked below).

-- Can this side still deliver mate with the material it has? Used for "timeout vs insufficient
-- material": if the player who did NOT flag has only a king, or king + one bishop/knight, it's a draw.
create function public._online_can_mate(p_fen text, p_color text)
returns boolean
language sql
immutable
set search_path = public
as $$
  with placement as (
    select regexp_replace(split_part(p_fen, ' ', 1), '[^A-Za-z]', '', 'g') as pieces
  ), mine as (
    select case when p_color = 'w'
                then regexp_replace(pieces, '[^PNBRQ]', '', 'g')
                else upper(regexp_replace(pieces, '[^pnbrq]', '', 'g')) end as p
    from placement
  )
  select not (length(p) = 0 or p in ('N', 'B')) from mine;
$$;

-- Remaining time (ms) of the side to move, by server time.
create function public._online_remaining_ms(g public.online_games)
returns integer
language sql
stable
set search_path = public
as $$
  select (case when g.turn = 'w' then g.white_ms else g.black_ms end)
         - floor(extract(epoch from (now() - g.last_move_at)) * 1000)::integer;
$$;

-- Ends a game. Endings that don't come from the board (resignation, timeout, agreement) before
-- both players have moved abort the game instead: no result, nothing for the ranking.
-- A finished ranked game inserts one confirmed match (played_on = today in Santiago).
create function public._online_finish(p_game_id bigint, p_result text, p_termination text)
returns public.online_games
language plpgsql
security definer
set search_path = public
as $$
declare
  g            public.online_games;
  new_match_id bigint;
begin
  select * into g from public.online_games where id = p_game_id for update;

  if p_termination in ('resignation', 'timeout', 'agreement') and cardinality(g.moves) < 2 then
    update public.online_games
       set status = 'aborted', result = null, termination = p_termination,
           draw_offer_by = null, ended_at = now(), version = version + 1
     where id = p_game_id
    returning * into g;
    return g;
  end if;

  if g.ranked then
    insert into public.matches (played_on, white_id, black_id, result, status, reported_by, resolved_at)
    values ((now() at time zone 'America/Santiago')::date, g.white_id, g.black_id, p_result,
            'confirmed', null, now())
    returning id into new_match_id;
  end if;

  update public.online_games
     set status = 'finished', result = p_result, termination = p_termination,
         draw_offer_by = null, match_id = new_match_id, ended_at = now(), version = version + 1
   where id = p_game_id
  returning * into g;
  return g;
end;
$$;

-- The side to move ran out of time: it loses, unless the opponent can't mate (then a draw).
create function public._online_flag(g public.online_games)
returns public.online_games
language plpgsql
security definer
set search_path = public
as $$
declare
  winner text := case when g.turn = 'w' then 'b' else 'w' end;
begin
  -- The flagged side's clock is frozen at zero.
  update public.online_games
     set white_ms = case when g.turn = 'w' then 0 else white_ms end,
         black_ms = case when g.turn = 'b' then 0 else black_ms end,
         last_move_at = now(),
         version = version + 1
   where id = g.id;

  return public._online_finish(
    g.id,
    case when not public._online_can_mate(g.fen, winner) then '1/2-1/2'
         when winner = 'w' then '1-0' else '0-1' end,
    'timeout'
  );
end;
$$;

-- ───────────────────────────── RPC functions (signed-in players) ─────────────────────────────

-- Server time, so clients can correct their clock display for local clock skew.
create function public.online_server_time()
returns timestamptz
language sql
stable
as $$
  select now();
$$;

-- Invite someone to an online game.
--   p_color:     'white', 'black' or 'random' (the inviter's color)
--   p_minutes / p_increment_seconds: one of 5+0, 10+0, 15+10
--   p_ranked:    true → the result counts for the ranking
create function public.invite_online_game(
  p_opponent_id       uuid,
  p_color             text,
  p_minutes           integer,
  p_increment_seconds integer,
  p_ranked            boolean
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  me       uuid := public.current_player_id();
  my_color text := p_color;
  base     integer;
  game_id  bigint;
begin
  if me is null then
    raise exception 'You must be signed in to play online';
  end if;
  if p_opponent_id is null or p_opponent_id = me then
    raise exception 'You cannot play against yourself';
  end if;
  if not exists (select 1 from public.players where id = p_opponent_id and user_id is not null) then
    raise exception 'Your opponent has not signed up yet';
  end if;
  if p_color is null or p_color not in ('white', 'black', 'random') then
    raise exception 'Color must be white, black or random';
  end if;
  if p_minutes is null or p_increment_seconds is null
     or (p_minutes, p_increment_seconds) not in ((5, 0), (10, 0), (15, 10)) then
    raise exception 'Time control must be 5+0, 10+0 or 15+10';
  end if;
  if p_ranked is null then
    raise exception 'Choose ranked or normal';
  end if;

  -- Close stale invitations (expiry is lazy: there is no scheduler).
  update public.online_games
     set status = 'expired', version = version + 1
   where status = 'invited' and expires_at <= now();

  if exists (select 1 from public.online_games
              where status = 'invited' and inviter_id = me
                and p_opponent_id in (white_id, black_id)) then
    raise exception 'You already invited this player';
  end if;

  if my_color = 'random' then
    my_color := case when random() < 0.5 then 'white' else 'black' end;
  end if;
  base := p_minutes * 60000;

  insert into public.online_games
    (white_id, black_id, inviter_id, ranked, base_ms, increment_ms, white_ms, black_ms)
  values (
    case when my_color = 'white' then me else p_opponent_id end,
    case when my_color = 'white' then p_opponent_id else me end,
    me, p_ranked, base, p_increment_seconds * 1000, base, base
  )
  returning id into game_id;

  return game_id;
end;
$$;

-- The invited player accepts (the game starts and white's clock runs) or declines.
create function public.respond_online_game(p_game_id bigint, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
  g  public.online_games;
begin
  select * into g from public.online_games where id = p_game_id for update;

  if g.id is null then
    raise exception 'Game not found';
  end if;
  if me is null or me not in (g.white_id, g.black_id) or me = g.inviter_id then
    raise exception 'Only the invited player can respond';
  end if;
  if g.status <> 'invited' or g.expires_at <= now() then
    raise exception 'This invitation is no longer open';
  end if;

  if p_accept then
    update public.online_games
       set status = 'active', started_at = now(), last_move_at = now(), version = version + 1
     where id = p_game_id;
  else
    update public.online_games
       set status = 'declined', ended_at = now(), version = version + 1
     where id = p_game_id;
  end if;
end;
$$;

-- The inviter withdraws an invitation that hasn't been answered.
create function public.cancel_online_game(p_game_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
begin
  update public.online_games
     set status = 'cancelled', ended_at = now(), version = version + 1
   where id = p_game_id
     and inviter_id = me
     and status = 'invited';

  if not found then
    raise exception 'This invitation cannot be cancelled';
  end if;
end;
$$;

-- Loads an active game for one of its players (locked), or raises.
create function public._online_game_for_player(p_game_id bigint, p_player_id uuid)
returns public.online_games
language plpgsql
security definer
set search_path = public
as $$
declare
  g public.online_games;
begin
  select * into g from public.online_games where id = p_game_id for update;

  if g.id is null then
    raise exception 'Game not found';
  end if;
  if p_player_id is null or p_player_id not in (g.white_id, g.black_id) then
    raise exception 'Only the players of this game can do that';
  end if;
  if g.status <> 'active' then
    raise exception 'This game is not in progress';
  end if;
  return g;
end;
$$;

-- Resign. Before both players have moved this aborts the game instead.
-- If the clock of the side to move already ran out, the timeout stands (it happened first).
create function public.resign_online_game(p_game_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
  g  public.online_games := public._online_game_for_player(p_game_id, me);
begin
  if public._online_remaining_ms(g) <= 0 then
    perform public._online_flag(g);
    return;
  end if;
  perform public._online_finish(p_game_id,
                                case when me = g.white_id then '0-1' else '1-0' end,
                                'resignation');
end;
$$;

-- Offer a draw. If the opponent already offered one, this accepts it.
create function public.offer_online_draw(p_game_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
  g  public.online_games := public._online_game_for_player(p_game_id, me);
begin
  if public._online_remaining_ms(g) <= 0 then
    perform public._online_flag(g);
    return;
  end if;
  if g.draw_offer_by is not null and g.draw_offer_by <> me then
    perform public._online_finish(p_game_id, '1/2-1/2', 'agreement');
    return;
  end if;
  if g.draw_offer_by = me then
    raise exception 'You already offered a draw';
  end if;

  update public.online_games
     set draw_offer_by = me, version = version + 1
   where id = p_game_id;
end;
$$;

-- Accept or decline the opponent's draw offer.
create function public.respond_online_draw(p_game_id bigint, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
  g  public.online_games := public._online_game_for_player(p_game_id, me);
begin
  if g.draw_offer_by is null or g.draw_offer_by = me then
    raise exception 'There is no draw offer to answer';
  end if;
  if public._online_remaining_ms(g) <= 0 then
    perform public._online_flag(g);
    return;
  end if;

  if p_accept then
    perform public._online_finish(p_game_id, '1/2-1/2', 'agreement');
  else
    update public.online_games
       set draw_offer_by = null, version = version + 1
     where id = p_game_id;
  end if;
end;
$$;

-- Either player claims that the side to move ran out of time. Checked against server time, so it
-- works even if the flagged player closed the tab.
create function public.claim_online_timeout(p_game_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
  g  public.online_games := public._online_game_for_player(p_game_id, me);
begin
  if public._online_remaining_ms(g) > 0 then
    raise exception 'The clock has not run out yet';
  end if;
  perform public._online_flag(g);
end;
$$;

-- ───────────────────────────── Moves (service_role only) ─────────────────────────────

-- Called by the make-move Edge Function after it validated the move with chess.js.
--   p_player_id:     the caller's player id (resolved from their JWT by the Edge Function)
--   p_expected_ply:  number of moves the caller saw; anything else means the game moved on
--   p_uci / p_fen:   the move and the position after it
--   p_result / p_termination: set when the move ends the game (checkmate, stalemate, draws)
-- Clocks are settled here with now(), under the row lock. If the mover's clock already ran out
-- the move is not played and the game ends on time (the returned row says so).
create function public.apply_online_move(
  p_game_id      bigint,
  p_player_id    uuid,
  p_expected_ply integer,
  p_uci          text,
  p_fen          text,
  p_result       text default null,
  p_termination  text default null
)
returns public.online_games
language plpgsql
security definer
set search_path = public
as $$
declare
  g         public.online_games := public._online_game_for_player(p_game_id, p_player_id);
  mover     text := case when p_player_id = g.white_id then 'w' else 'b' end;
  remaining integer;
begin
  if mover <> g.turn then
    raise exception 'It is not your turn';
  end if;
  if p_expected_ply is distinct from cardinality(g.moves) then
    raise exception 'The game has moved on, reload the position';
  end if;
  if p_uci is null or p_uci !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' or p_fen is null then
    raise exception 'Illegal move';
  end if;
  if (p_result is null) <> (p_termination is null)
     or p_termination not in ('checkmate', 'stalemate', 'insufficient_material',
                              'threefold_repetition', 'fifty_moves') then
    raise exception 'Invalid game ending';
  end if;

  remaining := public._online_remaining_ms(g);
  if remaining <= 0 then
    return public._online_flag(g);
  end if;

  update public.online_games
     set moves = moves || p_uci,
         fen = p_fen,
         turn = case when mover = 'w' then 'b' else 'w' end,
         white_ms = case when mover = 'w' then remaining + increment_ms else white_ms end,
         black_ms = case when mover = 'b' then remaining + increment_ms else black_ms end,
         last_move_at = now(),
         -- Moving declines the opponent's draw offer; your own offer stays open.
         draw_offer_by = case when draw_offer_by = p_player_id then draw_offer_by end,
         version = version + 1
   where id = p_game_id
  returning * into g;

  if p_termination is not null then
    g := public._online_finish(p_game_id, p_result, p_termination);
  end if;
  return g;
end;
$$;

-- ───────────────────────────── Grants ─────────────────────────────
-- Supabase grants execute on new functions to anon/authenticated by default: revoke explicitly.

revoke execute on function public._online_can_mate(text, text) from public, anon, authenticated;
revoke execute on function public._online_remaining_ms(public.online_games) from public, anon, authenticated;
revoke execute on function public._online_finish(bigint, text, text) from public, anon, authenticated;
revoke execute on function public._online_flag(public.online_games) from public, anon, authenticated;
revoke execute on function public._online_game_for_player(bigint, uuid) from public, anon, authenticated;

revoke execute on function public.online_server_time() from public, anon;
revoke execute on function public.invite_online_game(uuid, text, integer, integer, boolean) from public, anon;
revoke execute on function public.respond_online_game(bigint, boolean) from public, anon;
revoke execute on function public.cancel_online_game(bigint) from public, anon;
revoke execute on function public.resign_online_game(bigint) from public, anon;
revoke execute on function public.offer_online_draw(bigint) from public, anon;
revoke execute on function public.respond_online_draw(bigint, boolean) from public, anon;
revoke execute on function public.claim_online_timeout(bigint) from public, anon;
grant execute on function public.online_server_time() to authenticated;
grant execute on function public.invite_online_game(uuid, text, integer, integer, boolean) to authenticated;
grant execute on function public.respond_online_game(bigint, boolean) to authenticated;
grant execute on function public.cancel_online_game(bigint) to authenticated;
grant execute on function public.resign_online_game(bigint) to authenticated;
grant execute on function public.offer_online_draw(bigint) to authenticated;
grant execute on function public.respond_online_draw(bigint, boolean) to authenticated;
grant execute on function public.claim_online_timeout(bigint) to authenticated;

revoke execute on function public.apply_online_move(bigint, uuid, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.apply_online_move(bigint, uuid, integer, text, text, text, text) to service_role;
