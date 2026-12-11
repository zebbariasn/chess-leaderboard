// Pure chess rules for online games: no I/O, no clocks (clocks are settled in SQL with now()).
// Unit-tested in rules_test.ts.
import { Chess } from 'npm:chess.js@1.4.0';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type Termination =
  | 'checkmate'
  | 'stalemate'
  | 'insufficient_material'
  | 'threefold_repetition'
  | 'fifty_moves';

export type GameEnd = { result: '1-0' | '0-1' | '1/2-1/2'; termination: Termination };

export type MoveOutcome =
  | { ok: true; uci: string; san: string; fen: string; end: GameEnd | null }
  | { ok: false; error: string };

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

// Rebuilds the game from the start position. Replaying (instead of loading the FEN) keeps the
// position history chess.js needs for threefold repetition.
export function replay(moves: string[]): Chess {
  const chess = new Chess();
  for (const uci of moves) {
    if (!UCI.test(uci)) throw new Error(`Corrupt move history: ${uci}`);
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }
  return chess;
}

// How the game ends after the last move, if it does.
export function gameEnd(chess: Chess): GameEnd | null {
  if (chess.isCheckmate()) {
    // The side to move is mated.
    return { result: chess.turn() === 'w' ? '0-1' : '1-0', termination: 'checkmate' };
  }
  if (chess.isStalemate()) return { result: '1/2-1/2', termination: 'stalemate' };
  if (chess.isInsufficientMaterial()) return { result: '1/2-1/2', termination: 'insufficient_material' };
  if (chess.isThreefoldRepetition()) return { result: '1/2-1/2', termination: 'threefold_repetition' };
  if (chess.isDrawByFiftyMoves()) return { result: '1/2-1/2', termination: 'fifty_moves' };
  return null;
}

// Validates `uci` as the next move after `moves` (both UCI). `storedFen`, when given, must match
// the replayed position: a mismatch means the stored game is inconsistent and nothing is played.
// `mover` ('w' | 'b'), when given, must be the side to move.
export function playMove(
  moves: string[],
  uci: string,
  { storedFen, mover }: { storedFen?: string; mover?: 'w' | 'b' } = {},
): MoveOutcome {
  if (typeof uci !== 'string' || !UCI.test(uci)) return { ok: false, error: 'Illegal move' };

  let chess: Chess;
  try {
    chess = replay(moves);
  } catch {
    return { ok: false, error: 'This game has a corrupt move history' };
  }
  if (storedFen && chess.fen() !== storedFen) {
    return { ok: false, error: 'This game has a corrupt move history' };
  }
  if (mover && chess.turn() !== mover) return { ok: false, error: 'It is not your turn' };
  if (gameEnd(chess)) return { ok: false, error: 'This game is not in progress' };

  let move;
  try {
    move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return { ok: false, error: 'Illegal move' };
  }
  // chess.js ignores a promotion letter on a non-promotion move: require the exact move.
  if (move.lan !== uci) return { ok: false, error: 'Illegal move' };

  return { ok: true, uci: move.lan, san: move.san, fen: chess.fen(), end: gameEnd(chess) };
}
