// Run: deno test supabase/functions/make-move/rules_test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { Chess } from 'npm:chess.js@1.4.0';
import { gameEnd, playMove, START_FEN } from './rules.ts';

const ok = (moves: string[], uci: string, opts = {}) => {
  const out = playMove(moves, uci, opts);
  if (!out.ok) throw new Error(`expected ${uci} to be legal, got: ${out.error}`);
  return out;
};
const err = (moves: string[], uci: string, opts = {}) => {
  const out = playMove(moves, uci, opts);
  if (out.ok) throw new Error(`expected ${uci} to be rejected`);
  return out.error;
};

Deno.test('legal opening move', () => {
  const out = ok([], 'e2e4', { storedFen: START_FEN, mover: 'w' });
  assertEquals(out.san, 'e4');
  assertEquals(out.fen, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  assertEquals(out.end, null);
});

Deno.test('illegal and malformed moves', () => {
  assertEquals(err([], 'e2e5'), 'Illegal move');
  assertEquals(err([], 'e7e5'), 'Illegal move'); // black piece on white's turn
  assertEquals(err([], 'xx'), 'Illegal move');
  assertEquals(err([], 'e2e4q'), 'Illegal move'); // promotion letter on a normal move
});

Deno.test('wrong side to move', () => {
  assertEquals(err([], 'e2e4', { mover: 'b' }), 'It is not your turn');
  assertEquals(err(['e2e4'], 'e7e5', { mover: 'w' }), 'It is not your turn');
});

Deno.test('stored FEN must match the history', () => {
  assertEquals(err(['e2e4'], 'e7e5', { storedFen: START_FEN }), 'This game has a corrupt move history');
  assertEquals(err(['e2e5'], 'e7e5'), 'This game has a corrupt move history');
});

Deno.test('checkmate (fool\'s mate) → 0-1', () => {
  const out = ok(['f2f3', 'e7e5', 'g2g4'], 'd8h4', { mover: 'b' });
  assertEquals(out.san, 'Qh4#');
  assertEquals(out.end, { result: '0-1', termination: 'checkmate' });
  assertEquals(err(['f2f3', 'e7e5', 'g2g4', 'd8h4'], 'a2a3'), 'This game is not in progress');
});

Deno.test('promotion needs the piece letter', () => {
  // 1.h4 g5 2.hxg5 Nf6 3.g6 Ne4 4.g7 Nc3 5.gxh8=Q
  const moves = ['h2h4', 'g7g5', 'h4g5', 'g8f6', 'g5g6', 'f6e4', 'g6g7', 'e4c3'];
  assertEquals(err(moves, 'g7h8'), 'Illegal move');
  const out = ok(moves, 'g7h8q');
  assertEquals(out.san, 'gxh8=Q');
  assertEquals(ok(moves, 'g7h8n').san, 'gxh8=N');
});

Deno.test('threefold repetition', () => {
  const shuffle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  // The start position appears for the third time after 8 plies.
  const moves = [...shuffle, 'g1f3', 'g8f6', 'f3g1'];
  assertEquals(ok(moves.slice(0, -1), 'f3g1').end, null);
  const out = ok(moves, 'f6g8');
  assertEquals(out.end, { result: '1/2-1/2', termination: 'threefold_repetition' });
  assertEquals(err([...moves, 'f6g8'], 'g1f3'), 'This game is not in progress');
});

Deno.test('stalemate', () => {
  // Shortest known stalemate (Sam Loyd, 10 moves).
  const moves = ['e2e3', 'a7a5', 'd1h5', 'a8a6', 'h5a5', 'h7h5', 'h2h4', 'a6h6', 'a5c7', 'f7f6',
    'c7d7', 'e8f7', 'd7b7', 'd8d3', 'b7b8', 'd3h7', 'b8c8', 'f7g6'];
  const out = ok(moves, 'c8e6');
  assertEquals(out.san, 'Qe6');
  assertEquals(out.end, { result: '1/2-1/2', termination: 'stalemate' });
});

Deno.test('insufficient material and fifty moves (gameEnd on a position)', () => {
  assertEquals(gameEnd(new Chess('8/8/4k3/8/8/8/4KB2/8 b - - 0 60')),
    { result: '1/2-1/2', termination: 'insufficient_material' });
  assertEquals(gameEnd(new Chess('8/8/4k3/8/8/8/4KR2/8 b - - 100 90')),
    { result: '1/2-1/2', termination: 'fifty_moves' });
  assertEquals(gameEnd(new Chess('8/8/4k3/8/8/8/4KR2/8 b - - 99 90')), null);
});
