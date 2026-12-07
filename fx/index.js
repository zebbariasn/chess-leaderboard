// Entry point of the visual effects. Isolated: app.js never imports this.
// Query params: ?fx=off (nothing), ?fx=2d (force the 2D board), ?board=left|right (side of the board on wide screens). See docs/fx.md.
import { GAMES, createPlayer, finalPieces } from './games.js';
import { createPlaque } from './plaque.js';
import { initBoardSide } from './layout.js';

const params = new URLSearchParams(location.search);
const mode = params.get('fx');

let board = null;
let player = null;

// Plaque under the board (fx/plaque.js). Null when #fx-caption is missing.
const captionEl = document.getElementById('fx-caption');
let plaque = null; // built in start(), so ?fx=off leaves #fx-caption empty (hidden)

function hasWebGL2() {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'));
  } catch {
    return false;
  }
}

async function use2D(isStatic = false) {
  const { createBoard2D } = await import('./board2d.js');
  board?.dispose();
  board = createBoard2D({ static: isStatic });
  document.documentElement.dataset.fx = isStatic ? 'static' : '2d';
  return board;
}

async function use3D() {
  const { createBoard3D } = await import('./board3d.js');
  const b = await createBoard3D({
    // Adaptive quality gave up (or the GL context was lost): drop to the 2D board.
    onFail: async () => {
      console.info('[fx] 3D disabled, falling back to 2D');
      const fallback = await use2D();
      player?.setBoard(fallback);
    },
  });
  board?.dispose();
  board = b;
  document.documentElement.dataset.fx = '3d';
  return board;
}

async function start() {
  // Performance mode (toggle in the header) uses bg.js instead: leave the page untouched.
  if (document.documentElement.dataset.look === 'performance') return;

  if (mode === 'off') {
    document.documentElement.dataset.fx = 'off';
    return;
  }

  plaque = captionEl ? createPlaque(captionEl) : null;
  initBoardSide(); // before any board is created: CSS and camera read it
  document.documentElement.dataset.fx = 'loading'; // enables the split layout CSS before the board measures it

  // UI effects first: they only need anime.js, not a board.
  try {
    const ui = await import('./ui.js');
    ui.mount({ getBackground: () => board });
  } catch (err) {
    console.warn('[fx] ui effects unavailable', err);
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    // Tier 1: static 2D board with the final position of a famous game.
    try {
      const game = GAMES[Math.floor(Math.random() * GAMES.length)];
      const b = await use2D(true);
      b.setPieces(finalPieces(game));
      plaque?.setFinal(game);
    } catch (err) {
      console.warn('[fx] static board unavailable', err);
    }
    return;
  }

  const small = matchMedia('(max-width: 768px)').matches || matchMedia('(pointer: coarse)').matches;
  let active = null;
  if (mode !== '2d' && !small && hasWebGL2()) {
    try {
      active = await use3D();
    } catch (err) {
      console.warn('[fx] 3D unavailable, using 2D', err);
    }
  }
  if (!active) active = await use2D();

  player = createPlayer({
    onGame: (game) => plaque?.setGame(game),
    onMove: (game, move, total) => plaque?.setMove(game, move, total),
    onEnd: (game) => plaque?.setResult(game),
  });
  player.setBoard(active);
  player.run();
}

// Anything that goes wrong here must never affect the app.
start().catch((err) => console.warn('[fx] disabled', err));
