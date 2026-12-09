// Famous games + a player that turns them into a stream of move descriptors.
// Validation: chess.js throws on any illegal move, so a typo in a PGN fails loudly.
import { Chess } from 'chess.js';

// `notes` maps a ply (1-based half-move) to an annotation shown on the plaque (fx/plaque.js).
// white/black/city/year/nickname/result feed the plaque; title/place feed gameLabel.
export const GAMES = [
  {
    id: 'opera',
    title: 'Morphy vs. duque de Brunswick y conde Isouard',
    place: 'París 1858',
    white: 'Morphy',
    black: 'Brunswick e Isouard',
    city: 'París',
    year: 1858,
    nickname: 'La Partida de la Ópera',
    result: '1-0',
    notes: { 31: '!!' },
    pgn: '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0',
  },
  {
    id: 'immortal',
    title: 'Anderssen vs. Kieseritzky',
    place: 'Londres 1851',
    white: 'Anderssen',
    black: 'Kieseritzky',
    city: 'Londres',
    year: 1851,
    nickname: 'La Partida Inmortal',
    result: '1-0',
    notes: { 35: '!', 41: '!', 43: '!!' },
    pgn: '1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5 8. Nh4 Qg5 9. Nf5 c6 10. g4 Nf6 11. Rg1 cxb5 12. h4 Qg6 13. h5 Qg5 14. Qf3 Ng8 15. Bxf4 Qf6 16. Nc3 Bc5 17. Nd5 Qxb2 18. Bd6 Bxg1 19. e5 Qxa1+ 20. Ke2 Na6 21. Nxg7+ Kd8 22. Qf6+ Nxf6 23. Be7# 1-0',
  },
  {
    id: 'evergreen',
    title: 'Anderssen vs. Dufresne',
    place: 'Berlín 1852',
    white: 'Anderssen',
    black: 'Dufresne',
    city: 'Berlín',
    year: 1852,
    nickname: 'La Partida Siempreviva',
    result: '1-0',
    notes: { 37: '!!', 39: '!', 41: '!!' },
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O d3 8. Qb3 Qf6 9. e5 Qg6 10. Re1 Nge7 11. Ba3 b5 12. Qxb5 Rb8 13. Qa4 Bb6 14. Nbd2 Bb7 15. Ne4 Qf5 16. Bxd3 Qh5 17. Nf6+ gxf6 18. exf6 Rg8 19. Rad1 Qxf3 20. Rxe7+ Nxe7 21. Qxd7+ Kxd7 22. Bf5+ Ke8 23. Bd7+ Kf8 24. Bxe7# 1-0',
  },
];

export function gameLabel(game) {
  return `${game.title} · ${game.place}`;
}

/** Piece list of a Chess instance: [{ square, type, color }]. */
export function piecesOf(chess) {
  return chess.board().flat().filter(Boolean).map((p) => ({ square: p.square, type: p.type, color: p.color }));
}

/** Parses a game into move descriptors. */
export function parseGame(game) {
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const history = chess.history({ verbose: true });
  return history.map((m, i) => {
    const rank = m.color === 'w' ? '1' : '8';
    let castle = null;
    if (m.isKingsideCastle()) castle = { rookFrom: `h${rank}`, rookTo: `f${rank}` };
    else if (m.isQueensideCastle()) castle = { rookFrom: `a${rank}`, rookTo: `d${rank}` };
    const ep = m.isEnPassant();
    return {
      ply: i + 1,
      number: Math.floor(i / 2) + 1,
      from: m.from,
      to: m.to,
      piece: m.piece,
      color: m.color,
      captured: m.captured ?? null,
      enPassantSquare: ep ? m.to[0] + m.from[1] : null,
      promotion: m.promotion ?? null,
      castlingRookFrom: castle?.rookFrom ?? null,
      castlingRookTo: castle?.rookTo ?? null,
      san: m.san,
      note: game.notes?.[i + 1] ?? '',
    };
  });
}

/** Final position of a game, for the static (reduced-motion) tier. */
export function finalPieces(game) {
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  return piecesOf(chess);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Loops through GAMES forever. The active board can be swapped at any time
 * (3D -> 2D fallback) with setBoard(); it is re-synced to the current position.
 * A board implements: setPieces(list), move(descriptor) -> Promise.
 */
export function createPlayer({ onGame = () => {}, onMove = () => {}, onEnd = () => {}, moveDelay = 1100, endPause = 7000 } = {}) {
  let board = null;
  let stopped = false;
  let chess = new Chess();
  const parsed = new Map();

  const visible = () => (document.hidden
    ? new Promise((resolve) => {
      const onVisible = () => {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', onVisible);
        resolve();
      };
      document.addEventListener('visibilitychange', onVisible);
    })
    : Promise.resolve());

  async function run(startAt = Math.floor(Math.random() * GAMES.length)) {
    let index = startAt;
    while (!stopped) {
      const game = GAMES[index % GAMES.length];
      if (!parsed.has(game.id)) parsed.set(game.id, parseGame(game));
      chess = new Chess();
      board?.setPieces(piecesOf(chess));
      onGame(game);
      await sleep(1800);

      const moves = parsed.get(game.id);
      for (const move of moves) {
        if (stopped) return;
        await visible();
        chess.move(move.san);
        onMove(game, move, moves.length);
        // Race: a board that was disposed mid-move must not hang the player.
        await Promise.race([board?.move(move), sleep(3500)]);
        await sleep(moveDelay);
      }
      onEnd(game);
      await sleep(endPause);
      index++;
    }
  }

  return {
    setBoard(next) {
      board = next;
      board?.setPieces(piecesOf(chess));
    },
    run,
    stop() { stopped = true; },
  };
}
