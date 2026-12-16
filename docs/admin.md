# Admin panel

The **Admin** tab lets admins (`players.is_admin`) manage games, players and accounts without touching the database. Everyone else never sees the tab, and the database rejects them anyway.

| Piece | Where |
| --- | --- |
| UI | `admin/admin.js`, `admin/admin.css` (loaded from `index.html`; tab gating in `views.js`) |
| Database | `supabase/migrations/20261214000000_admin_panel.sql` |
| Accounts (service role) | `supabase/functions/admin-users/` (Edge Function, `validate.ts` + tests) |
| Rollback | `supabase/rollback/admin_panel_down.sql` |

## What admins can do

### Partidas

- List every game, newest first, 50 per page, filtered by status and by player.
- **Confirmar** / **Rechazar** a pending game.
- **Editar** white, black, result and date (different players, valid result, no future date). The status doesn't change.
- **Anular** (status `cancelled`, leaves the ranking) and **Restaurar** (cancelled or rejected → `confirmed`). There are no hard deletes.
- **Anular** an online game that is in progress or still an invitation: it ends as `aborted` with termination `admin`, no result and no ranked match. The players see "Un administrador anuló la partida".

The ranking is computed in the browser from `ranked_matches`, so every change shows up on the next refresh.

"Registrar una partida" (record a game that counts right away) sits at the top of **Admin → Partidas**.

### Jugadores

- List players with name, email, whether they have an account, admin role and games (pending + confirmed).
- **Renombrar** (2–30 characters, unique ignoring case).
- **Hacer admin** / **Quitar admin**. You can't remove your own role and there is always at least one admin. Only players with an account can be made admin.
- **Correo de vinculación** (players without an account): the `@ccs.cl` email that links a future sign-up to this player and its history. Unique; empty clears it.
- **Crear cuenta**: email (`@ccs.cl`), display name and a temporary password (8–72 characters). The account is confirmed, so the person can sign in right away, no email needed. If a player without an account has that email, the sign-up trigger (`handle_new_user`) links the account to it and that player **keeps its existing name**; otherwise a new player is created with the given name (it must be free). Ask the person to change the password from their user menu.
- **Restablecer contraseña**: sets a new temporary password for a player with an account.

### Registro

The last 100 admin actions: who, what, on which game or player, and what changed (before → after). Every admin RPC writes to it, including `admin_report_match`, and so does the Edge Function (account created, password reset; never the password itself).

## Security model

| Callable by | What |
| --- | --- |
| `authenticated` (checked as admin inside) | `admin_set_match_status`, `admin_update_match`, `admin_abort_online_game`, `admin_list_players`, `admin_rename_player`, `admin_set_admin`, `admin_set_player_email`, `admin_list_actions`, `admin_report_match` |
| `service_role` only | `log_admin_action` (used by the `admin-users` Edge Function) |
| Nobody (internal) | `_require_admin`, `_admin_match_json` |

- Every admin RPC is `security definer`, `set search_path = public`, and starts with `_require_admin()` (signed in and `is_admin`, else `Only admins can do this`). `anon` has no execute on any of them.
- `admin_actions` has RLS on, no policies and no grants for `anon` / `authenticated`: it's read only through `admin_list_actions()`.
- Emails stay out of the `players` column grant. Admins get them only from `admin_list_players()`.
- Listing games and online games reads the tables directly (they are already readable); only writes go through RPCs.
- `admin-users` verifies the caller's JWT with `auth.getUser`, then `players.is_admin`, with the service role key from its environment (never sent to the browser). It returns only known messages (`User already registered`, `That name is already taken`, password rules...) and logs everything else server-side with a generic `Internal error`. Request bodies (passwords) are never logged.

## Deploy

```bash
supabase db push --remote
supabase functions deploy admin-users   # verify_jwt stays on (the default)
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions automatically. As with `make-move`: if the gateway rejects valid user tokens (new asymmetric JWT signing keys), deploy with `--no-verify-jwt`; the function verifies the token itself.

The temporary password minimum (8) matches the Supabase Auth setting (**Authentication → Providers → Email → Minimum password length**). If that setting is raised, update `MIN_PASSWORD` in `supabase/functions/admin-users/validate.ts` and `minlength` in `index.html` / `admin/admin.js`.

## Tests

```bash
cd supabase/functions/admin-users
npx -y deno check index.ts && npx -y deno test && npx -y deno lint
```

The SQL was tested on a local Postgres 15 with Supabase-like stubs (auth schema, `auth.uid()`, roles, default privileges), applying every migration in order: non-admins and `anon` are rejected everywhere, every action works and is logged, admin-role guards, email rules, emails hidden from non-admins, aborting online games creates no match.

## Rollback

```bash
supabase db query --remote "$(cat supabase/rollback/admin_panel_down.sql)"
supabase functions delete admin-users
supabase migration repair --status reverted 20261214000000
```

Then revert the front end (`admin/`, and the Admin tab in `index.html` / `views.js`). The rollback drops the audit log and the admin RPCs and restores the original `admin_report_match`; changes made through the panel stay. Online games aborted by an admin keep status `aborted` with termination `null`.
