// "Tournament plaque" under the board (#fx-caption). The DOM is built once; each move only updates text nodes.
// All text goes through textContent, so nothing is ever parsed as HTML.

const WHITE_FIG = { K: '\u2654', Q: '\u2655', R: '\u2656', B: '\u2657', N: '\u2658' };
const BLACK_FIG = { K: '\u265A', Q: '\u265B', R: '\u265C', B: '\u265D', N: '\u265E' };

/** SAN -> figurine notation: "Bxe7#" -> "♗xe7#" (Black: "♝xe7#"). Pawn moves and castling are kept; "=Q" becomes "=♕". */
export function figurine(san, color) {
  const set = color === 'b' ? BLACK_FIG : WHITE_FIG;
  return san.replace(/^[KQRBN]/, (p) => set[p]).replace(/=([QRBN])/, (_, p) => `=${set[p]}`);
}

const RESULTS = { '1-0': 'Ganan las blancas', '0-1': 'Ganan las negras', '1/2-1/2': 'Tablas' };

function el(tag, className, parent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  parent?.append(node);
  return node;
}

export function createPlaque(root) {
  root.textContent = '';
  const plaque = el('div', 'pl', root);
  const names = el('div', 'pl-names', plaque);
  const white = el('span', 'pl-player', names);
  el('span', 'pl-sep', names).textContent = '\u00B7';
  const black = el('span', 'pl-player', names);
  const meta = el('div', 'pl-meta', plaque);
  const line = el('div', 'pl-move', plaque);
  const num = el('span', 'pl-num', line);
  const chip = el('span', 'pl-chip', line);
  const san = el('span', 'pl-san', chip);
  const note = el('span', 'pl-note', chip);
  const flag = el('span', 'pl-flag', line);
  const bar = el('div', 'pl-bar', plaque);
  const fill = el('i', '', bar);

  const progress = (ply, total) => { fill.style.transform = `scaleX(${total ? ply / total : 0})`; };

  function setGame(game) {
    plaque.classList.add('is-ready');
    white.textContent = game.white;
    black.textContent = game.black;
    meta.textContent = `${game.city} ${game.year} \u00B7 ${game.nickname}`;
    num.textContent = '';
    san.textContent = 'Posición inicial';
    note.textContent = '';
    flag.textContent = '';
    flag.className = 'pl-flag';
    chip.className = 'pl-chip is-idle';
    progress(0, 1);
  }

  function setMove(game, move, total) {
    if (!white.textContent) setGame(game); // plaque created mid-game
    num.textContent = `${move.number}${move.color === 'w' ? '.' : '\u2026'}`;
    san.textContent = figurine(move.san, move.color);
    note.textContent = move.note ?? '';
    const mate = move.san.endsWith('#');
    const check = move.san.endsWith('+');
    flag.textContent = mate ? 'Jaque mate' : check ? 'Jaque' : '';
    flag.className = `pl-flag${mate ? ' is-mate' : check ? ' is-check' : ''}`;
    chip.className = `pl-chip${move.note === '!!' ? ' is-brilliant' : ''}${check ? ' is-check' : ''}${mate ? ' is-mate' : ''}`;
    progress(move.ply, total);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      chip.animate(
        [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: 320, easing: 'ease-out' },
      );
    }
  }

  /** End-of-game pause: keeps the last move and shows the result. */
  function setResult(game) {
    const text = RESULTS[game.result];
    if (!text) return;
    flag.textContent = `${text} \u00B7 ${game.result.replace('1/2-1/2', '\u00BD\u2013\u00BD').replace('-', '\u2013')}`;
    flag.className = 'pl-flag is-result';
  }

  /** Static tier (reduced motion): the game and its final position, no motion. */
  function setFinal(game) {
    setGame(game);
    san.textContent = 'Posición final';
    chip.className = 'pl-chip is-idle';
    progress(1, 1);
    setResult(game);
  }

  return { setGame, setMove, setResult, setFinal };
}
