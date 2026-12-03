# Office Chess Leaderboard

A small static page that ranks office chess games with Elo. Games and players live in Supabase; Vercel only serves the static files.

## How it works

1. Sign in with your `@ccs.cl` email. You get a one-time sign-in link (no password). The first time, pick a display name.
2. Report a game: choose your opponent, your color and the result.
3. Your opponent sees it under **Waiting on you** and confirms or rejects it.
4. Only confirmed games count. A game nobody responds to counts automatically after 48 hours.

Ratings use standard Elo: everyone starts at 1200, K = 32. They are recomputed in the browser from every counted game, in date order.

## Project layout

| Path | What it is |
| --- | --- |
| `index.html`, `app.js`, `style.css` | The page. No build step. |
| `config.js` | Supabase URL and publishable key. Both are public by design. |
| `supabase/migrations/` | Database schema, Row Level Security and the RPC functions. |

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

## Changing the database

Add a new file under `supabase/migrations/` and apply it with the Supabase CLI:

```bash
supabase db push --remote
```

## Supabase setup checklist

- **Authentication → URL Configuration:** set the Site URL to the Vercel URL and add it (plus `http://localhost:3000` for local testing) to the Redirect URLs.
- **Authentication → Emails → SMTP Settings:** configure a custom SMTP provider. The built-in one only emails project team members (2 per hour), so coworkers would never get their sign-in link.

## Run locally

```bash
npx serve .
```
