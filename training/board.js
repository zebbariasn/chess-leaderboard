// Lightweight DOM chessboard for the training puzzles. No dependencies: the caller
// (training.js) owns the rules (chess.js) and tells the board what is legal.
//
//   const board = createBoard(el, { canMove, targets, onMove });
//   board.setPosition(fen, { lastMove: ['e2', 'e4'] });
//   board.animateMove('e2', 'e4', fenAfter);   // slides the piece, then shows fenAfter
//
// canMove(square) → boolean   may the user pick up the piece on this square?
// targets(square) → string[]  legal destination squares for that piece
// onMove(from, to)            the user dropped/clicked a piece onto a legal square

const FILES = 'abcdefgh';
// U+FE0E keeps iOS/Android from drawing these as emoji (same trick as bg.js).
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const ANIMATION_MS = 220;

const squareName = (file, rank) => FILES[file] + (rank + 1);

// Piece placement from a FEN: { e4: { color: 'w', type: 'p' }, ... }
function parsePlacement(fen) {
  const placement = {};
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, i) => {
    const rank = 7 - i;
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
      } else {
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        placement[squareName(file, rank)] = { color, type: ch.toLowerCase() };
        file += 1;
      }
    }
  });
  return placement;
}

export function createBoard(root, { canMove = () => false, targets = () => [], onMove = () => {} } = {}) {
  root.classList.add('tb-board');
  root.setAttribute('role', 'grid');

  let orientation = 'white';
  let fen = '8/8/8/8/8/8/8/8 w - - 0 1';
  let lastMove = null;
  let selected = null;
  let hint = null;
  let wrong = null;
  let animating = false;
  const squares = {}; // name → element

  function build() {
    root.textContent = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const file = orientation === 'white' ? col : 7 - col;
        const rank = orientation === 'white' ? 7 - row : row;
        const name = squareName(file, rank);
        const el = document.createElement('div');
        el.className = `tb-sq ${(file + rank) % 2 ? 'tb-light' : 'tb-dark'}`;
        el.dataset.square = name;
        if (col === 0) el.dataset.rank = rank + 1;
        if (row === 7) el.dataset.file = FILES[file];
        squares[name] = el;
        root.appendChild(el);
      }
    }
  }

  function render() {
    const placement = parsePlacement(fen);
    const legal = selected ? new Set(targets(selected)) : new Set();
    for (const [name, el] of Object.entries(squares)) {
      el.textContent = '';
      el.classList.toggle('tb-last', Boolean(lastMove && lastMove.includes(name)));
      el.classList.toggle('tb-selected', name === selected);
      el.classList.toggle('tb-hint', name === hint);
      el.classList.toggle('tb-wrong', Boolean(wrong && wrong.includes(name)));
      el.classList.toggle('tb-target', legal.has(name));
      const piece = placement[name];
      el.classList.toggle('tb-capture', legal.has(name) && Boolean(piece));
      if (piece) {
        const span = document.createElement('span');
        span.className = `tb-piece tb-${piece.color}`;
        span.textContent = GLYPH[piece.type] + '︎';
        el.appendChild(span);
      }
    }
  }

  function select(name) {
    selected = name;
    render();
  }

  function tryMove(from, to) {
    if (!targets(from).includes(to)) return false;
    selected = null;
    hint = null;
    onMove(from, to);
    return true;
  }

  // ───────── Pointer input: click-to-move and drag ─────────

  let drag = null; // { from, piece, startX, startY, moved }

  root.addEventListener('pointerdown', (event) => {
    if (animating || event.button !== 0) return;
    const sq = event.target.closest('.tb-sq');
    if (!sq) return;
    const name = sq.dataset.square;

    // Second click on a legal target completes a click-move.
    if (selected && name !== selected && tryMove(selected, name)) return;

    if (!canMove(name)) {
      if (selected) select(null);
      return;
    }
    event.preventDefault();
    select(name);
    const piece = squares[name].querySelector('.tb-piece');
    if (!piece) return;
    drag = { from: name, piece, startX: event.clientX, startY: event.clientY, moved: false };
    try { root.setPointerCapture(event.pointerId); } catch { /* synthetic events have no real pointer */ }
  });

  root.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    drag.piece.classList.add('tb-dragging');
    drag.piece.style.transform = `translate(${dx}px, ${dy}px)`;
  });

  function endDrag(event) {
    if (!drag) return;
    const { from, piece, moved } = drag;
    drag = null;
    if (!moved) return; // plain click: keep the piece selected
    piece.style.visibility = 'hidden';
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest('.tb-sq');
    piece.style.visibility = '';
    piece.classList.remove('tb-dragging');
    piece.style.transform = '';
    if (under && under.dataset.square !== from && tryMove(from, under.dataset.square)) return;
    render(); // dropped somewhere illegal: snap back, keep it selected
  }

  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);

  // ───────── Public API ─────────

  build();
  render();

  return {
    setOrientation(color) {
      if (color === orientation) return;
      orientation = color;
      build();
      render();
    },
    setPosition(nextFen, { lastMove: move = null, wrong: wrongMove = null } = {}) {
      fen = nextFen;
      lastMove = move;
      wrong = wrongMove;
      selected = null;
      hint = null;
      render();
    },
    setHint(square) {
      hint = square;
      render();
    },
    // Slide the piece from → to, then show the position after the move.
    animateMove(from, to, nextFen, options = {}) {
      const piece = squares[from]?.querySelector('.tb-piece');
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!piece || reduce) {
        this.setPosition(nextFen, { lastMove: [from, to], ...options });
        return Promise.resolve();
      }
      animating = true;
      const a = squares[from].getBoundingClientRect();
      const b = squares[to].getBoundingClientRect();
      piece.classList.add('tb-moving');
      piece.style.transform = `translate(${b.left - a.left}px, ${b.top - a.top}px)`;
      return new Promise((resolve) => {
        setTimeout(() => {
          animating = false;
          this.setPosition(nextFen, { lastMove: [from, to], ...options });
          resolve();
        }, ANIMATION_MS);
      });
    },
  };
}
