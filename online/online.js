// Online play: invitations, live games with clocks, draw offers, resignations and timeouts.
// See docs/online.md.
//
// Shares app.js's Supabase client (window.chessSupabase) and signed-in player (window.chessApp).
// The server row (online_games) is the source of truth: moves are validated optimistically with
// chess.js here, then by the make-move Edge Function; every Realtime update or response replaces
// the local state (newest `version` wins). Clocks are displayed from the server's last_move_at,
// corrected by the offset to the server's clock; nothing authoritative uses local time.
import { Chess } from 'chess.js';
import { createBoard } from '../training/board.js';

const $ = (id) => document.getElementById(id);
const main = document.querySelector('main');

const COLUMNS = 'id, white_id, black_id, inviter_id, ranked, base_ms, increment_ms, status, fen, moves, turn, '
  + 'white_ms, black_ms, last_move_at, draw_offer_by, result, termination, match_id, version, '
  + 'created_at, expires_at, started_at, ended_at';
const OPEN_KEY = 'online:open';          // sessionStorage: the game to reopen after a reload
const CLAIM_RETRY_MS = 3000;             // between timeout claims for the same game
const TICK_MS = 200;

const COLOR_NAME = { w: 'blancas', b: 'negras' };
const DRAW_REASON = {
  stalemate: 'por ahogado',
  insufficient_material: 'por material insuficiente',
  threefold_repetition: 'por triple repetición',
  fifty_moves: 'por la regla de los 50 movimientos',
  agreement: 'de común acuerdo',
  timeout: 'por tiempo: al rival no le alcanzaba el material para dar mate',
};
const WIN_REASON = { checkmate: 'por jaque mate', resignation: 'por abandono', timeout: 'por tiempo' };

const state = {
  me: null,             // signed-in player id
  available: true,      // false while the migration isn't applied
  games: new Map(),     // id → online_games row
  offset: 0,            // server clock − local clock (ms)
  channel: null,        // Realtime: my games (as white or black)
  gameChannel: null,    // Realtime: the open game
  open: null,           // { id, chess, pending, finishedSeen }
  lastClaim: new Map(), // game id → time of the last timeout claim
};

const client = () => window.chessSupabase;
const app = () => window.chessApp;
const t = (message) => app()?.translateError(message) ?? message;
const banner = (kind, message) => app()?.showBanner(kind, message);
const nameOf = (id) => app()?.playerName(id) ?? 'Desconocido';
const serverNow = () => Date.now() + state.offset;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

const isMissing = (error) =>
  error && (error.code === 'PGRST202' || error.code === 'PGRST205' || error.code === '42P01'
            || /does not exist|Could not find/i.test(error.message || ''));

const timeControl = (g) => `${g.base_ms / 60000}+${g.increment_ms / 1000}`;
const kindLabel = (g) => (g.ranked ? 'Ranked' : 'Normal');
const myColor = (g) => (g.white_id === state.me ? 'w' : g.black_id === state.me ? 'b' : null);
const opponentId = (g) => (g.white_id === state.me ? g.black_id : g.white_id);
const isOpenInvite = (g) => g.status === 'invited' && Date.parse(g.expires_at) > serverNow();

// Keep the newest version of each row (Realtime and responses can arrive out of order).
function upsert(row) {
  if (!row?.id) return false;
  const prev = state.games.get(row.id);
  if (prev && prev.version > row.version) return false;
  state.games.set(row.id, row);
  return true;
}

// ───────────────────────────── Data ─────────────────────────────

async function syncServerTime() {
  const started = Date.now();
  const { data, error } = await client().rpc('online_server_time');
  if (error || !data) return;
  const ended = Date.now();
  state.offset = Date.parse(data) - (started + ended) / 2;
}

async function loadGames() {
  if (!state.me) return;
  const me = state.me;
  const { data, error } = await client()
    .from('online_games')
    .select(COLUMNS)
    .or(`white_id.eq.${me},black_id.eq.${me}`)
    .in('status', ['invited', 'active']);
  if (me !== state.me) return;
  if (error) {
    if (isMissing(error)) state.available = false;
    else banner('error', `No se pudieron cargar las partidas online: ${t(error.message)}`);
    render();
    return;
  }
  state.available = true;
  // Rows that left invited/active since the last load (e.g. while offline) are refetched lazily.
  for (const row of data) upsert(row);
  for (const [id, g] of state.games) {
    if ((g.status === 'invited' || g.status === 'active') && !data.some((r) => r.id === id)) {
      refetch(id);
    }
  }
  render();
}

async function refetch(id) {
  const { data, error } = await client().from('online_games').select(COLUMNS).eq('id', id).maybeSingle();
  if (!error && data) handleRow(data);
}

async function rpc(name, params) {
  const { data, error } = await client().rpc(name, params);
  if (error) {
    banner('error', t(error.message));
    return { ok: false };
  }
  return { ok: true, data };
}

// ───────────────────────────── Realtime ─────────────────────────────

function subscribe() {
  const me = state.me;
  const onChange = (payload) => { if (state.me === me) handleRow(payload.new); };
  const table = { schema: 'public', table: 'online_games' };
  state.channel = client()
    .channel(`online-games:${me}`)
    .on('postgres_changes', { event: '*', ...table, filter: `white_id=eq.${me}` }, onChange)
    .on('postgres_changes', { event: '*', ...table, filter: `black_id=eq.${me}` }, onChange)
    // (Re)connected: catch up on anything that changed while we weren't listening.
    .subscribe((status) => { if (status === 'SUBSCRIBED') loadGames(); });
}

function subscribeGame(id) {
  unsubscribeGame();
  state.gameChannel = client()
    .channel(`online-game:${id}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'online_games', filter: `id=eq.${id}` },
      (payload) => handleRow(payload.new))
    .subscribe();
}

function unsubscribeGame() {
  if (state.gameChannel) client().removeChannel(state.gameChannel);
  state.gameChannel = null;
}

function teardown() {
  if (state.channel) client().removeChannel(state.channel);
  state.channel = null;
  closeGame({ forget: false });
  state.games.clear();
  state.lastClaim.clear();
}

// A row arrived (Realtime, response or refetch).
function handleRow(row) {
  const prev = state.games.get(row?.id);
  if (!upsert(row)) return;
  const mine = myColor(row) !== null;
  const iInvited = row.inviter_id === state.me;

  if (mine && prev?.status === 'invited' && prev.status !== row.status && iInvited) {
    const who = nameOf(opponentId(row));
    if (row.status === 'active') {
      banner('notice', `${who} aceptó tu invitación. ¡A jugar!`);
      openGame(row.id, { switchTab: true });
    } else if (row.status === 'declined') {
      banner('notice', `${who} rechazó tu invitación.`);
    }
  } else if (mine && !prev && row.status === 'invited' && !iInvited) {
    banner('notice', `${nameOf(row.inviter_id)} te invitó a una partida online. Revisa "Esperando tu respuesta" en Jugar.`);
  }

  // A ranked game just ended: the ranking changed.
  if (row.status === 'finished' && row.match_id && prev && prev.status === 'active') app()?.refresh();

  if (state.open?.id === row.id) renderGame();
  render();
}

// ───────────────────────────── Lists ─────────────────────────────

// Items for "Esperando tu respuesta" (rendered by app.js together with matches and challenges).
function pendingItems() {
  if (!state.me || !state.available) return [];
  return [...state.games.values()]
    .filter(isOpenInvite)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .map((g) => {
      const color = COLOR_NAME[myColor(g)];
      const opponent = `<b>${escapeHtml(nameOf(opponentId(g)))}</b>`;
      const what = `una partida online <b>${kindLabel(g)}</b> ${timeControl(g)}`;
      const sentByMe = g.inviter_id === state.me;
      const text = sentByMe
        ? `Invitaste a ${opponent} a ${what} (juegas con ${color}). Falta que acepte.`
        : `${opponent} te invita a ${what} (juegas con ${color}).`;
      const actions = sentByMe
        ? `<button data-online-action="cancel" data-id="${g.id}" class="secondary">Cancelar</button>`
        : `<button data-online-action="accept" data-id="${g.id}">Aceptar</button>
           <button data-online-action="decline" data-id="${g.id}" class="secondary">Rechazar</button>`;
      return `<li class="pending-item">
        <span><span class="date">Online</span> ${text}</span>
        <span class="actions">${actions}</span>
      </li>`;
    });
}

function renderActiveList() {
  const active = [...state.games.values()]
    .filter((g) => g.status === 'active' && myColor(g))
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  $('online-games-section').hidden = active.length === 0;
  $('online-games').innerHTML = active.map((g) => {
    const myTurn = g.turn === myColor(g);
    return `<li class="pending-item">
      <span>vs <b>${escapeHtml(nameOf(opponentId(g)))}</b>
        <span class="muted small">· ${kindLabel(g)} ${timeControl(g)} · juegas con ${COLOR_NAME[myColor(g)]}</span>
        <span class="on-turn ${myTurn ? 'mine' : ''}">${myTurn ? 'Tu turno' : 'Turno del rival'}</span></span>
      <span class="actions"><button data-online-action="open" data-id="${g.id}">Abrir</button></span>
    </li>`;
  }).join('');
}

function renderOpponents() {
  const select = $('online-opponent');
  const players = app()?.players ?? [];
  const selected = select.value;
  const options = players
    .filter((p) => p.user_id && p.id !== state.me)
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
    .map((p) => `<option value="${p.id}">${escapeHtml(p.display_name)}</option>`);
  select.innerHTML = options.length
    ? '<option value="" disabled selected>Elige…</option>' + options.join('')
    : '<option value="" disabled selected>Aún no hay oponentes</option>';
  if (selected && players.some((p) => p.id === selected)) select.value = selected;
}

function render() {
  const enabled = Boolean(state.me) && state.available;
  $('online-section').hidden = !enabled;
  if (!enabled) {
    $('online-games-section').hidden = true;
    closeGame({ forget: false });
  } else {
    renderActiveList();
  }
  app()?.renderPending();
}

// ───────────────────────────── Game view ─────────────────────────────

function replayMoves(moves) {
  const chess = new Chess();
  for (const uci of moves) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return chess;
}

function openGame(id, { switchTab = false } = {}) {
  if (state.open?.id !== id) {
    state.open = { id, chess: null, pending: null };
    subscribeGame(id);
  }
  try { sessionStorage.setItem(OPEN_KEY, String(id)); } catch { /* private mode */ }
  main.dataset.onlineGame = 'open';
  $('online-game').hidden = false;
  if (switchTab) document.querySelector('[data-view-tab="play"]')?.click();
  if (state.games.has(id)) renderGame();
  else refetch(id);
  $('online-game').scrollIntoView({ block: 'start' });
}

function closeGame({ forget = true } = {}) {
  if (!state.open) return;
  unsubscribeGame();
  state.open = null;
  if (forget) {
    try { sessionStorage.removeItem(OPEN_KEY); } catch { /* private mode */ }
  }
  delete main.dataset.onlineGame;
  $('online-game').hidden = true;
  $('on-promotion').hidden = true;
}

function currentGame() {
  return state.open ? state.games.get(state.open.id) ?? null : null;
}

function resultText(g) {
  const color = myColor(g);
  if (g.status === 'aborted') {
    if (g.termination === 'admin') return 'Un administrador anuló la partida. No cuenta para el ranking.';
    const why = g.termination === 'timeout' ? 'se acabó el tiempo' : g.termination === 'agreement'
      ? 'acordaron tablas' : 'hubo un abandono';
    return `Partida anulada: ${why} antes de que ambos jugaran. No cuenta para el ranking.`;
  }
  if (g.status === 'declined') return 'La invitación fue rechazada.';
  if (g.status === 'cancelled') return 'La invitación fue cancelada.';
  if (g.status === 'expired') return 'La invitación venció.';
  if (g.status !== 'finished') return '';

  let text;
  if (g.result === '1/2-1/2') {
    text = `Tablas ${DRAW_REASON[g.termination] ?? ''}.`;
  } else {
    const winner = g.result === '1-0' ? 'w' : 'b';
    const reason = WIN_REASON[g.termination] ?? '';
    if (color) text = `${winner === color ? 'Ganaste' : 'Perdiste'} ${reason}.`;
    else text = `Ganan las ${COLOR_NAME[winner]} ${reason}.`;
  }
  return `${text} ${g.ranked ? 'Cuenta para el ranking.' : 'Partida normal: no cuenta para el ranking.'}`;
}

function renderPlayers(g) {
  const color = myColor(g);
  const bottom = color === 'b' ? 'b' : 'w';
  const top = bottom === 'w' ? 'b' : 'w';
  for (const [slot, side] of [['top', top], ['bottom', bottom]]) {
    const id = side === 'w' ? g.white_id : g.black_id;
    const el = $(`on-${slot}-player`);
    el.dataset.side = side;
    el.querySelector('.on-name').textContent = `${side === 'w' ? '♔' : '♚'} ${nameOf(id)}${id === state.me ? ' (tú)' : ''}`;
  }
  renderClocks();
}

function formatClock(ms) {
  const clamped = Math.max(0, ms);
  const minutes = Math.floor(clamped / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const base = `${minutes}:${String(seconds).padStart(2, '0')}`;
  return clamped < 10000 ? `${base}.${Math.floor((clamped % 1000) / 100)}` : base;
}

function clockMs(g, side) {
  const stored = side === 'w' ? g.white_ms : g.black_ms;
  if (g.status !== 'active' || g.turn !== side || !g.last_move_at) return stored;
  return stored - (serverNow() - Date.parse(g.last_move_at));
}

function renderClocks() {
  const g = currentGame();
  if (!g) return;
  for (const slot of ['top', 'bottom']) {
    const el = $(`on-${slot}-player`);
    const side = el.dataset.side;
    const ms = clockMs(g, side);
    const clock = el.querySelector('.on-clock');
    clock.textContent = formatClock(ms);
    clock.classList.toggle('running', g.status === 'active' && g.turn === side);
    clock.classList.toggle('low', ms < 20000);
  }
}

function renderMoves(chess) {
  const sans = chess.history();
  const rows = [];
  for (let i = 0; i < sans.length; i += 2) {
    rows.push(`<li><span class="on-move-no">${i / 2 + 1}.</span><span>${escapeHtml(sans[i])}</span><span>${escapeHtml(sans[i + 1] ?? '')}</span></li>`);
  }
  const list = $('on-moves');
  list.innerHTML = rows.join('') || '<li class="muted small on-no-moves">Aún no hay jugadas.</li>';
  list.scrollTop = list.scrollHeight;
}

function renderGame() {
  const g = currentGame();
  const o = state.open;
  if (!g || !o) return;
  const color = myColor(g);
  const active = g.status === 'active';

  $('on-meta').textContent = `${kindLabel(g)} · ${timeControl(g)}`;
  renderPlayers(g);

  // While our own move is on its way, keep the optimistic board; the response re-renders it.
  if (!o.pending) {
    try {
      o.chess = replayMoves(g.moves);
    } catch {
      o.chess = new Chess(g.fen);
    }
    board.setOrientation(color === 'b' ? 'black' : 'white');
    const last = g.moves[g.moves.length - 1];
    board.setPosition(o.chess.fen(), { lastMove: last ? [last.slice(0, 2), last.slice(2, 4)] : null });
    renderMoves(o.chess);
  }

  let status;
  if (active) {
    const check = o.chess.inCheck() ? ' ¡Jaque!' : '';
    status = !color ? `Juegan las ${COLOR_NAME[g.turn]}.`
      : g.turn === color ? `Tu turno.${check}` : `Turno de ${nameOf(opponentId(g))}.${check}`;
    if (g.draw_offer_by === state.me) status += ' Ofreciste tablas.';
  } else {
    status = resultText(g);
  }
  $('on-status').textContent = status;
  $('on-status').classList.toggle('over', !active);

  const offerFromOpponent = active && color && g.draw_offer_by && g.draw_offer_by !== state.me;
  $('on-draw-offer').hidden = !offerFromOpponent;
  if (offerFromOpponent) $('on-draw-offer-text').textContent = `${nameOf(g.draw_offer_by)} ofrece tablas.`;

  $('on-actions').hidden = !(active && color);
  $('on-draw').disabled = g.draw_offer_by === state.me;
  $('on-resign').textContent = g.moves.length < 2 ? 'Abandonar' : 'Rendirse';
  renderClocks();
}

// ───────────────────────────── Moves ─────────────────────────────

const board = createBoard($('online-board'), {
  canMove: (square) => {
    const g = currentGame();
    const o = state.open;
    if (!g || !o?.chess || o.pending || g.status !== 'active') return false;
    const color = myColor(g);
    return Boolean(color) && g.turn === color && o.chess.get(square)?.color === color;
  },
  targets: (square) => {
    const chess = state.open?.chess;
    if (!chess) return [];
    return [...new Set(chess.moves({ square, verbose: true }).map((m) => m.to))];
  },
  onMove: (from, to) => playMove(from, to),
});

// Pawn reaching the last rank: ask which piece ('q' | 'r' | 'b' | 'n', or null to cancel).
function askPromotion() {
  const picker = $('on-promotion');
  picker.hidden = false;
  return new Promise((resolve) => {
    const onClick = (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      picker.hidden = true;
      picker.removeEventListener('click', onClick);
      resolve(button.dataset.piece || null);
    };
    picker.addEventListener('click', onClick);
  });
}

// Error text from a failed functions.invoke (the function answers { error: "..." }).
async function functionError(error) {
  try {
    const body = await error.context?.json();
    if (body?.error) return t(body.error);
  } catch { /* not JSON */ }
  return 'No se pudo enviar la jugada. Revisa tu conexión e inténtalo de nuevo.';
}

async function playMove(from, to) {
  const g = currentGame();
  const o = state.open;
  if (!g || !o || o.pending) return;
  const id = g.id;

  let promotion;
  const piece = o.chess.get(from);
  if (piece?.type === 'p' && (to[1] === '8' || to[1] === '1')) {
    o.pending = { ply: g.moves.length };  // lock the board while choosing
    promotion = await askPromotion();
    o.pending = null;
    if (state.open !== o) return;
    if (!promotion) { renderGame(); return; }
  }

  let move;
  try {
    move = o.chess.move({ from, to, promotion });
  } catch {
    renderGame();
    return;
  }

  // Optimistic: show the move right away; the server row replaces it.
  o.pending = { ply: g.moves.length, uci: move.lan };
  board.setPosition(o.chess.fen(), { lastMove: [move.from, move.to] });
  renderMoves(o.chess);

  const { data, error } = await client().functions.invoke('make-move', {
    body: { gameId: id, ply: g.moves.length, uci: move.lan },
  });
  if (state.open === o) o.pending = null;

  if (error) {
    banner('error', await functionError(error));
    if (state.open === o) renderGame(); // back to the last server position
    refetch(id);
    return;
  }
  banner('error', '');
  if (data?.game) handleRow(data.game);
  if (state.open === o) renderGame();
}

// ───────────────────────────── Clocks and timeout claims ─────────────────────────────

// Any participant may claim once the side to move is out of time; the database checks its own
// clock, so a claim that is a bit early (clock skew) just fails and is retried.
function claimTimeouts() {
  const now = Date.now();
  for (const g of state.games.values()) {
    if (g.status !== 'active' || !myColor(g)) continue;
    if (clockMs(g, g.turn) > 0) continue;
    if (now - (state.lastClaim.get(g.id) ?? 0) < CLAIM_RETRY_MS) continue;
    state.lastClaim.set(g.id, now);
    client().rpc('claim_online_timeout', { p_game_id: g.id }).then(({ error }) => {
      if (!error) refetch(g.id);
    });
  }
}

setInterval(() => {
  if (!state.me) return;
  renderClocks();
  claimTimeouts();
}, TICK_MS);

// Drop expired invitations from "Esperando tu respuesta".
setInterval(() => {
  if (state.me && [...state.games.values()].some((g) => g.status === 'invited')) render();
}, 15000);

// ───────────────────────────── Actions ─────────────────────────────

$('online-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const opponent = $('online-opponent').value;
  if (!opponent) {
    banner('error', 'Elige a tu oponente.');
    return;
  }
  const [minutes, increment] = $('online-time').value.split('+').map(Number);
  const ranked = button?.value === 'ranked';

  for (const b of event.target.querySelectorAll('button')) b.disabled = true;
  const { ok, data } = await rpc('invite_online_game', {
    p_opponent_id: opponent,
    p_color: $('online-color').value,
    p_minutes: minutes,
    p_increment_seconds: increment,
    p_ranked: ranked,
  });
  for (const b of event.target.querySelectorAll('button')) b.disabled = false;
  if (!ok) return;

  banner('error', '');
  banner('notice', `Invitación ${ranked ? 'Ranked' : 'Normal'} enviada a ${nameOf(opponent)}. El tablero se abrirá cuando acepte (vence en 10 minutos).`);
  refetch(data);
});

const LIST_ACTIONS = {
  accept: async (id) => {
    const { ok } = await rpc('respond_online_game', { p_game_id: id, p_accept: true });
    if (!ok) return;
    banner('error', '');
    await refetch(id);
    openGame(id);
  },
  decline: async (id) => {
    if ((await rpc('respond_online_game', { p_game_id: id, p_accept: false })).ok) {
      banner('notice', 'Invitación rechazada.');
      refetch(id);
    }
  },
  cancel: async (id) => {
    if ((await rpc('cancel_online_game', { p_game_id: id })).ok) {
      banner('notice', 'Invitación cancelada.');
      refetch(id);
    }
  },
  open: async (id) => openGame(id),
};

async function handleListClick(event) {
  const button = event.target.closest('button[data-online-action]');
  const action = LIST_ACTIONS[button?.dataset.onlineAction];
  if (!action) return;
  button.disabled = true;
  await action(Number(button.dataset.id));
  button.disabled = false;
}

$('pending').addEventListener('click', handleListClick);
$('online-games').addEventListener('click', handleListClick);

async function gameAction(name, params, confirmText) {
  const g = currentGame();
  if (!g) return;
  if (confirmText && !window.confirm(confirmText)) return;
  const { ok } = await rpc(name, { p_game_id: g.id, ...params });
  if (ok) {
    banner('error', '');
    refetch(g.id);
  }
}

$('on-resign').addEventListener('click', () => {
  const g = currentGame();
  const text = g && g.moves.length < 2
    ? '¿Abandonar la partida? Como aún no juegan ambos, se anula y no cuenta.'
    : '¿Seguro que quieres rendirte?';
  gameAction('resign_online_game', {}, text);
});
$('on-draw').addEventListener('click', () => gameAction('offer_online_draw', {}));
$('on-draw-accept').addEventListener('click', () => gameAction('respond_online_draw', { p_accept: true }));
$('on-draw-decline').addEventListener('click', () => gameAction('respond_online_draw', { p_accept: false }));
$('on-back').addEventListener('click', () => {
  closeGame();
  render();
});

// ───────────────────────────── Start ─────────────────────────────

// Runs on load and after every app.js refresh (sign-in, sign-out, actions).
async function sync() {
  if (!app() || !client()) return;
  const me = app().me?.id ?? null;
  renderOpponents();
  if (me === state.me) {
    render();
    return;
  }
  teardown();
  state.me = me;
  state.available = true;
  if (!me) {
    render();
    return;
  }
  await Promise.all([syncServerTime(), loadGames()]);
  if (state.me !== me || !state.available) return;
  subscribe();

  // Reopen the game that was open before a reload.
  let saved = null;
  try { saved = Number(sessionStorage.getItem(OPEN_KEY)); } catch { /* private mode */ }
  if (saved && state.games.get(saved)?.status === 'active') openGame(saved);
}

// Back from another tab or a sleeping laptop: Realtime may have missed updates.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.me) {
    syncServerTime();
    loadGames();
  }
});

window.addEventListener('app:refreshed', sync);
app()?.addPendingSource(pendingItems);
sync();
