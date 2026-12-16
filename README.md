# Office Chess Leaderboard

A small static page that ranks office chess games with Elo. Games and players live in Supabase; Vercel only serves the static files.

## How it works

1. Create an account from the top-right menu with your `@ccs.cl` email, a display name and a password, then open the confirmation link we email you. (The admin can also invite people from the Supabase dashboard.)
2. After that, sign in with your `@ccs.cl` email and password (top-right corner). "Forgot your password?" emails you a reset link.
3. Report a game: choose your opponent, your color and the result.
4. Your opponent sees it under **Waiting on you** and confirms or rejects it.
5. Only confirmed games count. A game nobody responds to counts automatically after 48 hours.

Ratings use standard Elo: everyone starts at 1200, K = 32. They are recomputed in the browser from every counted game, in date order.

## Project layout

| Path | What it is |
| --- | --- |
| `index.html`, `app.js`, `style.css` | The page. No build step. |
| `config.js` | Supabase URL and publishable key. Both are public by design. |
| `supabase/migrations/` | Database schema, Row Level Security and the RPC functions. |
| `online/`, `supabase/functions/make-move/` | Online play (front end and the move-validating Edge Function). See [docs/online.md](docs/online.md). |
| `admin/`, `supabase/functions/admin-users/` | Admin panel (front end and the account-management Edge Function). See [docs/admin.md](docs/admin.md). |

## Database rules (enforced in Postgres, not in the browser)

- Only `@ccs.cl` emails can create an account.
- Tables are read-only for clients. Every write goes through an RPC function:
  - `report_match`: you can only report games you played, against someone who has an account.
  - `respond_match`: only the opponent can confirm or reject, within 48 hours.
  - `cancel_match`: the reporter can withdraw a pending game.
- Player emails are never exposed to the browser.

## Imported players

Games from before the Supabase migration belong to players without an account. To keep their history, set their email before they sign up. When they sign up with that email, their account is linked to the existing player:

```sql
update public.players set email = 'name@ccs.cl' where display_name = 'Zev';
```

## Admins

Admins get an **Admin** tab (hidden for everyone else) to manage the office league without touching the database:

- **Partidas:** every game with filters; confirm, reject, edit (players, result, date), cancel and restore games (no hard deletes), and cancel online games in progress.
- **Jugadores:** rename, make or remove admins, set the email an imported player will be linked with, **create accounts** with a temporary password (no email needed) and **reset passwords**.
- **Registro:** an audit log of every admin action.

They can also record a game between any two players from **Admin → Partidas** ("Registrar una partida"); it counts right away, with no confirmation. Details, security model, deploy and rollback in [docs/admin.md](docs/admin.md).

Nobody is an admin by default. Make the first one in the Supabase SQL editor; after that, admins manage the role from the panel:

```sql
update public.players set is_admin = true where email = 'name@ccs.cl';
```

Deploy with `supabase db push --remote` and `supabase functions deploy admin-users`. Undo the panel with `supabase/rollback/admin_panel_down.sql`, and the whole admin role with `supabase/rollback/admin_down.sql` (after the panel's rollback).

## Changing the database

Add a new file under `supabase/migrations/` and apply it with the Supabase CLI:

```bash
supabase db push --remote
```

## Challenges

Schedule a game before playing it, for example between meetings:

1. **Challenge someone:** pick an opponent, your color (or random) and a date and time.
2. The opponent sees it under **Waiting on you** and accepts or declines. An unanswered challenge expires after 24 hours or once its time has passed.
3. Accepted challenges show up under **Upcoming games**. After playing, either player reports the result there (up to 48 hours after the scheduled time). The result then goes through the usual confirmation.
4. Either player can call off an accepted challenge.

Games played without a challenge can still be reported directly with **Report a game**.

## Online play

Play a real-time game against a coworker from the **Play** tab ("Jugar online"): pick an opponent, a color and a time control (5+0, 10+0 or 15+10), then **Ranked** (counts for the ranking right away, no confirmation) or **Normal** (doesn't count). The opponent accepts under **Waiting on you**; the board opens for both, with clocks, draw offers and resignation. Games in progress are listed under "Partidas en curso" and survive a reload.

Moves are validated on the server by the `make-move` Edge Function (chess.js); clocks and timeouts use the database clock. Deploy with `supabase db push --remote` and `supabase functions deploy make-move`. Details, rules and rollback in [docs/online.md](docs/online.md).

## Inviting a player

Supabase dashboard → **Authentication → Users → Add user → Send invitation**, with their `@ccs.cl` email. Other domains are rejected by the database.

## Supabase setup checklist

- **Authentication → Sign In / Providers:** keep "Allow new users to sign up" on and "Confirm email" on (the database already rejects non-@ccs.cl emails; confirmation stops people from signing up with a coworker's address).
- **Authentication → URL Configuration:** set the Site URL to the Vercel URL and add it (plus `http://localhost:3000` for local testing) to the Redirect URLs.
- **Authentication → Emails → SMTP Settings:** configure a custom SMTP provider. The built-in one only emails project team members (2 per hour), so coworkers would never get their invite or password reset emails.

## Visual effects

The page has a dark "grand hall" look: a 3D glass chess board that replays famous games behind the standings (with 2D and static fallbacks), animated ratings and a podium. It is isolated in `fx/` and can be turned off with `?fx=off`. Details in [docs/fx.md](docs/fx.md).

## Run locally

```bash
npx serve .
```
