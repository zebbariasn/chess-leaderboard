# Training (prototype)

A **Training** tab next to **Leaderboard** and **Play**. Built so it can be removed in a few minutes if we don't keep it.

- **Daily training** (top card): every day, 7 puzzles (3 tactics, 2 openings, 2 endgames), the same for everyone.
- **Practice** (below): the whole catalog, one card per category (Tactics, Openings, Endgames) with "X / N done", **Browse** and **Continue** (opens your easiest puzzle in that category you haven't done yet).

Puzzles from the Lichess puzzle database (CC0).

## How it works

Inside the tab there are four views (`data-tr-view` in `index.html`), switched by `show()` in `training.js`: **home** → **daily** or **category** → **solver**. The solver remembers where it was opened from: **Back** returns there and **Next puzzle** follows that list (today's set, or the category with its current filter and "Hide done").

- **Category view:** puzzles sorted by rating, 24 per page. Filter by theme (Tactics, Endgames) or by opening family, i.e. the first opening tag (Openings). Generic themes (`short`, `advantage`, `middlegame`…) are neither chips nor filters. **Hide done** leaves out every puzzle you already finished, whatever the result.

- `daily_puzzles()` picks the day's set in the database: within each category it sorts by `md5(id || date)` and takes the first 3 / 2 / 2. The date is today in `America/Santiago`, so the set changes at midnight Chile time and everyone gets the same puzzles.
- Lichess format: `fen` is the position **before** the opponent's move. The first move in `moves` is played automatically, then the player finds every other move while the opponent replies on its own. The board is oriented for the player. On the last move any checkmate counts, even if it isn't the listed one.
- A wrong move shows in red, is taken back and counts as a mistake. **Hint** highlights the piece to move (also a mistake). **Show solution** plays the rest.
- Result per puzzle: **Solved** (no mistakes), **With mistakes**, or **Solution shown**. Only the first finish of each puzzle counts; you can replay it, but it won't change.
- Signed in: results are saved with `submit_puzzle_attempt`, for any puzzle (daily or practice); first attempt wins. Your statuses are read from `puzzle_attempts` (readable by everyone, like the leaderboard). Signed out: you can play, progress stays in this browser (`localStorage`, key `training:progress`, all puzzles, not per day).
- A daily puzzle you already did in practice shows as done in the daily set: a puzzle is done once, wherever you played it.
- **Training streaks:** consecutive days with at least one puzzle solved without "Show solution", **daily or practice** (so practising keeps the streak alive; "Solved today" counts both too). A streak stays alive until the end of the day after the last solved day.

## Files

| Path | What it is |
| --- | --- |
| `training/training.js` | Home, daily list, catalog by category, solver, streaks. Uses `chess.js` from the import map. |
| `training/board.js` | Small DOM board: click-to-move and drag, last move, legal targets, hint. No dependencies. |
| `training/training.css` | All the styles for the above. |
| `supabase/migrations/20261207000000_training.sql` | Tables `puzzles`, `puzzle_attempts` and functions `daily_puzzles`, `submit_puzzle_attempt`, `training_standings`, `training_today`, plus the catalog: `training_categories` (total per category), `training_filters(category)` (filter values with counts) and `training_catalog(category, filter, exclude, offset, limit, after_rating, after_id)` (one page, easiest first; the `after_*` cursor gives "Next puzzle"). Additive only. |
| `supabase/migrations/20261207000001_training_seed.sql` | The puzzles (every move checked with chess.js). |
| `supabase/rollback/training_down.sql` | Drops everything the two migrations add. |

Outside these files there are only small hooks: in `index.html` the `<link>`, the Training button in the tab bar, `<section id="training-section" data-in="training">` and the `<script>`; in `app.js` one line that shares the Supabase client (`window.chessSupabase`).

Before the migrations are applied the tab shows "Training isn't set up yet" (the browser logs a 404 for the missing function; nothing breaks).

**Dev-only demo:** `?trainingDemo=1` uses 13 real puzzles copied from the seed (4 tactics, 5 openings, 4 endgames) instead of the database, so home, daily, category, filters and solver can be tried before applying the migrations. Progress goes to `localStorage`. Delete the `DEMO` list and `demoApi` in `training.js` to remove it.

## Turn it on

```bash
supabase db push --remote
```

## Remove it (rollback)

The tab bar itself (Leaderboard | Play | Training) belongs to the app (`views.js`, styles in `style.css`): removing Training only means deleting its button and `'training'` from `VIEWS` in `views.js`.

1. Database (deletes all puzzles and training results; the leaderboard is untouched). Run `supabase/rollback/training_down.sql` in the Supabase SQL editor, then mark the migrations as reverted:

   ```bash
   supabase migration repair --status reverted 20261207000000 20261207000001
   ```

2. Code:
   - Not merged yet: delete the branch (`git branch -D feat/training`).
   - Already merged: `git revert <merge commit>`, or by hand delete `training/`, `docs/training.md`, the two migrations, `supabase/rollback/training_down.sql`, and the hooks listed above in `index.html` and `app.js`.

## Getting more puzzles

The seed was sampled from the `Lichess/chess-puzzles` dataset on Hugging Face (datasets-server `/rows` API) with: popularity >= 80, at least 500 plays, rating 800-2100. Category: `opening` = theme `opening` with opening tags; `endgame` = theme `endgame` or any `*Endgame` theme; `tactic` = the rest. To add more, insert rows into `public.puzzles` with the same columns in a new migration.
