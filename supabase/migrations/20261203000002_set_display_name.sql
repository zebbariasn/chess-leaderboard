-- Invited users are created before they choose a name, so they set it
-- (or change it later) through this function.
create function public.set_my_display_name(p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me       uuid := public.current_player_id();
  new_name text := trim(p_name);
begin
  if me is null then
    raise exception 'You must be signed in';
  end if;
  if new_name is null or length(new_name) < 2 or length(new_name) > 30 then
    raise exception 'Name must be between 2 and 30 characters';
  end if;
  if exists (select 1 from public.players where lower(display_name) = lower(new_name) and id <> me) then
    raise exception 'That name is already taken';
  end if;

  update public.players set display_name = new_name where id = me;
end;
$$;

revoke execute on function public.set_my_display_name(text) from public, anon;
grant execute on function public.set_my_display_name(text) to authenticated;
