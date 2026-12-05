// Info tooltip behaviour (Elo explainer). Independent of fx/: works with ?fx=off.
// Opens on hover, keyboard focus and tap; closes on Escape, mouse leave, blur or an outside tap.
for (const root of document.querySelectorAll('.info')) {
  const button = root.querySelector('.info-btn');
  const tip = root.querySelector('.info-tip');
  if (!button || !tip) continue;

  const state = { hover: false, focus: false, suppressed: false };

  const render = () => {
    const open = (state.hover || state.focus) && !state.suppressed;
    if (open) {
      // Point the arrow at the button, whatever the tooltip's horizontal offset.
      const b = button.getBoundingClientRect();
      const t = tip.getBoundingClientRect();
      const x = b.left + b.width / 2 - t.left;
      tip.style.setProperty('--arrow-x', `${Math.max(14, Math.min(x, t.width - 14))}px`);
      root.setAttribute('data-open', '');
    } else {
      root.removeAttribute('data-open');
    }
  };

  root.addEventListener('mouseenter', () => { state.hover = true; render(); });
  root.addEventListener('mouseleave', () => { state.hover = false; state.suppressed = false; render(); });
  button.addEventListener('focus', () => { state.focus = true; render(); });
  button.addEventListener('blur', () => { state.focus = false; state.suppressed = false; render(); });
  // iOS Safari does not focus buttons on tap: click opens it explicitly.
  button.addEventListener('click', () => { state.focus = true; state.suppressed = false; render(); });
  document.addEventListener('pointerdown', (e) => {
    if (root.contains(e.target)) return;
    state.hover = false; state.focus = false; state.suppressed = false; render();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !root.hasAttribute('data-open')) return;
    state.suppressed = true; render();
  });
  window.addEventListener('resize', render);
}
