// Animated background: an endless chessboard that drifts slowly, with pieces
// scattered on it that move by their own rules and capture each other.
(() => {
  const board = document.getElementById('board');
  // Only in performance mode; fancy mode uses fx/ instead.
  if (!board || document.documentElement.dataset.look !== 'performance') return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const random = (min, max) => min + Math.random() * (max - min);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  // ───────── Board drift ─────────

  const MAX_OFFSET = 200; // px; .board extends 260px past the viewport, so edges never show
  const MAX_TILT = 4;     // degrees

  function drift() {
    board.style.transitionDuration = `${random(10, 16)}s`;
    board.style.transform =
      `translate(${random(-MAX_OFFSET, MAX_OFFSET)}px, ${random(-MAX_OFFSET, MAX_OFFSET)}px) ` +
      `rotate(${random(-MAX_TILT, MAX_TILT)}deg)`;
  }

  // ───────── Pieces ─────────

  const SQUARE = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--square-size')) || 64;
  const DENSITY = 0.09;     // share of squares holding a piece
  const MOVE_EVERY = [450, 900]; // ms between moves (random within range)
  const SLIDE_RANGE = 4;    // how far rooks, bishops and queens travel at most

  // ︎ keeps iOS/Android from drawing these as emoji.
  const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  const WEIGHTS = ['p', 'p', 'p', 'p', 'n', 'n', 'b', 'b', 'r', 'r', 'q', 'k'];

  const DIAGONALS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const STRAIGHTS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];

  let cols = 0;
  let rows = 0;
  const pieces = new Map(); // "col,row" → piece

  const key = (c, r) => `${c},${r}`;
  const inside = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows;

  function place(piece) {
    piece.el.style.transform = `translate(${piece.col * SQUARE}px, ${piece.row * SQUARE}px)`;
  }

  function spawn(col, row) {
    const piece = { type: pick(WEIGHTS), color: Math.random() < 0.5 ? 'w' : 'b', col, row };
    piece.el = document.createElement('span');
    piece.el.className = `piece piece-${piece.color} entering`;
    piece.el.textContent = GLYPH[piece.type] + '︎';
    place(piece);
    board.appendChild(piece.el);
    pieces.set(key(col, row), piece);
    // Fade in on the next frame.
    requestAnimationFrame(() => requestAnimationFrame(() => piece.el.classList.remove('entering')));
    return piece;
  }

  function spawnRandom() {
    for (let tries = 0; tries < 50; tries++) {
      const c = Math.floor(Math.random() * cols);
      const r = Math.floor(Math.random() * rows);
      if (!pieces.has(key(c, r))) return spawn(c, r);
    }
    return null;
  }

  // Squares a piece can go to: empty squares, or one holding an enemy (a capture).
  function targets(piece) {
    const { col, row, color, type } = piece;
    const result = [];
    const canLand = (c, r) => {
      if (!inside(c, r)) return false;
      const other = pieces.get(key(c, r));
      return !other || other.color !== color;
    };

    const slide = (dirs, range) => {
      for (const [dc, dr] of dirs) {
        for (let step = 1; step <= range; step++) {
          const c = col + dc * step;
          const r = row + dr * step;
          if (!inside(c, r)) break;
          const other = pieces.get(key(c, r));
          if (other) {
            if (other.color !== color) result.push([c, r]);
            break; // blocked either way
          }
          result.push([c, r]);
        }
      }
    };

    if (type === 'n') {
      for (const [dc, dr] of KNIGHT) if (canLand(col + dc, row + dr)) result.push([col + dc, row + dr]);
    } else if (type === 'b') {
      slide(DIAGONALS, SLIDE_RANGE);
    } else if (type === 'r') {
      slide(STRAIGHTS, SLIDE_RANGE);
    } else if (type === 'q') {
      slide([...DIAGONALS, ...STRAIGHTS], SLIDE_RANGE);
    } else if (type === 'k') {
      slide([...DIAGONALS, ...STRAIGHTS], 1);
    } else if (type === 'p') {
      const forward = color === 'w' ? -1 : 1; // white pawns go up the screen
      if (inside(col, row + forward) && !pieces.has(key(col, row + forward))) result.push([col, row + forward]);
      for (const dc of [-1, 1]) {
        const other = pieces.get(key(col + dc, row + forward));
        if (other && other.color !== color) result.push([col + dc, row + forward]);
      }
    }
    return result;
  }

  function capture(victim) {
    pieces.delete(key(victim.col, victim.row));
    victim.el.classList.add('captured');
    setTimeout(() => victim.el.remove(), 600);
    // Keep the population steady: a new piece shows up somewhere else.
    setTimeout(spawnRandom, random(1500, 4000));
  }

  function step() {
    const all = [...pieces.values()];
    // Try a few pieces until one has somewhere to go.
    for (let tries = 0; tries < 12 && all.length; tries++) {
      const piece = pick(all);
      const moves = targets(piece);
      if (!moves.length) continue;

      // Prefer captures now and then, so the board stays lively.
      const captures = moves.filter(([c, r]) => pieces.has(key(c, r)));
      const [c, r] = captures.length && Math.random() < 0.6 ? pick(captures) : pick(moves);

      const victim = pieces.get(key(c, r));
      if (victim) capture(victim);

      pieces.delete(key(piece.col, piece.row));
      piece.col = c;
      piece.row = r;
      pieces.set(key(c, r), piece);
      place(piece);

      // A pawn that runs off its edge is promoted to a queen.
      if (piece.type === 'p' && (r === 0 || r === rows - 1)) {
        piece.type = 'q';
        setTimeout(() => { piece.el.textContent = GLYPH.q + '︎'; }, 500);
      }
      break;
    }
  }

  function setup() {
    for (const piece of pieces.values()) piece.el.remove();
    pieces.clear();
    cols = Math.ceil(board.offsetWidth / SQUARE);
    rows = Math.ceil(board.offsetHeight / SQUARE);
    const count = Math.round(cols * rows * DENSITY);
    for (let i = 0; i < count; i++) spawnRandom();
  }

  // ───────── Start ─────────

  setup();
  if (reduceMotion) return; // pieces stay still and the board doesn't drift

  board.addEventListener('transitionend', (event) => {
    // Piece transitions bubble up here too; only the board's own one restarts the drift.
    if (event.target === board && event.propertyName === 'transform') drift();
  });
  requestAnimationFrame(() => requestAnimationFrame(drift));

  (function loop() {
    // Save CPU while the tab is in the background.
    if (!document.hidden) step();
    setTimeout(loop, random(...MOVE_EVERY));
  })();

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(setup, 300);
  });
})();
