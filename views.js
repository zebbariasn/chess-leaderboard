// Section tabs: Leaderboard | Play | Training | Admin (admins only, see admin/admin.js).
// Each <section data-in="..."> belongs to one view; style.css hides the others based on <main data-view>.
// Play holds "Waiting on you", "Upcoming games", "Challenge someone" and "Report a game" (all rendered by app.js)
// and shows a badge with what is waiting on you.
const VIEWS = ['leaderboard', 'play', 'training', 'admin'];
const $ = (id) => document.getElementById(id);
const main = document.querySelector('main');

// Known only after app.js loaded the signed-in player (app:refreshed); false until then.
const isAdmin = () => Boolean(window.chessApp?.me?.is_admin);

function setView(view) {
  if (!VIEWS.includes(view) || (view === 'admin' && !isAdmin())) view = 'leaderboard';
  main.dataset.view = view;
  for (const tab of document.querySelectorAll('[data-view-tab]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.viewTab === view));
  }
  try { sessionStorage.setItem('view', view); } catch { /* private mode */ }
}

document.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-view-tab]');
  if (tab) setView(tab.dataset.viewTab);
});

// Badge with the items waiting on you, and an empty state when there's nothing.
function updatePlayTab() {
  const pending = $('pending-section');
  const upcoming = $('upcoming-section');
  const waiting = pending.hidden ? 0 : $('pending').querySelectorAll(':scope > li').length;
  const badge = $('inbox-badge');
  badge.hidden = waiting === 0;
  badge.textContent = String(waiting);

  const signedIn = !$('account').hidden;
  $('inbox-empty').hidden = !pending.hidden || !upcoming.hidden;
  $('inbox-empty-text').textContent = signedIn
    ? 'No tienes nada pendiente por ahora.'
    : 'Inicia sesión para desafiar a alguien, informar partidas y ver lo que tienes pendiente.';
}

const observer = new MutationObserver(updatePlayTab);
for (const id of ['pending-section', 'upcoming-section', 'account']) {
  observer.observe($(id), { attributes: true, attributeFilter: ['hidden'] });
}
observer.observe($('pending'), { childList: true });

let initial = 'leaderboard';
try { initial = sessionStorage.getItem('view') || initial; } catch { /* private mode */ }
setView(initial);
updatePlayTab();

// Admin tab: shown only to admins. A reload on the Admin view returns there once the player is
// known; losing the role (or signing out) moves away from it.
let restoreAdmin = initial === 'admin';
window.addEventListener('app:refreshed', () => {
  const admin = isAdmin();
  $('admin-tab').hidden = !admin;
  if (admin && restoreAdmin) setView('admin');
  else if (!admin && main.dataset.view === 'admin') setView('leaderboard');
  restoreAdmin = false;
});
