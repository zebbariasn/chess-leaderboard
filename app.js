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
window.chessSupabase = supabase; // shared with training/training.js (one auth session)

const $ = (id) => document.getElementById(id);

const state = {
  session: null,
  players: [],
  me: null,
  // 'invite' | 'recovery' | null: the user must choose a password before continuing.
  passwordSetup: LINK_TYPE === 'invite' || LINK_TYPE === 'recovery' ? LINK_TYPE : null,
  // Which form the signed-out user menu shows: 'sign-in' | 'sign-up'.
  authMode: 'sign-in',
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

// Inline feedback under a form; `kind` is 'notice' or 'error', empty message hides it.
function showInline(id, kind, message) {
  const node = $(id);
  node.textContent = message;
  node.className = `banner small ${kind}`;
  node.hidden = !message;
}

function playerName(id) {
  return state.players.find((p) => p.id === id)?.display_name ?? 'Desconocido';
}

const COLOR_LABEL = { white: 'blancas', black: 'negras' };

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// Spanish text for the English messages that Postgres functions (supabase/migrations) and
// Supabase Auth return. Anything not listed falls back to the original text.
const ERROR_MESSAGES = {
  // Auth
  'Invalid login credentials': 'Correo o contraseña incorrectos.',
  'Email not confirmed': 'Aún no confirmas tu correo. Abre el enlace que te enviamos.',
  'User already registered': 'Ya existe una cuenta con ese correo.',
  'Signup requires a valid password': 'Ingresa una contraseña válida.',
  'New password should be different from the old password.': 'La nueva contraseña debe ser distinta de la anterior.',
  'Auth session missing!': 'Tu sesión expiró. Inicia sesión de nuevo.',
  'Email rate limit exceeded': 'Se enviaron demasiados correos. Intenta de nuevo más tarde.',
  'Database error saving new user': 'No se pudo crear la cuenta. Usa un correo @ccs.cl.',
  // Accounts and display name
  'Only @ccs.cl email addresses can sign up': 'Solo los correos @ccs.cl pueden crear una cuenta.',
  'You must be signed in': 'Debes iniciar sesión.',
  'Name must be between 2 and 30 characters': 'El nombre debe tener entre 2 y 30 caracteres.',
  'That name is already taken': 'Ese nombre ya está en uso.',
  // Games
  'You must be signed in to report a game': 'Debes iniciar sesión para informar una partida.',
  'You cannot play against yourself': 'No puedes jugar contra ti mismo.',
  'Your opponent has not signed up yet': 'Tu oponente aún no tiene cuenta.',
  'Color must be white or black': 'El color debe ser blancas o negras.',
  'The game date cannot be in the future': 'La fecha de la partida no puede ser futura.',
  'Game not found': 'No se encontró la partida.',
  'Only the opponent can confirm or reject this game': 'Solo el oponente puede confirmar o rechazar esta partida.',
  'This game is no longer pending': 'Esta partida ya no está pendiente.',
  'Only the reporter can cancel a pending game': 'Solo quien informó la partida puede cancelarla mientras está pendiente.',
  // Challenges
  'You must be signed in to challenge someone': 'Debes iniciar sesión para desafiar a alguien.',
  'You cannot challenge yourself': 'No puedes desafiarte a ti mismo.',
  'Color must be white, black or random': 'El color debe ser blancas, negras o al azar.',
  'The game time must be in the future': 'La hora de la partida debe ser futura.',
  'Challenge not found': 'No se encontró el desafío.',
  'Only the challenged player can respond': 'Solo el jugador desafiado puede responder.',
  'This challenge is no longer open': 'Este desafío ya no está abierto.',
  'This challenge cannot be cancelled': 'Este desafío no se puede cancelar.',
  'Only the players of this challenge can report its result': 'Solo los jugadores de este desafío pueden informar su resultado.',
  'This challenge can no longer be reported': 'Ya no se puede informar el resultado de este desafío.',
  // Report guard (supabase/migrations/20261216000000_report_guard.sql)
  'You already reported this game': 'Ya informaste esta partida hace un momento. Revisa "Esperando tu respuesta".',
  // Admin
  'You must be signed in to record a game': 'Debes iniciar sesión para registrar una partida.',
  'Only admins can record games for other players': 'Solo los administradores pueden registrar partidas de otros jugadores.',
  'Choose both players': 'Elige a ambos jugadores.',
  'White and black must be different players': 'Las blancas y las negras deben ser jugadores distintos.',
  'Player not found': 'No se encontró al jugador.',
  'Result must be 1-0, 0-1 or 1/2-1/2': 'El resultado debe ser 1-0, 0-1 o 1/2-1/2.',
  // Training
  'You must be signed in to save your progress': 'Debes iniciar sesión para guardar tu progreso.',
  'Unknown puzzle': 'Ejercicio desconocido.',
  // Online play (supabase/migrations/20261211000000_online_play.sql, supabase/functions/make-move)
  'You must be signed in to play online': 'Debes iniciar sesión para jugar online.',
  'Time control must be 5+0, 10+0 or 15+10': 'El ritmo debe ser 5+0, 10+0 o 15+10.',
  'Choose ranked or normal': 'Elige Ranked o Normal.',
  'You already invited this player': 'Ya invitaste a este jugador. Espera su respuesta o cancela la invitación.',
  'Only the invited player can respond': 'Solo el jugador invitado puede responder.',
  'This invitation is no longer open': 'Esta invitación ya no está abierta.',
  'This invitation cannot be cancelled': 'Esta invitación no se puede cancelar.',
  'Only the players of this game can do that': 'Solo los jugadores de esta partida pueden hacer eso.',
  'This game is not in progress': 'Esta partida ya no está en curso.',
  'You already offered a draw': 'Ya ofreciste tablas.',
  'There is no draw offer to answer': 'No hay una oferta de tablas que responder.',
  'The clock has not run out yet': 'El reloj aún no llega a cero.',
  'It is not your turn': 'No es tu turno.',
  'The game has moved on, reload the position': 'La partida avanzó. Se recargó la posición.',
  'Illegal move': 'Jugada ilegal.',
  'Invalid game ending': 'Final de partida no válido.',
  'This game has a corrupt move history': 'El historial de jugadas de esta partida está dañado.',
  'Method not allowed': 'Operación no permitida.',
  // Admin panel (supabase/migrations/20261214000000_admin_panel.sql, supabase/functions/admin-users)
  'Only admins can do this': 'Solo los administradores pueden hacer esto.',
  "You can't reset another admin's password": 'No puedes cambiar la contraseña de otro administrador.',
  'Only @ccs.cl accounts can be managed here': 'Solo se pueden gestionar cuentas @ccs.cl.',
  'This status change is not allowed': 'Ese cambio de estado no está permitido.',
  'Choose whether the player is an admin': 'Indica si el jugador es administrador.',
  'This player has no account yet': 'Este jugador aún no tiene cuenta.',
  'This player already has an account': 'Este jugador ya tiene cuenta.',
  'You cannot remove your own admin role': 'No puedes quitarte tu propio rol de administrador.',
  'There must be at least one admin': 'Debe quedar al menos un administrador.',
  'Email must be a @ccs.cl address': 'El correo debe ser una dirección @ccs.cl.',
  'That email is already in use': 'Ese correo ya está en uso.',
  'Invalid request': 'Solicitud no válida.',
  'Password is too long': 'La contraseña es demasiado larga (máximo 72 caracteres).',
  'Password is too weak': 'La contraseña es muy débil. Usa una más larga o difícil de adivinar.',
  'Internal error': 'Ocurrió un error inesperado. Inténtalo de nuevo.',
};

// Messages with variable parts (Auth validation and rate limits).
const ERROR_PATTERNS = [
  [/^Password should be at least (\d+) characters?/i, (m) => `La contraseña debe tener al menos ${m[1]} caracteres.`],
  [/^For security purposes, you can only request this (?:after|once every) (\d+) seconds?/i,
    (m) => `Por seguridad, espera ${m[1]} segundos antes de intentarlo de nuevo.`],
  [/^Unable to validate email address/i, () => 'El correo no tiene un formato válido.'],
  [/rate limit/i, () => 'Demasiados intentos. Espera un momento y vuelve a intentarlo.'],
];

function translateError(message) {
  const text = String(message ?? '').trim();
  if (ERROR_MESSAGES[text]) return ERROR_MESSAGES[text];
  for (const [pattern, build] of ERROR_PATTERNS) {
    const match = text.match(pattern);
    if (match) return build(match);
  }
  return text;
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
    $('standings').innerHTML = '<tr><td colspan="8" class="empty">Aún no hay partidas. ¡A jugar!</td></tr>';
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
    $('games').innerHTML = '<li class="empty">Aún no hay nada por aquí.</li>';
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
    $('summary').textContent = 'Aún no hay partidas registradas.';
    return;
  }
  const last = games[games.length - 1].played_on;
  $('summary').textContent = `${plural(games.length, 'partida', 'partidas')} · ${plural(standings.length, 'jugador', 'jugadores')} · última partida ${last}`;
}

// Describes a game from the signed-in player's point of view.
function describeForMe(match) {
  const iAmWhite = match.white_id === state.me.id;
  const opponent = playerName(iAmWhite ? match.black_id : match.white_id);
  const [whiteScore] = SCORES[match.result];
  const myScore = iAmWhite ? whiteScore : 1 - whiteScore;
  const outcome = myScore === 1 ? 'ganaste' : myScore === 0 ? 'perdiste' : 'tablas';
  return { opponent, outcome, color: iAmWhite ? 'white' : 'black' };
}

function formatWhen(iso) {
  return new Date(iso).toLocaleString('es-CL', {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

// Describes a challenge from the signed-in player's point of view.
function describeChallengeForMe(challenge) {
  const iAmWhite = challenge.white_id === state.me.id;
  return {
    opponent: playerName(iAmWhite ? challenge.black_id : challenge.white_id),
    color: iAmWhite ? 'white' : 'black',
    when: formatWhen(challenge.scheduled_at),
  };
}

const pad2 = (n) => String(n).padStart(2, '0');
const clock = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const dayMonth = (d) => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;

// "hoy 13:25" for today, "el 14/12 13:25" otherwise (browser local time).
function formatReportedAt(iso) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? `hoy ${clock(d)}` : `el ${dayMonth(d)} ${clock(d)}`;
}

// When a pending report starts counting on its own (48 hours after it was reported).
function formatCountsOn(iso) {
  const d = new Date(Date.parse(iso) + PENDING_COUNTS_AFTER_MS);
  return `${dayMonth(d)} a las ${clock(d)}`;
}

function pendingMatchItem(m) {
  const { opponent, outcome, color } = describeForMe(m);
  const reportedByMe = m.reported_by === state.me.id;
  const text = reportedByMe
    ? `Informaste una partida contra <b>${escapeHtml(opponent)}</b> (jugaste con ${COLOR_LABEL[color]}): ${outcome}. Falta que confirme.`
    : `<b>${escapeHtml(opponent)}</b> informó una partida contra ti (jugaste con ${COLOR_LABEL[color]}): ${outcome}.`;
  const deadline = reportedByMe
    ? `cuenta sola el ${formatCountsOn(m.created_at)}`
    : `Si no respondes, cuenta sola el ${formatCountsOn(m.created_at)}`;
  const meta = `<span class="muted small">Informada ${formatReportedAt(m.created_at)}. ${deadline}.</span>`;
  const actions = reportedByMe
    ? `<button data-action="cancel" data-id="${m.id}" class="secondary">Cancelar</button>`
    : `<button data-action="confirm" data-id="${m.id}">Confirmar</button>
       <button data-action="reject" data-id="${m.id}" class="secondary">Rechazar</button>`;
  return `<li class="pending-item">
    <span><span class="date">${escapeHtml(m.played_on)}</span> ${text}<br>${meta}</span>
    <span class="actions">${actions}</span>
  </li>`;
}

function pendingChallengeItem(c) {
  const { opponent, color, when } = describeChallengeForMe(c);
  const sentByMe = c.challenger_id === state.me.id;
  const text = sentByMe
    ? `Desafiaste a <b>${escapeHtml(opponent)}</b> (juegas con ${COLOR_LABEL[color]}). Falta que acepte.`
    : `<b>${escapeHtml(opponent)}</b> te desafió (juegas con ${COLOR_LABEL[color]}).`;
  const actions = sentByMe
    ? `<button data-action="cancel-challenge" data-id="${c.id}" class="secondary">Cancelar</button>`
    : `<button data-action="accept-challenge" data-id="${c.id}">Aceptar</button>
       <button data-action="decline-challenge" data-id="${c.id}" class="secondary">Rechazar</button>`;
  return `<li class="pending-item">
    <span><span class="date">${escapeHtml(when)}</span> ${text}</span>
    <span class="actions">${actions}</span>
  </li>`;
}

// Other modules (online/online.js) add their own <li> items to "Waiting on you" through
// window.chessApp.addPendingSource(fn); fn() returns an array of HTML strings.
const pendingSources = new Set();
let lastPending = { matches: [], challenges: [] };

function renderPending(matches = lastPending.matches, challenges = lastPending.challenges) {
  lastPending = { matches, challenges };
  const canPlay = Boolean(state.me) && !state.passwordSetup;
  const items = canPlay
    ? [...[...pendingSources].flatMap((source) => source()),
      ...challenges.map(pendingChallengeItem), ...matches.map(pendingMatchItem)]
    : [];
  $('pending-section').hidden = items.length === 0;
  $('pending').innerHTML = items.join('');
}

function renderUpcoming(challenges) {
  $('upcoming-section').hidden = challenges.length === 0;
  $('upcoming').innerHTML = challenges.map((c) => {
    const { opponent, color, when } = describeChallengeForMe(c);
    return `<li class="pending-item" data-challenge="${c.id}" data-color="${color}" data-opponent="${escapeHtml(opponent)}">
      <span><span class="date">${escapeHtml(when)}</span> vs <b>${escapeHtml(opponent)}</b> (juegas con ${COLOR_LABEL[color]})</span>
      <span class="actions">
        <select class="outcome" aria-label="Resultado">
          <option value="win">Gané</option>
          <option value="loss">Perdí</option>
          <option value="draw">Tablas</option>
        </select>
        <button data-action="report-challenge" data-id="${c.id}">Informar resultado</button>
        <button data-action="cancel-challenge" data-id="${c.id}" class="secondary">Cancelar</button>
      </span>
    </li>`;
  }).join('');
}

function renderOpponents() {
  const options = state.players
    .filter((p) => p.user_id && p.id !== state.me?.id)
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
    .map((p) => `<option value="${p.id}">${escapeHtml(p.display_name)}</option>`);
  const html = options.length
    ? '<option value="" disabled selected>Elige…</option>' + options.join('')
    : '<option value="" disabled selected>Aún no hay oponentes</option>';
  $('report-opponent').innerHTML = html;
  $('challenge-opponent').innerHTML = html;

  // Admin form: every player, keeping the current choice across refreshes.
  const everyone = [...state.players]
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
    .map((p) => `<option value="${p.id}">${escapeHtml(p.display_name)}</option>`)
    .join('');
  for (const id of ['admin-white', 'admin-black']) {
    const selected = $(id).value;
    $(id).innerHTML = '<option value="" disabled selected>Elige…</option>' + everyone;
    if (selected && state.players.some((p) => p.id === selected)) $(id).value = selected;
  }
}

const USER_ICON = $('user-avatar').innerHTML;

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

function renderAuth() {
  const signedIn = Boolean(state.session);
  const name = state.me?.display_name ?? state.session?.user.email ?? '';

  const settingPassword = signedIn && Boolean(state.passwordSetup);

  $('sign-in-form').hidden = signedIn || state.authMode !== 'sign-in';
  $('sign-up-form').hidden = signedIn || state.authMode !== 'sign-up';
  $('account').hidden = !signedIn;
  const canPlay = signedIn && Boolean(state.me) && !settingPassword;
  $('report-section').hidden = !canPlay;
  $('challenge-section').hidden = !canPlay;
  $('admin-record-section').hidden = !(canPlay && state.me.is_admin);
  if (!canPlay) {
    $('pending-section').hidden = true;
    $('upcoming-section').hidden = true;
  }

  $('set-password-section').hidden = !settingPassword;
  if (settingPassword) {
    const isInvite = state.passwordSetup === 'invite';
    $('set-password-title').textContent = isInvite ? '¡Te damos la bienvenida! Elige tu nombre y contraseña' : 'Elige una nueva contraseña';
    $('set-name-label').hidden = !isInvite;
    $('set-name').required = isInvite;
    if (isInvite && !$('set-name').value) $('set-name').value = state.me?.display_name ?? '';
  }

  $('user-label').textContent = signedIn ? name : 'Iniciar sesión';
  $('user-avatar').classList.toggle('signed-in', signedIn);
  if (signedIn) $('user-avatar').textContent = initials(name);
  else $('user-avatar').innerHTML = USER_ICON;

  $('account-name').textContent = name;
  $('account-email').textContent = state.session?.user.email ?? '';
  // Don't overwrite what the user is typing.
  if (document.activeElement !== $('change-name')) $('change-name').value = state.me?.display_name ?? '';
}

function setPanelOpen(open) {
  $('user-panel').hidden = !open;
  $('user-button').setAttribute('aria-expanded', String(open));
  if (open && !state.session) {
    $(state.authMode === 'sign-up' ? 'sign-up-email' : 'sign-in-email').focus();
  }
}

function setAuthMode(mode) {
  state.authMode = mode;
  renderAuth();
  setPanelOpen(true);
}

// ───────────────────────────── Data ─────────────────────────────

async function loadPlayers() {
  let { data, error } = await supabase.from('players').select('id, user_id, display_name, is_admin');
  // Before the admin migration (20261207000002) is applied, is_admin doesn't exist: load without it.
  if (error?.code === '42703') {
    ({ data, error } = await supabase.from('players').select('id, user_id, display_name'));
  }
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
  // Optional visual effects (fx/) may take over the render to animate the reorder.
  const takeover = new CustomEvent('fx:standings-will-render', {
    cancelable: true,
    detail: { render: () => renderStandings(standings) },
  });
  if (window.dispatchEvent(takeover)) renderStandings(standings);
  renderGames(games);
  window.dispatchEvent(new CustomEvent('fx:standings-rendered', { detail: { standings } }));
}

const HOUR = 3600 * 1000;
// A pending report counts on its own after this long without an answer (ranked_matches view).
const PENDING_COUNTS_AFTER_MS = 48 * HOUR;

// Pending games and open challenges involving the signed-in player.
async function loadMyActivity() {
  if (!state.me || state.passwordSetup) {
    renderPending([], []);
    renderUpcoming([]);
    return;
  }
  const me = state.me.id;
  const [matchesResult, challengesResult] = await Promise.all([
    supabase
      .from('matches')
      .select('id, played_on, white_id, black_id, result, reported_by, created_at')
      .eq('status', 'pending')
      .gt('created_at', new Date(Date.now() - 48 * HOUR).toISOString())
      .or(`white_id.eq.${me},black_id.eq.${me}`)
      .order('created_at', { ascending: true }),
    supabase
      .from('challenges')
      .select('id, challenger_id, challenged_id, white_id, black_id, scheduled_at, status, created_at')
      .in('status', ['pending', 'accepted'])
      .or(`challenger_id.eq.${me},challenged_id.eq.${me}`)
      .order('scheduled_at'),
  ]);
  if (matchesResult.error) throw matchesResult.error;
  if (challengesResult.error) throw challengesResult.error;

  // Same expiry rules as the database functions.
  const now = Date.now();
  const challenges = challengesResult.data;
  const openChallenges = challenges.filter((c) => c.status === 'pending'
    && Date.parse(c.created_at) > now - 24 * HOUR
    && Date.parse(c.scheduled_at) > now);
  const upcoming = challenges.filter((c) => c.status === 'accepted'
    && Date.parse(c.scheduled_at) > now - 48 * HOUR);

  renderPending(matchesResult.data, openChallenges);
  renderUpcoming(upcoming);
}

async function refresh() {
  try {
    showBanner('error', '');
    await loadPlayers();
    renderAuth();
    renderOpponents();
    await Promise.all([loadLeaderboard(), loadMyActivity()]);
  } catch (err) {
    showBanner('error', `No se pudieron cargar los datos: ${translateError(err.message)}`);
  }
  window.dispatchEvent(new CustomEvent('app:refreshed'));
}

// Shared with online/online.js (same Supabase client, signed-in player and players list).
window.chessApp = {
  get me() { return state.passwordSetup ? null : state.me; },
  get players() { return state.players; },
  playerName,
  translateError,
  showBanner,
  refresh,
  addPendingSource(source) {
    pendingSources.add(source);
    renderPending();
  },
  renderPending: () => renderPending(),
};

// ───────────────────────────── Actions ─────────────────────────────

$('sign-in-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('sign-in-email').value.trim().toLowerCase();

  if (!email.endsWith(ALLOWED_DOMAIN)) {
    showBanner('error', `Solo los correos ${ALLOWED_DOMAIN} pueden iniciar sesión.`);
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
      ? translateError(error.message)
      : `No se pudo iniciar sesión: ${translateError(error.message)}`);
    return;
  }
  showBanner('error', '');
  showBanner('notice', '');
  event.target.reset();
  setPanelOpen(false);
});

$('change-name-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  const { error } = await supabase.rpc('set_my_display_name', { p_name: $('change-name').value });
  button.disabled = false;

  if (error) {
    showBanner('error', translateError(error.message));
    return;
  }
  showBanner('error', '');
  showBanner('notice', 'Nombre actualizado.');
  setPanelOpen(false);
  await refresh();
});

$('change-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('change-password').value;
  if (password !== $('change-password-repeat').value) {
    showBanner('error', 'Las contraseñas no coinciden.');
    return;
  }

  const button = event.submitter;
  button.disabled = true;
  const { error } = await supabase.auth.updateUser({ password });
  button.disabled = false;

  if (error) {
    showBanner('error', `No se pudo cambiar la contraseña: ${translateError(error.message)}`);
    return;
  }
  event.target.reset();
  showBanner('error', '');
  showBanner('notice', 'Contraseña cambiada.');
  setPanelOpen(false);
});

document.querySelectorAll('[data-auth-mode]').forEach((button) => {
  button.addEventListener('click', () => setAuthMode(button.dataset.authMode));
});

$('sign-up-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('sign-up-email').value.trim().toLowerCase();
  const password = $('sign-up-password').value;

  if (!email.endsWith(ALLOWED_DOMAIN)) {
    showBanner('error', `Solo los correos ${ALLOWED_DOMAIN} pueden crear una cuenta.`);
    return;
  }
  if (password !== $('sign-up-password-repeat').value) {
    showBanner('error', 'Las contraseñas no coinciden.');
    return;
  }

  const button = event.submitter;
  button.disabled = true;
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: window.location.origin,
      data: { display_name: $('sign-up-name').value.trim() },
    },
  });
  button.disabled = false;

  if (error) {
    showBanner('error', `No se pudo crear la cuenta: ${translateError(error.message)}`);
    return;
  }
  showBanner('error', '');
  event.target.reset();
  setPanelOpen(false);
  // With "Confirm email" on, Supabase returns no session until the link is clicked.
  if (!data.session) {
    showBanner('notice', `Ya casi: abre el enlace de confirmación que enviamos a ${email} y luego inicia sesión.`);
  }
  state.authMode = 'sign-in';
});

$('forgot-password').addEventListener('click', async () => {
  const email = $('sign-in-email').value.trim().toLowerCase();
  if (!email.endsWith(ALLOWED_DOMAIN)) {
    showBanner('error', `Escribe primero tu correo ${ALLOWED_DOMAIN} y luego haz clic en "¿Olvidaste tu contraseña?".`);
    $('sign-in-email').focus();
    return;
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin,
  });
  if (error) {
    showBanner('error', `No se pudo enviar el correo de recuperación: ${translateError(error.message)}`);
    return;
  }
  showBanner('error', '');
  showBanner('notice', `Si ${email} tiene una cuenta, te llegará un enlace para restablecer la contraseña.`);
  setPanelOpen(false);
});

$('set-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('set-password').value;
  if (password !== $('set-password-repeat').value) {
    showBanner('error', 'Las contraseñas no coinciden.');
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
    showBanner('error', translateError(err.message));
    return;
  } finally {
    button.disabled = false;
  }

  state.passwordSetup = null;
  event.target.reset();
  showBanner('error', '');
  showBanner('notice', 'Todo listo. La próxima vez, inicia sesión con tu correo y contraseña.');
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

// Asks the reporter to double-check opponent, color and outcome before a result is sent.
function confirmReport(opponent, color, outcome) {
  const verb = { win: '¿Ganaste', loss: '¿Perdiste', draw: '¿Hiciste tablas' }[outcome];
  return window.confirm(`${verb} contra ${opponent} jugando con ${COLOR_LABEL[color]}?`);
}

// Converts "I played <color> and <outcome>" into white's-point-of-view notation.
function resultFor(color, outcome) {
  if (outcome === 'draw') return '1/2-1/2';
  const whiteWon = (color === 'white') === (outcome === 'win');
  return whiteWon ? '1-0' : '0-1';
}

$('report-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const color = $('report-color').value;
  const outcome = $('report-outcome').value;
  if (!confirmReport(playerName($('report-opponent').value), color, outcome)) return;
  const result = resultFor(color, outcome);

  const button = event.submitter;
  if (button.disabled) return;
  const form = event.target;
  button.disabled = true;
  showInline('report-feedback', 'notice', '');
  let error;
  try {
    ({ error } = await supabase.rpc('report_match', {
      p_opponent_id: $('report-opponent').value,
      p_my_color: color,
      p_result: result,
      p_played_on: $('report-date').value,
    }));
  } catch (err) {
    error = err;
  } finally {
    button.disabled = false;
  }

  if (error) {
    showInline('report-feedback', 'error', translateError(error.message));
    return;
  }
  showInline('report-feedback', 'notice',
    'Partida informada. Cuenta cuando tu oponente confirme (o pasadas 48 horas). La ves en "Esperando tu respuesta".');
  form.reset();
  $('report-date').value = today();
  await refresh();
});

// A pending match between two players (either colors) on a date: the row, null if none,
// or undefined if the lookup failed (the error is shown).
async function findPendingBetween(a, b, playedOn) {
  const { data, error } = await supabase
    .from('matches')
    .select('id, reported_by')
    .eq('status', 'pending')
    .eq('played_on', playedOn)
    .or(`and(white_id.eq.${a},black_id.eq.${b}),and(white_id.eq.${b},black_id.eq.${a})`)
    .limit(1);
  if (error) {
    showBanner('error', translateError(error.message));
    return undefined;
  }
  return data[0] ?? null;
}

$('admin-record-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const white = $('admin-white').value;
  const black = $('admin-black').value;
  if (white === black) {
    showBanner('error', 'Las blancas y las negras deben ser jugadores distintos.');
    return;
  }

  // Warn before recording a game that may already be pending as a normal report (it would count twice).
  const duplicate = await findPendingBetween(white, black, $('admin-date').value);
  if (duplicate === undefined) return;
  if (duplicate && !window.confirm(
    `Ya hay una partida pendiente entre ${playerName(white)} y ${playerName(black)} de ese día `
    + `(informada por ${duplicate.reported_by ? playerName(duplicate.reported_by) : 'un administrador'}). `
    + '¿Registrar otra igual? Si es la misma partida, mejor confírmala desde la lista de Partidas.')) return;

  const button = event.submitter;
  button.disabled = true;
  const { error } = await supabase.rpc('admin_report_match', {
    p_white_id: white,
    p_black_id: black,
    p_result: $('admin-result').value,
    p_played_on: $('admin-date').value,
  });
  button.disabled = false;

  if (error) {
    showBanner('error', translateError(error.message));
    return;
  }
  showBanner('error', '');
  showBanner('notice', `Partida registrada: ${playerName(white)} vs ${playerName(black)}.`);
  event.target.reset();
  $('admin-white').value = '';
  $('admin-black').value = '';
  $('admin-date').value = today();
  await refresh();
});

// Local "YYYY-MM-DDTHH:MM" for datetime-local inputs.
function toLocalInput(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// The next :00 or :30 from now.
function nextHalfHour() {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  return d;
}

function resetChallengeTime() {
  $('challenge-time').value = toLocalInput(nextHalfHour());
  $('challenge-time').min = toLocalInput(new Date());
}

$('challenge-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const scheduledAt = new Date($('challenge-time').value);
  if (scheduledAt <= new Date()) {
    showBanner('error', 'Elige una hora futura.');
    return;
  }

  const button = event.submitter;
  button.disabled = true;
  const { error } = await supabase.rpc('create_challenge', {
    p_opponent_id: $('challenge-opponent').value,
    p_color: $('challenge-color').value,
    p_scheduled_at: scheduledAt.toISOString(),
  });
  button.disabled = false;

  if (error) {
    showBanner('error', translateError(error.message));
    return;
  }
  showBanner('notice', 'Desafío enviado. Aparecerá en "Próximas partidas" cuando lo acepten.');
  event.target.reset();
  resetChallengeTime();
  await refresh();
});

// One handler for every action button in "Waiting on you" and "Upcoming games".
const ACTIONS = {
  confirm: { notice: 'Partida confirmada.', run: (id) => supabase.rpc('respond_match', { p_match_id: id, p_accept: true }) },
  reject: { notice: 'Partida rechazada.', run: (id) => supabase.rpc('respond_match', { p_match_id: id, p_accept: false }) },
  cancel: { notice: 'Partida cancelada.', run: (id) => supabase.rpc('cancel_match', { p_match_id: id }) },
  'accept-challenge': {
    notice: 'Desafío aceptado. ¡Nos vemos en el tablero!',
    run: (id) => supabase.rpc('respond_challenge', { p_challenge_id: id, p_accept: true }),
  },
  'decline-challenge': {
    notice: 'Desafío rechazado.',
    run: (id) => supabase.rpc('respond_challenge', { p_challenge_id: id, p_accept: false }),
  },
  'cancel-challenge': {
    notice: 'Desafío cancelado.',
    run: (id) => supabase.rpc('cancel_challenge', { p_challenge_id: id }),
  },
  'report-challenge': {
    confirm: (button) => {
      const item = button.closest('[data-challenge]');
      return confirmReport(item.dataset.opponent, item.dataset.color, item.querySelector('.outcome').value);
    },
    notice: 'Resultado informado. Cuenta cuando tu oponente confirme (o pasadas 48 horas).',
    run: (id, button) => {
      const item = button.closest('[data-challenge]');
      const outcome = item.querySelector('.outcome').value;
      return supabase.rpc('report_challenge_result', {
        p_challenge_id: id,
        p_result: resultFor(item.dataset.color, outcome),
      });
    },
  },
};

async function handleActionClick(event) {
  const button = event.target.closest('button[data-action]');
  const action = ACTIONS[button?.dataset.action];
  if (!action) return;
  if (action.confirm && !action.confirm(button)) return;

  button.disabled = true;
  const { error } = await action.run(Number(button.dataset.id), button);
  if (error) {
    button.disabled = false;
    showBanner('error', translateError(error.message));
    return;
  }
  showBanner('notice', action.notice);
  if (button.dataset.action === 'confirm') window.dispatchEvent(new CustomEvent('fx:match-confirmed'));
  await refresh();
}

$('pending').addEventListener('click', handleActionClick);
$('upcoming').addEventListener('click', handleActionClick);

// ───────────────────────────── Start ─────────────────────────────

$('report-date').value = today();
$('report-date').max = today();
$('admin-date').value = today();
$('admin-date').max = today();
resetChallengeTime();

// Fires once on load (INITIAL_SESSION) and again on sign-in / sign-out.
supabase.auth.onAuthStateChange((event, session) => {
  state.session = session;
  if (event === 'PASSWORD_RECOVERY') state.passwordSetup = 'recovery';
  if (event === 'SIGNED_OUT') state.passwordSetup = null;
  // Defer: Supabase recommends not awaiting other calls inside this callback.
  setTimeout(refresh, 0);
});
