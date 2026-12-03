-- Office Chess Leaderboard — Supabase schema
-- Run once in the Supabase SQL editor (Dashboard → SQL Editor → New query).
--
-- Model:
--   players  one row per person. Linked to an auth user once they sign up.
--   matches  reported by one player, confirmed or rejected by the opponent.
--            Pending matches auto-confirm after 48 hours.
-- All writes go through the RPC functions below; tables are read-only to clients.

-- ───────────────────────────── Tables ─────────────────────────────

create table public.players (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid unique references auth.users (id) on delete set null,
  email        text unique,
  display_name text not null,
  created_at   timestamptz not null default now()
);

create unique index players_display_name_key on public.players (lower(display_name));

create table public.matches (
  id          bigint generated always as identity primary key,
  played_on   date not null default current_date,
  white_id    uuid not null references public.players (id),
  black_id    uuid not null references public.players (id),
  result      text not null check (result in ('1-0', '0-1', '1/2-1/2')),
  status      text not null default 'pending'
              check (status in ('pending', 'confirmed', 'rejected', 'cancelled')),
  reported_by uuid references public.players (id),  -- null for imported games
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  check (white_id <> black_id)
);

create index matches_white_id_idx on public.matches (white_id);
create index matches_black_id_idx on public.matches (black_id);

-- Games that count for the ranking: confirmed, or pending for more than 48 hours.
create view public.ranked_matches
with (security_invoker = true) as
select m.id, m.played_on, m.created_at, m.result,
       w.display_name as white, b.display_name as black
from public.matches m
join public.players w on w.id = m.white_id
join public.players b on b.id = m.black_id
where m.status = 'confirmed'
   or (m.status = 'pending' and m.created_at < now() - interval '48 hours');

-- ───────────────────────────── Row Level Security ─────────────────────────────
-- Everyone (even logged out) can read. Nobody can write directly.

alter table public.players enable row level security;
alter table public.matches enable row level security;

create policy "players are readable by everyone"
  on public.players for select using (true);

create policy "matches are readable by everyone"
  on public.matches for select using (true);

-- Emails stay private: clients can read every column except email.
revoke select on public.players from anon, authenticated;
grant select (id, user_id, display_name, created_at) on public.players to anon, authenticated;

-- ───────────────────────────── Sign-up rules ─────────────────────────────

-- Only @ccs.cl addresses may create an account (enforced in the database,
-- so it can't be bypassed from the browser).
create function public.enforce_email_domain()
returns trigger
language plpgsql
as $$
begin
  if new.email is null or lower(new.email) not like '%@ccs.cl' then
    raise exception 'Only @ccs.cl email addresses can sign up';
  end if;
  return new;
end;
$$;

create trigger enforce_email_domain
  before insert on auth.users
  for each row execute function public.enforce_email_domain();

-- On sign-up, link to an existing player with the same email (imported players),
-- otherwise create a new player from the display name sent at sign-up.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  wanted_name text;
begin
  update public.players
     set user_id = new.id
   where lower(email) = lower(new.email) and user_id is null;

  if found then
    return new;
  end if;

  wanted_name := coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
                          split_part(new.email, '@', 1));

  -- Avoid clashing with an existing name: "Cris" becomes "Cris (a1b2)".
  if exists (select 1 from public.players where lower(display_name) = lower(wanted_name)) then
    wanted_name := wanted_name || ' (' || left(new.id::text, 4) || ')';
  end if;

  insert into public.players (user_id, email, display_name)
  values (new.id, lower(new.email), wanted_name);

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────────────────────── RPC functions ─────────────────────────────

-- The player row of whoever is calling.
create function public.current_player_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.players where user_id = auth.uid();
$$;

-- Report a game you played. It stays pending until your opponent responds.
--   p_my_color: 'white' or 'black'
--   p_result:   '1-0', '0-1' or '1/2-1/2' (always from white's point of view)
create function public.report_match(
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

-- The opponent accepts or rejects a pending game within 48 hours.
create function public.respond_match(p_match_id bigint, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
  m  public.matches;
begin
  select * into m from public.matches where id = p_match_id for update;

  if m.id is null then
    raise exception 'Game not found';
  end if;
  if me is null or me not in (m.white_id, m.black_id) or me = m.reported_by then
    raise exception 'Only the opponent can confirm or reject this game';
  end if;
  if m.status <> 'pending' or m.created_at < now() - interval '48 hours' then
    raise exception 'This game is no longer pending';
  end if;

  update public.matches
     set status = case when p_accept then 'confirmed' else 'rejected' end,
         resolved_at = now()
   where id = p_match_id;
end;
$$;

-- The reporter withdraws a pending game (e.g. picked the wrong opponent).
create function public.cancel_match(p_match_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
begin
  update public.matches
     set status = 'cancelled', resolved_at = now()
   where id = p_match_id
     and reported_by = me
     and status = 'pending'
     and created_at >= now() - interval '48 hours';

  if not found then
    raise exception 'Only the reporter can cancel a pending game';
  end if;
end;
$$;

-- Functions are callable only by signed-in users (current_player_id also by anon: returns null).
revoke execute on function public.report_match(uuid, text, text, date) from public, anon;
revoke execute on function public.respond_match(bigint, boolean) from public, anon;
revoke execute on function public.cancel_match(bigint) from public, anon;
grant execute on function public.report_match(uuid, text, text, date) to authenticated;
grant execute on function public.respond_match(bigint, boolean) to authenticated;
grant execute on function public.cancel_match(bigint) to authenticated;
