// Split layout shared by the 2D and 3D boards: content column on one side, board on the other.
// The side lives in ONE place: <html data-board-side="right|left">, set by initBoardSide().
// CSS (fx.css) and the 3D camera (board3d.js) both read it. See docs/fx.md.

/** Default side of the board. Override with ?board=left|right. */
export const BOARD_SIDE = 'right';

/** Must match the `min-width` of the split media query in fx/fx.css. */
export const SPLIT_QUERY = '(min-width: 1280px)';

export function initBoardSide() {
  const asked = new URLSearchParams(location.search).get('board');
  const side = asked === 'left' || asked === 'right' ? asked : BOARD_SIDE;
  document.documentElement.dataset.boardSide = side;
  return side;
}

/**
 * Free region (viewport px) where the board must be centered.
 * @returns {{ split: boolean, centerX: number, width: number, side: string }}
 */
export function freeRegion() {
  const side = document.documentElement.dataset.boardSide === 'left' ? 'left' : 'right';
  const split = matchMedia(SPLIT_QUERY).matches;
  const full = innerWidth;
  const main = document.querySelector('main');
  if (!split || !main) return { split: false, centerX: full / 2, width: full, side };
  const rect = main.getBoundingClientRect();
  const [from, to] = side === 'right' ? [rect.right, full] : [0, rect.left];
  return { split: true, centerX: (from + to) / 2, width: Math.max(1, to - from), side };
}
