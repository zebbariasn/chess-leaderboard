-- Fresh start for the ranked launch: everyone signs up again from scratch.
-- Removes all games, players and accounts (including the imported legacy games).
truncate table public.matches, public.players restart identity;
delete from auth.users;
