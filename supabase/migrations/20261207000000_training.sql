-- Training: a small set of puzzles per day (the same for everyone) plus the full catalog
-- for practice, by category.
--
-- Additive only: nothing here touches the leaderboard tables. To undo it, run
-- supabase/rollback/training_down.sql (see docs/training.md).
--
-- Puzzles come from the Lichess puzzle database (CC0); the seed lives in the next migration.
-- Lichess format: `fen` is the position BEFORE the opponent's move; `moves` (UCI, space
-- separated) starts with that opponent move, then alternates player / opponent.

create table public.puzzles (
  id           text primary key,          -- Lichess PuzzleId
  fen          text not null,
  moves        text not null,
  rating       int  not null,
  themes       text[] not null default '{}',
  opening_tags text[] not null default '{}',
  category     text not null check (category in ('tactic', 'opening', 'endgame'))
);

-- The catalog lists a category sorted by rating.
create index puzzles_category_rating_idx on public.puzzles (category, rating, id);

create table public.puzzle_attempts (
  player_id     uuid not null references public.players (id) on delete cascade,
  puzzle_id     text not null references public.puzzles (id),
  day           date not null,
  solved        boolean not null,         -- found without "Show solution"
  mistakes      int not null default 0,   -- wrong moves + hints
  used_solution boolean not null default false,
  created_at    timestamptz not null default now(),
  primary key (player_id, puzzle_id)
);

create index puzzle_attempts_day_idx on public.puzzle_attempts (day);

alter table public.puzzles enable row level security;
alter table public.puzzle_attempts enable row level security;

create policy "puzzles are readable by everyone"
  on public.puzzles for select using (true);

create policy "puzzle attempts are readable by everyone"
  on public.puzzle_attempts for select using (true);

-- Today in the office's time zone.
create function public.training_today()
returns date
language sql
stable
as $$
  select (now() at time zone 'America/Santiago')::date;
$$;

-- The day's set: 3 tactics, 2 openings, 2 endgames. Deterministic per day, so everyone
-- gets the same puzzles. Ordered tactic → opening → endgame, easiest first in each group.
create function public.daily_puzzles(p_day date default null)
returns table (
  id           text,
  fen          text,
  moves        text,
  rating       int,
  themes       text[],
  opening_tags text[],
  category     text
)
language sql
stable
set search_path = public
as $$
  with ranked as (
    select p.*,
           row_number() over (
             partition by p.category
             order by md5(p.id || coalesce(p_day, public.training_today())::text)
           ) as rn
    from public.puzzles p
  )
  select r.id, r.fen, r.moves, r.rating, r.themes, r.opening_tags, r.category
  from ranked r
  where r.rn <= case r.category when 'tactic' then 3 else 2 end
  order by case r.category when 'tactic' then 1 when 'opening' then 2 else 3 end, r.rating;
$$;

-- Save the result of any puzzle (daily or practice). Only the first attempt counts.
-- `day` is the day it was played, which is what the streak counts.
create function public.submit_puzzle_attempt(
  p_puzzle_id     text,
  p_solved        boolean,
  p_mistakes      int,
  p_used_solution boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me    uuid := public.current_player_id();
  today date := public.training_today();
begin
  if me is null then
    raise exception 'You must be signed in to save your progress';
  end if;
  if not exists (select 1 from public.puzzles p where p.id = p_puzzle_id) then
    raise exception 'Unknown puzzle';
  end if;

  insert into public.puzzle_attempts (player_id, puzzle_id, day, solved, mistakes, used_solution)
  values (
    me,
    p_puzzle_id,
    today,
    coalesce(p_solved, false) and not coalesce(p_used_solution, false),
    greatest(coalesce(p_mistakes, 0), 0),
    coalesce(p_used_solution, false)
  )
  on conflict (player_id, puzzle_id) do nothing;
end;
$$;

-- Training ranking. A day counts toward the streak when the player solved at least one
-- puzzle that day, daily or practice (without "Show solution"). `solved_today` counts both too. The streak is still alive if the last such
-- day is today or yesterday.
create function public.training_standings()
returns table (
  player_id    uuid,
  display_name text,
  streak       int,
  solved_today int
)
language sql
stable
set search_path = public
as $$
  with solved_days as (
    select distinct a.player_id, a.day
    from public.puzzle_attempts a
    where a.solved
  ),
  grouped as (
    select s.player_id, s.day,
           s.day - (row_number() over (partition by s.player_id order by s.day))::int as grp
    from solved_days s
  ),
  runs as (
    select g.player_id, max(g.day) as last_day, count(*)::int as len
    from grouped g
    group by g.player_id, g.grp
  ),
  today as (
    select a.player_id, count(*)::int as n
    from public.puzzle_attempts a
    where a.day = public.training_today() and a.solved
    group by a.player_id
  )
  select p.id, p.display_name, coalesce(r.len, 0), coalesce(t.n, 0)
  from public.players p
  left join runs r on r.player_id = p.id and r.last_day >= public.training_today() - 1
  left join today t on t.player_id = p.id
  where r.len is not null or t.n is not null
  order by 3 desc, 4 desc, p.display_name;
$$;

-- ───────── Catalog (practice) ─────────

-- Puzzles per category.
create function public.training_categories()
returns table (category text, total int)
language sql
stable
set search_path = public
as $$
  select p.category, count(*)::int from public.puzzles p group by p.category;
$$;

-- Filter values of a category, most common first: the opening family (first opening tag)
-- for openings, the theme for tactics and endgames (generic themes left out).
create function public.training_filters(p_category text)
returns table (value text, n int)
language sql
stable
set search_path = public
as $$
  select f.value, count(*)::int as n
  from public.puzzles p
  cross join lateral (
    select p.opening_tags[1] as value where p_category = 'opening'
    union all
    select t from unnest(p.themes) t where p_category <> 'opening'
  ) f
  where p.category = p_category
    and f.value is not null
    and f.value not in ('short', 'long', 'veryLong', 'oneMove', 'opening', 'middlegame', 'endgame',
                        'advantage', 'crushing', 'equality', 'master', 'masterVsMaster', 'superGM')
  group by f.value
  order by n desc, f.value;
$$;

-- One page of a category, easiest first (rating, then id). `p_filter` is a value from
-- training_filters; `p_exclude` lists puzzle ids to skip (the client passes what the player
-- already did when "Hide done" is on); `p_after_rating` + `p_after_id` start the list right
-- after that puzzle ("Next puzzle"). `total` is the number of matching puzzles.
create function public.training_catalog(
  p_category text,
  p_filter   text default null,
  p_exclude  text[] default '{}',
  p_offset   int default 0,
  p_limit    int default 24,
  p_after_rating int default null,
  p_after_id     text default null
)
returns table (
  id           text,
  fen          text,
  moves        text,
  rating       int,
  themes       text[],
  opening_tags text[],
  category     text,
  total        int
)
language sql
stable
set search_path = public
as $$
  select p.id, p.fen, p.moves, p.rating, p.themes, p.opening_tags, p.category,
         (count(*) over ())::int
  from public.puzzles p
  where p.category = p_category
    and (p_filter is null
         or (p_category = 'opening' and p.opening_tags[1] = p_filter)
         or (p_category <> 'opening' and p_filter = any (p.themes)))
    and not (p.id = any (coalesce(p_exclude, '{}')))
    and (p_after_rating is null or (p.rating, p.id) > (p_after_rating, coalesce(p_after_id, '')))
  order by p.rating, p.id
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 24), 1), 100);
$$;

revoke execute on function public.submit_puzzle_attempt(text, boolean, int, boolean) from public, anon;
grant execute on function public.submit_puzzle_attempt(text, boolean, int, boolean) to authenticated;
grant execute on function public.daily_puzzles(date) to anon, authenticated;
grant execute on function public.training_standings() to anon, authenticated;
grant execute on function public.training_today() to anon, authenticated;
grant execute on function public.training_categories() to anon, authenticated;
grant execute on function public.training_filters(text) to anon, authenticated;
grant execute on function public.training_catalog(text, text, text[], int, int, int, text) to anon, authenticated;
