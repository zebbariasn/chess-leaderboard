// make-move: plays one move in an online game. See docs/online.md.
//
// POST { gameId: number, ply: number, uci: string }   (Authorization: Bearer <user access token>)
// → 200 { game }            the updated online_games row (may be finished, e.g. on time)
// → 4xx { error: string }   English message; the browser translates it (app.js translateError)
//
// The move is validated here with chess.js; the write, the turn / ply checks under a row lock,
// the clocks (now() in the database) and the ranked match insert happen in apply_online_move,
// which only the service role may call. The service role key comes from this function's env and
// never reaches the browser.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { playMove } from './rules.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Errors raised by apply_online_move that mean "you did something wrong", not "we broke".
const CLIENT_ERRORS = new Set([
  'Game not found',
  'Only the players of this game can do that',
  'This game is not in progress',
  'It is not your turn',
  'The game has moved on, reload the position',
  'Illegal move',
  'Invalid game ending',
]);

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

  // Who is calling: verify the user's access token with Supabase Auth.
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const { data: userData, error: userError } = token
    ? await admin.auth.getUser(token)
    : { data: { user: null }, error: null };
  if (userError || !userData.user) return json(401, { error: 'You must be signed in to play online' });

  let body: { gameId?: unknown; ply?: unknown; uci?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'Illegal move' });
  }
  const gameId = Number(body.gameId);
  const ply = Number(body.ply);
  const uci = String(body.uci ?? '');
  if (!Number.isSafeInteger(gameId) || !Number.isSafeInteger(ply) || ply < 0) {
    return json(400, { error: 'Illegal move' });
  }

  const { data: player, error: playerError } = await admin
    .from('players').select('id').eq('user_id', userData.user.id).maybeSingle();
  if (playerError) return internalError(playerError);
  if (!player) return json(401, { error: 'You must be signed in to play online' });

  const { data: game, error: gameError } = await admin
    .from('online_games')
    .select('id, white_id, black_id, status, fen, moves, turn')
    .eq('id', gameId)
    .maybeSingle();
  if (gameError) return internalError(gameError);
  if (!game) return json(404, { error: 'Game not found' });
  if (player.id !== game.white_id && player.id !== game.black_id) {
    return json(403, { error: 'Only the players of this game can do that' });
  }
  if (game.status !== 'active') return json(409, { error: 'This game is not in progress' });
  if (ply !== game.moves.length) return json(409, { error: 'The game has moved on, reload the position' });

  const mover = player.id === game.white_id ? 'w' : 'b';
  const outcome = playMove(game.moves, uci, { storedFen: game.fen, mover });
  if (!outcome.ok) return json(outcome.error === 'Illegal move' ? 400 : 409, { error: outcome.error });

  // apply_online_move re-checks turn and ply under a row lock, so a concurrent move loses cleanly.
  const { data: updated, error: applyError } = await admin.rpc('apply_online_move', {
    p_game_id: gameId,
    p_player_id: player.id,
    p_expected_ply: ply,
    p_uci: outcome.uci,
    p_fen: outcome.fen,
    p_result: outcome.end?.result ?? null,
    p_termination: outcome.end?.termination ?? null,
  });
  if (applyError) {
    return CLIENT_ERRORS.has(applyError.message)
      ? json(409, { error: applyError.message })
      : internalError(applyError);
  }
  return json(200, { game: updated });
});

// Log the database error server-side; never echo its text to the client.
function internalError(error: unknown) {
  console.error('make-move failed', error);
  return json(500, { error: 'Internal error' });
}
