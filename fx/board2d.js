// 2D tier: an 8x8 board in CSS 3D perspective, large and dim, fixed behind the content.
// Pieces are Unicode glyphs; anime.js drives the motion.
import { animate, stagger, svg } from 'animejs';

// White = outlined glyphs, black = filled glyphs. \uFE0E forces text (not emoji) rendering.
const GLYPHS = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙\uFE0E' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟\uFE0E' },
};

const FILES = 'abcdefgh';
const col = (sq) => FILES.indexOf(sq[0]);
const row = (sq) => 8 - Number(sq[1]); // 0 = rank 8 (top of the board)
const SVG_NS = 'http://www.w3.org/2000/svg';

/** @param {{ static?: boolean }} options  static: no motion at all (reduced-motion tier). */
export function createBoard2D({ static: isStatic = false } = {}) {
  const root = document.createElement('div');
  root.id = 'fx-bg';
  root.className = 'fx-b2d';
  root.setAttribute('aria-hidden', 'true');
  if (isStatic) root.classList.add('is-static');

  const plane = document.createElement('div');
  plane.className = 'fx-b2d-plane';

  const squaresEl = document.createElement('div');
  squaresEl.className = 'fx-b2d-squares';
  const glows = [];
  const squareEls = new Map();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = document.createElement('div');
      sq.className = `sq ${(r + c) % 2 === 0 ? 'light' : 'dark'}`;
      const glow = document.createElement('i');
      sq.append(glow);
      squaresEl.append(sq);
      glows.push(glow);
      squareEls.set(`${FILES[c]}${8 - r}`, sq);
    }
  }

  const piecesEl = document.createElement('div');
  piecesEl.className = 'fx-b2d-pieces';

  const arrow = document.createElementNS(SVG_NS, 'svg');
  arrow.setAttribute('viewBox', '0 0 8 8');
  arrow.setAttribute('class', 'fx-b2d-arrow');

  plane.append(squaresEl, piecesEl, arrow);
  root.append(plane);
  document.body.prepend(root);

  /** square -> piece element */
  const pieces = new Map();

  const place = (el, sq) => {
    el.style.setProperty('--x', col(sq));
    el.style.setProperty('--y', row(sq));
  };

  function makePiece(sq, type, color) {
    const el = document.createElement('div');
    el.className = `p ${color === 'w' ? 'white' : 'black'}`;
    const glyph = document.createElement('span');
    glyph.className = 'g';
    glyph.textContent = GLYPHS[color][type];
    el.append(glyph);
    place(el, sq);
    piecesEl.append(el);
    pieces.set(sq, el);
    return el;
  }

  function highlight(...squares) {
    squareEls.forEach((el) => el.classList.remove('hl'));
    squares.forEach((s) => squareEls.get(s)?.classList.add('hl'));
  }

  function drawArrow(from, to) {
    arrow.replaceChildren();
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', col(from) + 0.5);
    line.setAttribute('y1', row(from) + 0.5);
    line.setAttribute('x2', col(to) + 0.5);
    line.setAttribute('y2', row(to) + 0.5);
    arrow.append(line);
    arrow.style.opacity = '1';
    try {
      const [drawable] = svg.createDrawable(line);
      animate(drawable, { draw: ['0 0', '0 1'], duration: 650, ease: 'outQuad' });
    } catch { /* arrow simply appears without the draw-on effect */ }
    animate(arrow, { opacity: 0, delay: 1500, duration: 800, ease: 'linear' });
  }

  /** Moves one piece along an arc (lift = height of the jump, 0..1). */
  function travel(el, from, to, lift, duration) {
    return new Promise((resolve) => {
      const proxy = { t: 0 };
      const x0 = col(from); const y0 = row(from);
      const dx = col(to) - x0; const dy = row(to) - y0;
      animate(proxy, {
        t: 1,
        duration,
        ease: 'inOutSine',
        onUpdate: () => {
          el.style.setProperty('--x', x0 + dx * proxy.t);
          el.style.setProperty('--y', y0 + dy * proxy.t);
          el.style.setProperty('--lift', Math.sin(Math.PI * proxy.t) * lift);
        },
        onComplete: () => { el.style.setProperty('--lift', 0); place(el, to); resolve(); },
      });
    });
  }

  return {
    kind: '2d',

    setPieces(list) {
      pieces.forEach((el) => el.remove());
      pieces.clear();
      list.forEach((p) => makePiece(p.square, p.type, p.color));
      highlight();
      arrow.replaceChildren();
    },

    async move(m) {
      if (isStatic) return;
      const mover = pieces.get(m.from);
      if (!mover) return;
      pieces.delete(m.from);
      highlight(m.from, m.to);
      drawArrow(m.from, m.to);

      const victimSq = m.enPassantSquare ?? m.to;
      const victim = m.captured ? pieces.get(victimSq) : null;
      if (victim) {
        pieces.delete(victimSq);
        animate(victim.firstChild, {
          opacity: 0, duration: 600, delay: 450, ease: 'outQuad', onComplete: () => victim.remove(),
        });
      }

      const jobs = [travel(mover, m.from, m.to, m.piece === 'n' ? 1 : 0.5, 850)];
      if (m.castlingRookFrom) {
        const rook = pieces.get(m.castlingRookFrom);
        pieces.delete(m.castlingRookFrom);
        if (rook) { pieces.set(m.castlingRookTo, rook); jobs.push(travel(rook, m.castlingRookFrom, m.castlingRookTo, 0.3, 850)); }
      }
      pieces.set(m.to, mover);
      await Promise.all(jobs);

      if (m.promotion) mover.firstChild.textContent = GLYPHS[m.color][m.promotion];
    },

    /** Square wave from a square index (0 = a8 … 63 = h1) or 'center'. */
    ripple(from = 'center') {
      if (isStatic) return;
      animate(glows, {
        opacity: [0, 0.8, 0],
        duration: 900,
        ease: 'outQuad',
        delay: stagger(55, { grid: [8, 8], from }),
      });
    },

    celebrate() { this.ripple('center'); },

    dispose() { root.remove(); pieces.clear(); },
  };
}
