# Office Chess Leaderboard

A tiny static page that ranks office chess games with Elo. No backend, no database: every game lives in `matches.json`, and Vercel redeploys whenever that file changes.

## Add a game

1. Open `matches.json` on GitHub and click the pencil (Edit).
2. Append an entry at the end of the array:

   ```json
   { "date": "2026-12-03", "white": "Ana", "black": "Diego", "result": "1-0" }
   ```

3. Commit to `main`. The site updates in about 30 seconds.

| Field    | Format                                                  |
| -------- | ------------------------------------------------------- |
| `date`   | `YYYY-MM-DD`                                            |
| `white`  | Player name (case-insensitive: `ana` and `Ana` are the same) |
| `black`  | Player name                                             |
| `result` | `"1-0"` white wins, `"0-1"` black wins, `"1/2-1/2"` draw |

Remember the commas between entries. If an entry is malformed, the page skips it and shows a warning saying which one.

## Ratings

Everyone starts at 1200. After each game ratings change by standard Elo with K = 32. Games are replayed in date order (same-day games keep their order in the file), so the table is always recomputed from scratch.

## Run locally

The page fetches `matches.json`, so opening `index.html` directly won't work. Serve the folder:

```bash
npx serve .
```

## Deploy

Import the repo in Vercel as a static project (framework preset: **Other**, no build command). Every push to `main` deploys.
