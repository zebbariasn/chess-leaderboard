import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

const START_RATING = 1200;
const K_FACTOR = 32;
const RECENT_GAMES = 20;
const ALLOWED_DOMAIN = '@ccs.cl';

// Score for [white, black] per result notation.
const SCORES = {
  '1-0': [1, 0],
  '0-1': [0, 1],
  '1/2-1/2': [0.5, 0.5],
};

// Invite and password-reset links land here with `type` in the URL hash.
// Read it before the Supabase client consumes and clears the hash.
const LINK_TYPE = new URLSearchParams(window.location.hash.slice(1)).get('type');

// Implicit flow so invite/reset links work even if opened in another browser or device.
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { flowType: 'implicit' },
});

const $ = (id) => document.getElementById(id);

const state = {
  session: null,
  players: [],
  me: null,
  // 'invite' | 'recovery' | null: the user must choose a password before continuing.
  passwordSetup: LINK_TYPE === 'invite' || LINK_TYPE === 'recovery' ? LINK_TYPE : null,
};

// ───────────────────────────── Helpers ─────────────────────────────

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function showBanner(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function playerName(id) {
  return state.players.find((p) => p.id === id)?.display_name ?? 'Unknown';
}

// ───────────────────────────── Elo ─────────────────────────────

function expectedScore(rating, opponentRating) {
  return 1 / (1 + 10 ** ((opponentRating - rating) / 400));
}

// `matches` must already be in chronological order.
function computeLeaderboard(matches) {
  const players = new Map();
  const playerFor = (name) => {
    if (!players.has(name)) {
      players.set(name, { name, rating: START_RATING, wins: 0, draws: 0, losses: 0 });
    }
    return players.get(name);
  };

  const games = matches.map((match) => {
    const white = playerFor(match.white);
    const black = playerFor(match.black);
    const [whiteScore, blackScore] = SCORES[match.result];

    const whiteDelta = K_FACTOR * (whiteScore - expectedScore(white.rating, black.rating));
    const blackDelta = K_FACTOR * (blackScore - expectedScore(black.rating, white.rating));
    white.rating += whiteDelta;
    black.rating += blackDelta;

    for (const [player, score] of [[white, whiteScore], [black, blackScore]]) {
      if (score === 1) player.wins++;
      else if (score === 0) player.losses++;
      else player.draws++;
    }

    return { ...match, whiteDelta, blackDelta };
  });

  const standings = [...players.values()].sort((a, b) => b.rating - a.rating);
  return { standings, games };
}

// ───────────────────────────── Rendering ─────────────────────────────

const RESULT_LABEL = { '1-0': '1 – 0', '0-1': '0 – 1', '1/2-1/2': '½ – ½' };

function formatDelta(delta) {
  const rounded = Math.round(delta);
  const cls = rounded > 0 ? 'up' : rounded < 0 ? 'down' : '';
  return `<span class="delta ${cls}">${rounded > 0 ? '+' : ''}${rounded}</span>`;
}

function renderStandings(standings) {
  if (standings.length === 0) {
    $('standings').innerHTML = '<tr><td colspan="8" class="empty">No games yet. Go play!</td></tr>';
    return;
  }
  const medals = ['🥇', '🥈', '🥉'];
  $('standings').innerHTML = standings.map((p, i) => {
    const played = p.wins + p.draws + p.losses;
    const winPct = Math.round((p.wins / played) * 100);
    const isMe = state.me && p.name === state.me.display_name;
    return `<tr class="${isMe ? 'me' : ''}">
      <td>${medals[i] ?? i + 1}</td>
      <td class="left name">${escapeHtml(p.name)}</td>
      <td class="rating">${Math.round(p.rating)}</td>
      <td>${played}</td>
      <td>${p.wins}</td>
      <td>${p.draws}</td>
      <td>${p.losses}</td>
      <td>${winPct}%</td>
    </tr>`;
  }).join('');
}

function renderGames(games) {
  const recent = games.slice(-RECENT_GAMES).reverse();
  if (recent.length === 0) {
    $('games').innerHTML = '<li class="empty">Nothing here yet.</li>';
    return;
  }
  $('games').innerHTML = recent.map((g) => `<li>
    <span class="date">${escapeHtml(g.played_on)}</span>
    <span class="player white-side">♔ ${escapeHtml(g.white)} ${formatDelta(g.whiteDelta)}</span>
    <span class="result">${RESULT_LABEL[g.result]}</span>
    <span class="player">♚ ${escapeHtml(g.black)} ${formatDelta(g.blackDelta)}</span>
  </li>`).join('');
}

function renderSummary(standings, games) {
  if (games.length === 0) {
    $('summary').textContent = 'No games recorded yet.';
    return;
  }
  const last = games[games.length - 1].played_on;
  $('summary').textContent = `${games.length} games · ${standings.length} players · last game ${last}`;
}

// Describes a game from the signed-in player's point of view.
function describeForMe(match) {
  const iAmWhite = match.white_id === state.me.id;
  const opponent = playerName(iAmWhite ? match.black_id : match.white_id);
  const [whiteScore] = SCORES[match.result];
  const myScore = iAmWhite ? whiteScore : 1 - whiteScore;
  const outcome = myScore === 1 ? 'you won' : myScore === 0 ? 'you lost' : 'draw';
  return { opponent, outcome, color: iAmWhite ? 'white' : 'black' };
}

function renderPending(pending) {
  $('pending-section').hidden = pending.length === 0;
  $('pending').innerHTML = pending.map((m) => {
    const { opponent, outcome, color } = describeForMe(m);
    const reportedByMe = m.reported_by === state.me.id;
    const text = reportedByMe
      ? `You reported vs <b>${escapeHtml(opponent)}</b> (you played ${color}): ${outcome}. Waiting for them to confirm.`
      : `<b>${escapeHtml(opponent)}</b> reported a game vs you (you played ${color}): ${outcome}.`;
    const actions = reportedByMe
      ? `<button data-action="cancel" data-id="${m.id}" class="secondary">Cancel</button>`
      : `<button data-action="confirm" data-id="${m.id}">Confirm</button>
         <button data-action="reject" data-id="${m.id}" class="secondary">Reject</button>`;
    return `<li class="pending-item">
      <span><span class="date">${escapeHtml(m.played_on)}</span> ${text}</span>
      <span class="actions">${actions}</span>
    </li>`;
  }).join('');
}

function renderOpponents() {
  const options = state.players
    .filter((p) => p.user_id && p.id !== state.me?.id)
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
    .map((p) => `<option value="${p.id}">${escapeHtml(p.display_name)}</option>`);
  $('report-opponent').innerHTML = options.length
    ? '<option value="" disabled selected>Choose…</option>' + options.join('')
    : '<option value="" disabled selected>Nobody else has signed up yet</option>';
}

const USER_ICON = $('user-avatar').innerHTML;

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

function renderAuth() {
  const signedIn = Boolean(state.session);
  const name = state.me?.display_name ?? state.session?.user.email ?? '';

  const settingPassword = signedIn && Boolean(state.passwordSetup);

  $('sign-in-form').hidden = signedIn;
  $('account').hidden = !signedIn;
  $('report-section').hidden = !signedIn || !state.me || settingPassword;
  if (!signedIn) $('pending-section').hidden = true;

  $('set-password-section').hidden = !settingPassword;
  if (settingPassword) {
    const isInvite = state.passwordSetup === 'invite';
    $('set-password-title').textContent = isInvite ? 'Welcome! Choose your name and password' : 'Choose a new password';
    $('set-name-label').hidden = !isInvite;
    $('set-name').required = isInvite;
    if (isInvite && !$('set-name').value) $('set-name').value = state.me?.display_name ?? '';
  }

  $('user-label').textContent = signedIn ? name : 'Sign in';
  $('user-avatar').classList.toggle('signed-in', signedIn);
  if (signedIn) $('user-avatar').textContent = initials(name);
  else $('user-avatar').innerHTML = USER_ICON;

  $('account-name').textContent = name;
  $('account-email').textContent = state.session?.user.email ?? '';
}

function setPanelOpen(open) {
  $('user-panel').hidden = !open;
  $('user-button').setAttribute('aria-expanded', String(open));
  if (open && !state.session) $('sign-in-email').focus();
}

// ───────────────────────────── Data ─────────────────────────────

async function loadPlayers() {
  const { data, error } = await supabase.from('players').select('id, user_id, display_name');
  if (error) throw error;
  state.players = data;
  state.me = state.session
    ? data.find((p) => p.user_id === state.session.user.id) ?? null
    : null;
}

async function loadLeaderboard() {
  const { data, error } = await supabase
    .from('ranked_matches')
    .select('played_on, created_at, result, white, black')
    .order('played_on')
    .order('created_at');
  if (error) throw error;

  const { standings, games } = computeLeaderboard(data);
  renderSummary(standings, games);
  renderStandings(standings);
  renderGames(games);
}

async function loadPending() {
  if (!state.me) return renderPending([]);
  const cutoff = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from('matches')
    .select('id, played_on, white_id, black_id, result, reported_by, created_at')
    .eq('status', 'pending')
    .gt('created_at', cutoff)
    .or(`white_id.eq.${state.me.id},black_id.eq.${state.me.id}`)
    .order('created_at', { ascending: false });
  if (error) throw error;
  renderPending(data);
}

async function refresh() {
  try {
    showBanner('error', '');
    await loadPlayers();
    renderAuth();
    renderOpponents();
    await Promise.all([loadLeaderboard(), loadPending()]);
  } catch (err) {
    showBanner('error', `Could not load data: ${err.message}`);
  }
}

// ───────────────────────────── Actions ─────────────────────────────

$('sign-in-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('sign-in-email').value.trim().toLowerCase();

  if (!email.endsWith(ALLOWED_DOMAIN)) {
    showBanner('error', `Only ${ALLOWED_DOMAIN} emails can sign in.`);
    return;
  }

  const button = event.submitter;
  button.disabled = true;
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password: $('sign-in-password').value,
  });
  button.disabled = false;

  if (error) {
    showBanner('error', error.message === 'Invalid login credentials'
      ? 'Wrong email or password.'
      : `Could not sign in: ${error.message}`);
    return;
  }
  showBanner('error', '');
  showBanner('notice', '');
  event.target.reset();
  setPanelOpen(false);
});

$('forgot-password').addEventListener('click', async () => {
  const email = $('sign-in-email').value.trim().toLowerCase();
  if (!email.endsWith(ALLOWED_DOMAIN)) {
    showBanner('error', `Type your ${ALLOWED_DOMAIN} email first, then click "Forgot your password?".`);
    $('sign-in-email').focus();
    return;
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin,
  });
  if (error) {
    showBanner('error', `Could not send the reset email: ${error.message}`);
    return;
  }
  showBanner('error', '');
  showBanner('notice', `If ${email} has an account, a password reset link is on its way.`);
  setPanelOpen(false);
});

$('set-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('set-password').value;
  if (password !== $('set-password-repeat').value) {
    showBanner('error', 'Passwords do not match.');
    return;
  }

  const button = event.submitter;
  button.disabled = true;
  try {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;

    if (state.passwordSetup === 'invite') {
      const { error: nameError } = await supabase.rpc('set_my_display_name', {
        p_name: $('set-name').value,
      });
      if (nameError) throw nameError;
    }
  } catch (err) {
    showBanner('error', err.message);
    return;
  } finally {
    button.disabled = false;
  }

  state.passwordSetup = null;
  event.target.reset();
  showBanner('error', '');
  showBanner('notice', 'All set. Next time, sign in with your email and password.');
  await refresh();
});

$('sign-out').addEventListener('click', () => {
  setPanelOpen(false);
  supabase.auth.signOut();
});

$('user-button').addEventListener('click', () => setPanelOpen($('user-panel').hidden));

// Close the menu when clicking outside it or pressing Escape.
document.addEventListener('click', (event) => {
  if (!event.target.closest('.user-menu')) setPanelOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setPanelOpen(false);
});

$('report-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const color = $('report-color').value;
  const outcome = $('report-outcome').value;
  const whiteWon = (color === 'white') === (outcome === 'win');
  const result = outcome === 'draw' ? '1/2-1/2' : whiteWon ? '1-0' : '0-1';

  const button = event.submitter;
  button.disabled = true;
  const { error } = await supabase.rpc('report_match', {
    p_opponent_id: $('report-opponent').value,
    p_my_color: color,
    p_result: result,
    p_played_on: $('report-date').value,
  });
  button.disabled = false;

  if (error) {
    showBanner('error', error.message);
    return;
  }
  showBanner('notice', 'Game reported. It counts once your opponent confirms (or after 48 hours).');
  event.target.reset();
  $('report-date').value = today();
  await refresh();
});

$('pending').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const id = Number(button.dataset.id);
  const { action } = button.dataset;

  button.disabled = true;
  const { error } = action === 'cancel'
    ? await supabase.rpc('cancel_match', { p_match_id: id })
    : await supabase.rpc('respond_match', { p_match_id: id, p_accept: action === 'confirm' });

  if (error) {
    button.disabled = false;
    showBanner('error', error.message);
    return;
  }
  showBanner('notice', {
    confirm: 'Game confirmed.',
    reject: 'Game rejected.',
    cancel: 'Game cancelled.',
  }[action]);
  await refresh();
});

// ───────────────────────────── Start ─────────────────────────────

$('report-date').value = today();
$('report-date').max = today();

// Fires once on load (INITIAL_SESSION) and again on sign-in / sign-out.
supabase.auth.onAuthStateChange((event, session) => {
  state.session = session;
  if (event === 'PASSWORD_RECOVERY') state.passwordSetup = 'recovery';
  if (event === 'SIGNED_OUT') state.passwordSetup = null;
  // Defer: Supabase recommends not awaiting other calls inside this callback.
  setTimeout(refresh, 0);
});
