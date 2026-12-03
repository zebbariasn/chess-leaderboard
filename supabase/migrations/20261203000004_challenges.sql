-- Challenges: schedule a game with someone before playing it.
--
-- Lifecycle:
--   pending   → the challenged player accepts or declines. Expires (lazily) 24 hours
--               after creation or once the scheduled time has passed.
--   accepted  → either player reports the result up to 48 hours after the scheduled
--               time. The result becomes a pending match that the opponent confirms,
--               exactly like a game reported without a challenge.
--   completed → the result was reported (match_id points to the match).
--   declined / cancelled → closed.

create table public.challenges (
  id            bigint generated always as identity primary key,
  challenger_id uuid not null references public.players (id),
  challenged_id uuid not null references public.players (id),
  white_id      uuid not null references public.players (id),
  black_id      uuid not null references public.players (id),
  scheduled_at  timestamptz not null,
  status        text not null default 'pending'
                check (status in ('pending', 'accepted', 'declined', 'cancelled', 'completed')),
  match_id      bigint references public.matches (id),
  created_at    timestamptz not null default now(),
  responded_at  timestamptz,
  check (challenger_id <> challenged_id),
  check (white_id <> black_id)
);

create index challenges_challenger_id_idx on public.challenges (challenger_id);
create index challenges_challenged_id_idx on public.challenges (challenged_id);

alter table public.challenges enable row level security;

create policy "challenges are readable by everyone"
  on public.challenges for select using (true);

-- ───────────────────────────── RPC functions ─────────────────────────────

-- Challenge someone to a game at a given time.
--   p_color: 'white', 'black' or 'random' (the challenger's color)
create function public.create_challenge(
  p_opponent_id  uuid,
  p_color        text,
  p_scheduled_at timestamptz
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  me           uuid := public.current_player_id();
  my_color     text := p_color;
  challenge_id bigint;
begin
  if me is null then
    raise exception 'You must be signed in to challenge someone';
  end if;
  if p_opponent_id = me then
    raise exception 'You cannot challenge yourself';
  end if;
  if not exists (select 1 from public.players where id = p_opponent_id and user_id is not null) then
    raise exception 'Your opponent has not signed up yet';
  end if;
  if p_color not in ('white', 'black', 'random') then
    raise exception 'Color must be white, black or random';
  end if;
  if p_scheduled_at is null or p_scheduled_at <= now() then
    raise exception 'The game time must be in the future';
  end if;

  if my_color = 'random' then
    my_color := case when random() < 0.5 then 'white' else 'black' end;
  end if;

  insert into public.challenges (challenger_id, challenged_id, white_id, black_id, scheduled_at)
  values (
    me,
    p_opponent_id,
    case when my_color = 'white' then me else p_opponent_id end,
    case when my_color = 'white' then p_opponent_id else me end,
    p_scheduled_at
  )
  returning id into challenge_id;

  return challenge_id;
end;
$$;

-- The challenged player accepts or declines while the challenge is still open.
create function public.respond_challenge(p_challenge_id bigint, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
  c  public.challenges;
begin
  select * into c from public.challenges where id = p_challenge_id for update;

  if c.id is null then
    raise exception 'Challenge not found';
  end if;
  if me is null or me <> c.challenged_id then
    raise exception 'Only the challenged player can respond';
  end if;
  if c.status <> 'pending'
     or c.created_at < now() - interval '24 hours'
     or c.scheduled_at < now() then
    raise exception 'This challenge is no longer open';
  end if;

  update public.challenges
     set status = case when p_accept then 'accepted' else 'declined' end,
         responded_at = now()
   where id = p_challenge_id;
end;
$$;

-- The challenger withdraws a pending challenge, or either player calls off an accepted one.
create function public.cancel_challenge(p_challenge_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_player_id();
begin
  update public.challenges
     set status = 'cancelled', responded_at = coalesce(responded_at, now())
   where id = p_challenge_id
     and (
       (status = 'pending' and challenger_id = me)
       or (status = 'accepted' and me in (challenger_id, challenged_id))
     );

  if not found then
    raise exception 'This challenge cannot be cancelled';
  end if;
end;
$$;

-- Either player reports the result of an accepted challenge.
-- Creates a pending match that the opponent confirms like any other reported game.
--   p_result: '1-0', '0-1' or '1/2-1/2' (always from white's point of view)
create function public.report_challenge_result(p_challenge_id bigint, p_result text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  me       uuid := public.current_player_id();
  c        public.challenges;
  new_match_id bigint;
begin
  select * into c from public.challenges where id = p_challenge_id for update;

  if c.id is null then
    raise exception 'Challenge not found';
  end if;
  if me is null or me not in (c.challenger_id, c.challenged_id) then
    raise exception 'Only the players of this challenge can report its result';
  end if;
  if c.status <> 'accepted' or c.scheduled_at < now() - interval '48 hours' then
    raise exception 'This challenge can no longer be reported';
  end if;

  insert into public.matches (played_on, white_id, black_id, result, reported_by)
  values (
    (c.scheduled_at at time zone 'America/Santiago')::date,
    c.white_id,
    c.black_id,
    p_result,
    me
  )
  returning id into new_match_id;

  update public.challenges
     set status = 'completed', match_id = new_match_id
   where id = p_challenge_id;

  return new_match_id;
end;
$$;

revoke execute on function public.create_challenge(uuid, text, timestamptz) from public, anon;
revoke execute on function public.respond_challenge(bigint, boolean) from public, anon;
revoke execute on function public.cancel_challenge(bigint) from public, anon;
revoke execute on function public.report_challenge_result(bigint, text) from public, anon;
grant execute on function public.create_challenge(uuid, text, timestamptz) to authenticated;
grant execute on function public.respond_challenge(bigint, boolean) to authenticated;
grant execute on function public.cancel_challenge(bigint) to authenticated;
grant execute on function public.report_challenge_result(bigint, text) to authenticated;
