// UI effects for the standings table. No three.js here: this module stays light.
import { animate } from 'animejs';

const START_RATING = 1200;
const lastRatings = new Map(); // player name -> last rendered rating
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const canTransition = () => !motionQuery.matches && typeof document.startViewTransition === 'function';

let getBackground = () => null;
let transitionHandled = false;
let ringLayer = null;

const tbody = () => document.getElementById('standings');
const dataRows = () => [...(tbody()?.querySelectorAll('tr') ?? [])].filter((tr) => !tr.querySelector('.empty'));

// ───────────── Standings reorder (View Transitions API) ─────────────

function sanitize(name) {
  return `fx-${String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'x'}`;
}

function nameRows() {
  const seen = new Map();
  dataRows().forEach((tr) => {
    const base = sanitize(tr.querySelector('.name')?.textContent ?? '');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    tr.style.viewTransitionName = n ? `${base}-${n}` : base;
  });
}

/** Runs after every standings render (inside the view transition when there is one). */
function afterRender() {
  nameRows();
  markPodium();
  animateRatings(tbody());
}

function onWillRender(event) {
  // app.js asks us to render. If we can animate the reorder, we take over.
  const render = event.detail?.render;
  if (!render || !canTransition() || dataRows().length === 0) return;
  event.preventDefault();
  transitionHandled = true;
  nameRows(); // names on the OLD rows so the browser can pair them with the new ones
  document.startViewTransition(() => { render(); afterRender(); });
}

function onRendered() {
  if (transitionHandled) { transitionHandled = false; return; }
  afterRender();
}

// ───────────── Rating count-up ─────────────

export function animateRatings(body) {
  if (!body) return;
  body.querySelectorAll('tr').forEach((tr) => {
    const name = tr.querySelector('.name')?.textContent;
    const cell = tr.querySelector('.rating');
    if (!name || !cell) return;
    const target = Number(cell.textContent);
    const from = lastRatings.get(name) ?? START_RATING;
    lastRatings.set(name, target);
    if (motionQuery.matches || from === target) return;
    const proxy = { v: from };
    cell.textContent = String(Math.round(from));
    animate(proxy, {
      v: target,
      duration: 1100,
      ease: 'outExpo',
      onUpdate: () => { cell.textContent = String(Math.round(proxy.v)); },
      onComplete: () => { cell.textContent = String(target); },
    });
  });
}

// ───────────── Podium rings ─────────────
// Table rows can't take a conic-gradient border, so decorative overlays are
// positioned over the top three rows (aria-hidden, pointer-events: none).

function markPodium() {
  const wrap = tbody()?.closest('.table-wrap');
  if (!wrap) return;
  if (!ringLayer || !wrap.contains(ringLayer)) {
    ringLayer = document.createElement('div');
    ringLayer.className = 'fx-podium-layer';
    ringLayer.setAttribute('aria-hidden', 'true');
    wrap.append(ringLayer);
  }
  placeRings();
}

function placeRings() {
  if (!ringLayer) return;
  const wrap = ringLayer.parentElement;
  const wrapRect = wrap.getBoundingClientRect();
  ringLayer.replaceChildren();
  dataRows().slice(0, 3).forEach((tr, i) => {
    const r = tr.getBoundingClientRect();
    const ring = document.createElement('div');
    ring.className = `fx-podium-ring r${i + 1}`;
    ring.style.cssText = `left:${r.left - wrapRect.left - wrap.clientLeft + wrap.scrollLeft}px;top:${r.top - wrapRect.top - wrap.clientTop + wrap.scrollTop}px;width:${r.width}px;height:${r.height}px`;
    ringLayer.append(ring);
  });
}

// ───────────── Celebration ─────────────

export async function celebrate() {
  getBackground()?.celebrate?.();
  if (motionQuery.matches) return;
  try {
    const { default: confetti } = await import('canvas-confetti');
    const colors = ['#d8b46a', '#f3d98b', '#fff1c1', '#b8893a'];
    confetti({ particleCount: 90, spread: 70, origin: { y: 0.7 }, colors, disableForReducedMotion: true });
    setTimeout(() => confetti({ particleCount: 60, angle: 60, spread: 55, origin: { x: 0, y: 0.8 }, colors, disableForReducedMotion: true }), 200);
    setTimeout(() => confetti({ particleCount: 60, angle: 120, spread: 55, origin: { x: 1, y: 0.8 }, colors, disableForReducedMotion: true }), 200);
  } catch { /* confetti is optional */ }
}

// ───────────── Mount ─────────────

/** @param {{ getBackground: () => any }} options */
export function mount(options) {
  getBackground = options.getBackground;
  window.addEventListener('fx:standings-will-render', onWillRender);
  window.addEventListener('fx:standings-rendered', onRendered);
  window.addEventListener('fx:match-confirmed', celebrate);
  window.addEventListener('resize', () => requestAnimationFrame(placeRings));
  // The first render may have happened before this module finished loading.
  if (dataRows().length) afterRender();
}
