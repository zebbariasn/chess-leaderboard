# Online play

Real-time games between two signed-in players, inside the **Play** tab. Two kinds:

- **Ranked**: the result goes straight into the ranking (one confirmed row in `matches`).
- **Normal**: just for fun. It never touches `matches`.

## How a game goes

1. **Jugar online**: pick an opponent, your color (white, black or random) and a time control (5+0, 10+0 or 15+10: minutes + seconds added per move), then press **Ranked** or **Normal**.
2. The opponent sees the invitation under **Esperando tu respuesta** (it counts in the Play badge) and accepts or declines. The inviter can cancel. Unanswered invitations expire after 10 minutes.
3. On accept, the game opens for both players: the invitee right away, the inviter through Realtime (even from another tab of the site). White's clock starts running at that moment.
4. **Partidas en curso** lists your active games, so a reload (or another device) resumes them. The game that was open is reopened after a reload.
5. The game view shows both names and clocks, the move list, whose turn it is, the last move, and the board flipped for black. Buttons: **Rendirse** and **Ofrecer tablas** (the opponent accepts or declines; making a move declines it).

### Endings

| Ending | Who decides |
| --- | --- |
| Checkmate, stalemate, insufficient material, threefold repetition, 50-move rule | chess.js in the `make-move` Edge Function, after each move |
| Resignation | `resign_online_game` |
| Draw by agreement | `offer_online_draw` + `respond_online_draw` (offering when the opponent already offered accepts it) |
| Timeout | `claim_online_timeout`, or a late move in `apply_online_move` |

**Aborted games:** a resignation, timeout or agreed draw before both players have moved (fewer than 2 moves) ends the game as `aborted`, with no result and no match. In the UI the button reads **Abandonar** until then.

**Timeout vs insufficient material:** if the side that did not run out has only a king, or king + one bishop/knight, the game is a draw.

## Architecture

```
browser ──rpc──────────────▶ invite / respond / cancel / resign / draw / claim_online_timeout   (security definer, authenticated)
browser ──functions.invoke─▶ make-move (Edge Function, chess.js) ──rpc──▶ apply_online_move     (security definer, service_role only)
browser ◀──Realtime──────── online_games (postgres_changes)
```

### Table `online_games`

`id, white_id, black_id, inviter_id, ranked, base_ms, increment_ms, status, fen, moves (UCI text[]), turn ('w'|'b'), white_ms, black_ms, last_move_at, draw_offer_by, result, termination, match_id, version, created_at, expires_at, started_at, ended_at`.

- `status`: `invited | active | finished | declined | cancelled | expired | aborted`.
- `termination`: `checkmate | stalemate | insufficient_material | threefold_repetition | fifty_moves | resignation | agreement | timeout`.
- RLS: any signed-in user can `select` (spectating is allowed); nobody can insert/update/delete. All writes go through the functions below.
- In the `supabase_realtime` publication. The browser subscribes to `white_id=eq.<me>` and `black_id=eq.<me>` (invitations and all my games) and to `id=eq.<game>` for the open game.
- `version` increases on every write; the browser keeps the row with the highest version, so out-of-order Realtime events and responses can't roll the board back.

### Functions

| Function | Who | What |
| --- | --- | --- |
| `invite_online_game(opponent, color, minutes, increment_seconds, ranked)` | authenticated | Creates an invitation. Also marks stale invitations as `expired` (there is no scheduler). One open invitation per opponent. |
| `respond_online_game(game, accept)` | the invited player | `active` (clock starts) or `declined`. |
| `cancel_online_game(game)` | the inviter | Only while `invited`. |
| `resign_online_game(game)` | either player | Loss for the caller, or `aborted` before 2 moves. |
| `offer_online_draw(game)` / `respond_online_draw(game, accept)` | either player / the other player | Agreed draw. |
| `claim_online_timeout(game)` | either player | Ends the game on time if the side to move is out of time **by the database clock**; otherwise raises. |
| `online_server_time()` | authenticated | `now()`, used by the browser to correct its clock display. |
| `apply_online_move(game, player, expected_ply, uci, fen, result, termination)` | **service_role only** | Writes a move validated by the Edge Function. |
| `_online_*` | nobody (internal) | Finish / flag / clock / material helpers. |

Every function locks the game row (`select … for update`) before checking status, participant and turn.

### Moves: the `make-move` Edge Function

`supabase/functions/make-move/` (Deno):

- `index.ts`: handles CORS (`OPTIONS`), verifies the caller's access token with `auth.getUser`, loads the player and the game, checks it's active, the caller plays in it and it's their turn, validates the move, then calls `apply_online_move` with the service role key from the function's own env (`SUPABASE_SERVICE_ROLE_KEY`, provided by Supabase; it never reaches the browser).
- `rules.ts`: pure chess rules with `npm:chess.js@1.4.0`. Rebuilds the game from the move list (not the FEN, so threefold repetition works), checks it matches the stored FEN, plays the move (exact UCI, promotion letter required), and detects the end of the game.
- `rules_test.ts`: unit tests (`deno test supabase/functions/make-move/rules_test.ts`).

Request: `POST { gameId, ply, uci }` with the user's `Authorization: Bearer` header (`supabase.functions.invoke` adds it). Response: `{ game }` (the updated row) or `{ error }` (English; the browser translates it with `translateError` in `app.js`).

### Concurrency

- `expected_ply` = number of moves the player saw. `apply_online_move` locks the row and rejects the move if the game has a different number of moves (double click, two tabs, a move that crossed with a resignation). The browser then reloads the position.
- Turn, status and participant are checked again under the same lock; the Edge Function's checks are only for friendlier errors.
- The ranked `matches` insert happens in the same transaction as the end of the game (`_online_finish`), so a game produces at most one match.

### Clocks and timeouts

- `white_ms` / `black_ms` are each side's remaining time as of `last_move_at`. Only the side to move is losing time.
- Clocks are settled **in the database with `now()`**, under the row lock, in `apply_online_move`: remaining = stored − (now − last_move_at); if it's ≤ 0 the move is not played and the game ends on time; otherwise remaining + increment is stored and `last_move_at = now()`. The Edge Function never handles time, so there is a single clock (Postgres).
- The browser only displays: it counts down from `last_move_at`, corrected by the offset to `online_server_time()`.
- **Flag with the tab closed:** every open client of either player checks its active games every 200 ms; once the side to move is at 0 it calls `claim_online_timeout` (at most every 3 s per game). The database re-checks with its own clock, so an early claim (clock skew) simply fails and is retried. The flagged player doesn't need to be online. If neither player is online, the game stays `active` until one of them opens the site.
- Resigning or answering a draw after your own clock already ran out ends the game on time instead (the timeout happened first).

### Front end

- `online/online.js`: the "Jugar online" form, invitations (added to "Esperando tu respuesta" through `window.chessApp.addPendingSource`), "Partidas en curso", the game view, Realtime subscriptions, clocks and timeout claims. Optimistic moves with chess.js; the server row always wins.
- `online/online.css`: its styles. The board itself is `training/board.js` with the `.tb-*` styles from `training/training.css` (both loaded on every page). If training is ever removed, move those board styles here.
- Hooks outside `online/`: in `index.html` the `<link>`, three sections (`#online-game`, `#online-games-section`, `#online-section`) and the `<script>`; in `app.js` the `window.chessApp` object (signed-in player, players, `translateError`, `showBanner`, `refresh`, pending sources), the `app:refreshed` event and the new error translations.
- Before the migration is applied the online sections stay hidden (the table doesn't exist). Signed out, nothing is queried and nothing is shown.

## Deploy

```bash
supabase db push --remote             # applies 20261211000000_online_play.sql
supabase functions deploy make-move   # verify_jwt stays on (the default)
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set automatically for Edge Functions; no secrets to add.

If the project uses the new asymmetric JWT signing keys and the gateway rejects valid user tokens with 401, deploy with `--no-verify-jwt`: the function verifies the token itself with `auth.getUser`, so it stays protected.

## Rollback

1. Delete the function: `supabase functions delete make-move`.
2. Run `supabase/rollback/online_play_down.sql` in the Supabase SQL editor (deletes every online game; ranked results already in `matches` stay in the ranking), then:

   ```bash
   supabase migration repair --status reverted 20261211000000
   ```

3. Code: revert the merge, or delete `online/`, `supabase/functions/make-move/`, this file, the migration, the rollback script, and the hooks listed under "Front end".

## Testing

The SQL was tested on a local `postgres:15` container with stubs for the Supabase pieces it relies on (`anon`/`authenticated`/`service_role` roles, `auth.users`, `auth.uid()` from a setting, the `supabase_realtime` publication, Supabase's default grants). Covered: grants (no direct writes, `apply_online_move` and helpers not callable by clients), invite validation, accept/decline/cancel/expiry, wrong player can't accept, moves out of turn, stale `expected_ply`, ranked finish inserts exactly one confirmed match, normal finish inserts none, abort with fewer than 2 moves, timeout claim refused before the clock runs out and accepted after, late move after the flag, timeout vs bare king = draw, draw offers, and the rollback script.

The Edge Function's rules have 9 Deno unit tests (`deno test supabase/functions/make-move/rules_test.ts`: legal/illegal/malformed moves, wrong side, stored FEN mismatch, checkmate, promotion, threefold repetition, stalemate, insufficient material, 50-move rule) and `deno check` passes for `index.ts`. The Edge Function itself and the two-player browser flow need a real Supabase project to test.
