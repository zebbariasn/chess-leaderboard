-- Imports the games recorded in matches.json before the Supabase migration.
-- Run once, after schema.sql.
--
-- Imported players have no account yet. Fill in each one's @ccs.cl email below
-- (or later with an UPDATE): when they sign up with that email, the account is
-- linked to this player and keeps their history.

insert into public.players (display_name, email) values
  ('Zev',      null),
  ('jhonEV',   null),
  ('rborlone', null),
  ('Cris',     null),
  ('Estefan',  null);

insert into public.matches (played_on, white_id, black_id, result, status, resolved_at, created_at)
select g.played_on::date, w.id, b.id, g.result, 'confirmed', now(), g.created_at::timestamptz
from (values
  ('2026-12-01', 'Zev',      'jhonEV',  '1-0', '2026-12-01 12:00'),
  ('2026-12-01', 'jhonEV',   'Zev',     '1-0', '2026-12-01 12:01'),
  ('2026-12-02', 'rborlone', 'jhonEV',  '1-0', '2026-12-02 12:00'),
  ('2026-12-02', 'rborlone', 'Cris',    '0-1', '2026-12-02 12:01'),
  ('2026-12-03', 'Zev',      'Estefan', '0-1', '2026-12-03 12:00'),
  ('2026-12-03', 'Estefan',  'Cris',    '1-0', '2026-12-03 12:01')
) as g (played_on, white, black, result, created_at)
join public.players w on w.display_name = g.white
join public.players b on b.display_name = g.black;

-- Later, to link a player to their email before they sign up:
-- update public.players set email = 'zev@ccs.cl' where display_name = 'Zev';
