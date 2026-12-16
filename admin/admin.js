// Admin panel ("Admin" tab): games, online games, players and the audit log. See docs/admin.md.
//
// Shares app.js's Supabase client (window.chessSupabase) and signed-in player (window.chessApp).
// Only admins see it (views.js hides the tab, this module the section), but the real check is in
// the database: every admin_* RPC and the admin-users Edge Function verify players.is_admin.
// All database text (names, emails) is rendered with textContent, never as HTML.

const $ = (id) => document.getElementById(id);
const main = document.querySelector('main');

const PAGE_SIZE = 50;
const LOG_SIZE = 100;
const PENDING_COUNTS_AFTER_MS = 48 * 3600 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAB_KEY = 'admin:tab';
const TABS = ['matches', 'players', 'log'];

const STATUS_LABEL = {
  pending: 'Pendiente', confirmed: 'Confirmada', rejected: 'Rechazada', cancelled: 'Anulada',
  invited: 'Invitación', active: 'En curso', aborted: 'Anulada',
};
const RESULT_LABEL = { '1-0': '1-0', '0-1': '0-1', '1/2-1/2': '½-½' };
const RESULT_OPTIONS = [['1-0', 'Ganaron las blancas'], ['0-1', 'Ganaron las negras'], ['1/2-1/2', 'Tablas']];
const ACTION_LABEL = {
  record_match: 'Registró una partida',
  confirm_match: 'Confirmó una partida',
  reject_match: 'Rechazó una partida',
  cancel_match: 'Anuló una partida',
  restore_match: 'Restauró una partida',
  edit_match: 'Editó una partida',
  abort_online_game: 'Anuló una partida online',
  rename_player: 'Renombró a un jugador',
  grant_admin: 'Hizo admin a un jugador',
  revoke_admin: 'Quitó el rol de admin',
  set_player_email: 'Cambió el correo de vinculación',
  create_account: 'Creó una cuenta',
  set_password: 'Restableció una contraseña',
};
const FIELD_LABEL = {
  played_on: 'fecha', white_id: 'blancas', black_id: 'negras', result: 'resultado', status: 'estado',
  display_name: 'nombre', email: 'correo', is_admin: 'admin', linked: 'vinculada a jugador existente',
};

const state = {
  tab: 'matches',
  page: 0,
  total: 0,
  matches: [],
  online: [],
  players: [],      // admin_list_players rows (with emails)
  seq: 0,           // ignores responses of superseded loads
};

const client = () => window.chessSupabase;
const app = () => window.chessApp;
const t = (message) => app()?.translateError(message) ?? message;
const banner = (kind, message) => app()?.showBanner(kind, message);
const nameOf = (id) => app()?.playerName(id) ?? 'Desconocido';
const isAdmin = () => Boolean(app()?.me?.is_admin);
const visible = () => isAdmin() && main.dataset.view === 'admin';

const isMissing = (error) =>
  error && (error.code === 'PGRST202' || error.code === 'PGRST205' || error.code === '42P01'
            || /does not exist|Could not find/i.test(error.message || ''));

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Small DOM builder: text always goes through textContent.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'data') Object.assign(node.dataset, value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const actionButton = (label, act, id, secondary = true, extra = {}) =>
  el('button', { type: 'button', class: secondary ? 'secondary' : '', text: label, data: { act, id: String(id) }, ...extra });

function emptyRow(tbody, columns, text) {
  tbody.replaceChildren(el('tr', {}, el('td', { class: 'empty', colSpan: columns, text })));
}

function formatWhen(iso) {
  return new Date(iso).toLocaleString('es-CL', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function reportError(error) {
  banner('error', isMissing(error)
    ? 'El panel de administración aún no está disponible: falta aplicar la migración de la base de datos.'
    : t(error.message));
}

// Error text from a failed functions.invoke (the function answers { error: "..." }).
async function functionError(error) {
  try {
    const body = await error.context?.json();
    if (body?.error) return t(body.error);
  } catch { /* not JSON */ }
  return 'No se pudo contactar al servidor. Revisa tu conexión e inténtalo de nuevo.';
}

// ───────────────────────────── Loading ─────────────────────────────

async function load() {
  if (!visible()) return;
  const seq = ++state.seq;
  const loaders = {
    matches: () => Promise.all([loadMatches(seq), loadOnline(seq)]),
    players: () => loadPlayers(seq),
    log: () => loadLog(seq),
  };
  await loaders[state.tab]();
}

async function loadMatches(seq) {
  const status = $('adm-status').value;
  const player = $('adm-player').value;
  let query = client()
    .from('matches')
    .select('id, played_on, white_id, black_id, result, status, reported_by, created_at', { count: 'exact' })
    .order('played_on', { ascending: false })
    .order('id', { ascending: false })
    .range(state.page * PAGE_SIZE, state.page * PAGE_SIZE + PAGE_SIZE - 1);
  if (status) query = query.eq('status', status);
  if (UUID_RE.test(player)) query = query.or(`white_id.eq.${player},black_id.eq.${player}`);

  const { data, error, count } = await query;
  if (seq !== state.seq) return;
  if (error) {
    reportError(error);
    return;
  }
  state.matches = data;
  state.total = count ?? data.length;
  // A filter change (or a cancelled game) can leave the page empty: go back to the last one.
  if (data.length === 0 && state.page > 0 && state.total > 0) {
    state.page = Math.floor((state.total - 1) / PAGE_SIZE);
    await loadMatches(seq);
    return;
  }
  renderMatches();
}

async function loadOnline(seq) {
  const { data, error } = await client()
    .from('online_games')
    .select('id, white_id, black_id, ranked, status, base_ms, increment_ms, moves, created_at, expires_at')
    .in('status', ['invited', 'active'])
    .order('created_at', { ascending: false });
  if (seq !== state.seq) return;
  if (error) {
    // Without the online play migration there's nothing to list.
    state.online = [];
    if (!isMissing(error)) reportError(error);
  } else {
    state.online = data;
  }
  renderOnline();
}

async function loadPlayers(seq) {
  const { data, error } = await client().rpc('admin_list_players');
  if (seq !== state.seq) return;
  if (error) {
    reportError(error);
    return;
  }
  state.players = data;
  renderPlayers();
}

async function loadLog(seq) {
  const { data, error } = await client().rpc('admin_list_actions', { p_limit: LOG_SIZE });
  if (seq !== state.seq) return;
  if (error) {
    reportError(error);
    return;
  }
  renderLog(data);
}

// ───────────────────────────── Rendering ─────────────────────────────

function renderPlayerFilter() {
  const select = $('adm-player');
  const current = select.value;
  const players = [...(app()?.players ?? [])]
    .sort((a, b) => a.display_name.localeCompare(b.display_name, 'es'));
  select.replaceChildren(
    el('option', { value: '', text: 'Todos' }),
    ...players.map((p) => el('option', { value: p.id, text: p.display_name })),
  );
  select.value = players.some((p) => p.id === current) ? current : '';
}

function statusText(m) {
  const label = STATUS_LABEL[m.status] ?? m.status;
  if (m.status !== 'pending') return label;
  const left = Date.parse(m.created_at) + PENDING_COUNTS_AFTER_MS - Date.now();
  if (left <= 0) return `${label} · ya cuenta`;
  const hours = Math.floor(left / 3600000);
  const minutes = Math.ceil(left / 60000);
  return `${label} · cuenta sola en ${hours >= 1 ? `${hours} h` : `${minutes} min`}`;
}

function matchActions(m) {
  const buttons = [];
  if (m.status === 'pending') {
    buttons.push(actionButton('Confirmar', 'confirm', m.id, false));
    buttons.push(actionButton('Rechazar', 'reject', m.id));
  }
  buttons.push(actionButton('Editar', 'edit', m.id));
  if (m.status === 'cancelled' || m.status === 'rejected') buttons.push(actionButton('Restaurar', 'restore', m.id));
  if (m.status !== 'cancelled') buttons.push(actionButton('Anular', 'cancel', m.id));
  return buttons;
}

function renderMatches() {
  const tbody = $('adm-matches');
  if (state.matches.length === 0) {
    emptyRow(tbody, 7, 'No hay partidas con estos filtros.');
  } else {
    tbody.replaceChildren(...state.matches.map((m) => el('tr', { class: `adm-status-${m.status}` },
      el('td', { class: 'left date', text: m.played_on }),
      el('td', { class: 'left', text: nameOf(m.white_id) }),
      el('td', { class: 'left', text: nameOf(m.black_id) }),
      el('td', { text: RESULT_LABEL[m.result] ?? m.result }),
      el('td', { class: 'left', text: statusText(m) }),
      el('td', { class: 'left muted', text: m.reported_by ? nameOf(m.reported_by) : '—' }),
      el('td', { class: 'left' }, el('span', { class: 'adm-actions' }, matchActions(m))),
    )));
  }
  const from = state.total === 0 ? 0 : state.page * PAGE_SIZE + 1;
  const to = Math.min(state.total, (state.page + 1) * PAGE_SIZE);
  $('adm-page').textContent = state.total ? `${from}–${to} de ${state.total}` : '';
  $('adm-count').textContent = `${state.total} ${state.total === 1 ? 'partida' : 'partidas'}`;
  $('adm-prev').disabled = state.page === 0;
  $('adm-next').disabled = to >= state.total;
}

function renderOnline() {
  const list = $('adm-online');
  if (state.online.length === 0) {
    list.replaceChildren(el('li', { class: 'empty', text: 'No hay partidas online en curso ni invitaciones abiertas.' }));
    return;
  }
  list.replaceChildren(...state.online.map((g) => {
    const time = `${g.base_ms / 60000}+${g.increment_ms / 1000}`;
    const status = g.status === 'active'
      ? `En curso · ${g.moves.length} ${g.moves.length === 1 ? 'jugada' : 'jugadas'}`
      : Date.parse(g.expires_at) <= Date.now() ? 'Invitación vencida' : 'Invitación';
    return el('li', { class: 'adm-online-item' },
      el('span', {},
        el('b', { text: nameOf(g.white_id) }), ' (blancas) vs ', el('b', { text: nameOf(g.black_id) }), ' (negras)',
        el('span', { class: 'muted small', text: ` · ${g.ranked ? 'Ranked' : 'Normal'} · ${time} · ${status}` })),
      actionButton('Anular', 'abort', g.id));
  }));
}

function renderPlayers() {
  const tbody = $('adm-players');
  if (state.players.length === 0) {
    emptyRow(tbody, 6, 'Aún no hay jugadores.');
    return;
  }
  const me = app()?.me?.id;
  tbody.replaceChildren(...state.players.map((p) => {
    const actions = [actionButton('Renombrar', 'rename', p.id)];
    if (p.has_account) {
      actions.push(p.is_admin
        ? actionButton('Quitar admin', 'revoke-admin', p.id, true,
          p.id === me ? { disabled: true, title: 'No puedes quitarte tu propio rol de administrador' } : {})
        : actionButton('Hacer admin', 'grant-admin', p.id));
      actions.push(actionButton('Restablecer contraseña', 'password', p.id));
    } else {
      actions.push(actionButton('Correo de vinculación', 'email', p.id));
      actions.push(actionButton('Crear cuenta', 'prefill', p.id));
    }
    return el('tr', {},
      el('td', { class: 'left name' }, p.display_name, p.id === me ? el('span', { class: 'muted', text: ' (tú)' }) : null),
      el('td', { class: 'left adm-email', text: p.email ?? '—' }),
      el('td', { text: p.has_account ? 'Sí' : 'No' }),
      el('td', { text: p.is_admin ? 'Sí' : '—' }),
      el('td', { text: String(p.games_played) }),
      el('td', { class: 'left' }, el('span', { class: 'adm-actions' }, actions)));
  }));
}

function formatValue(key, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'sí' : 'no';
  if (key === 'status') return (STATUS_LABEL[value] ?? value).toLowerCase();
  if (key === 'result') return RESULT_LABEL[value] ?? value;
  if (typeof value === 'string' && UUID_RE.test(value)) return nameOf(value);
  return String(value);
}

function describeTarget(entry) {
  if (entry.target_type === 'player') return nameOf(entry.target_id);
  if (entry.target_type === 'online_game') {
    const before = entry.details?.before ?? {};
    const players = before.white_id ? `: ${nameOf(before.white_id)} vs ${nameOf(before.black_id)}` : '';
    return `partida online #${entry.target_id}${players}`;
  }
  return `partida #${entry.target_id}`;
}

// "resultado: 1-0 → ½-½" for each changed field (or just the new value when there's no "before").
function describeChanges(details) {
  const before = details?.before ?? {};
  const after = details?.after ?? {};
  return Object.keys(after)
    .filter((key) => FIELD_LABEL[key] && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => (key in before
      ? `${FIELD_LABEL[key]}: ${formatValue(key, before[key])} → ${formatValue(key, after[key])}`
      : `${FIELD_LABEL[key]}: ${formatValue(key, after[key])}`))
    .join(' · ');
}

function renderLog(entries) {
  const list = $('adm-log');
  if (entries.length === 0) {
    list.replaceChildren(el('li', { class: 'empty', text: 'Aún no hay acciones registradas.' }));
    return;
  }
  list.replaceChildren(...entries.map((entry) => {
    const changes = describeChanges(entry.details);
    return el('li', { class: 'adm-log-item' },
      el('span', { class: 'date', text: formatWhen(entry.created_at) }),
      el('span', {},
        el('b', { text: entry.admin_name }), ` · ${ACTION_LABEL[entry.action] ?? entry.action}: `,
        describeTarget(entry),
        changes ? el('span', { class: 'muted small adm-log-changes', text: changes }) : null));
  }));
}

function setTab(tab) {
  state.tab = TABS.includes(tab) ? tab : 'matches';
  for (const button of document.querySelectorAll('[data-adm-tab]')) {
    button.setAttribute('aria-selected', String(button.dataset.admTab === state.tab));
  }
  for (const panel of document.querySelectorAll('[data-adm-panel]')) {
    panel.hidden = panel.dataset.admPanel !== state.tab;
  }
  try { sessionStorage.setItem(TAB_KEY, state.tab); } catch { /* private mode */ }
}

// ───────────────────────────── Dialog (edit forms) ─────────────────────────────

let dialogSave = null;

// fields: [{ name, label, type: 'text' | 'email' | 'date' | 'select', value, options, attrs }]
// onSave(values) → error message (string) to show in the dialog, or nothing to close it.
function openDialog({ title, hint = '', fields, onSave }) {
  $('adm-dialog-title').textContent = title;
  $('adm-dialog-hint').textContent = hint;
  $('adm-dialog-error').hidden = true;
  $('adm-dialog-fields').replaceChildren(...fields.map((f) => {
    const input = f.type === 'select'
      ? el('select', { name: f.name, required: true },
        f.options.map(([value, label]) => el('option', { value, text: label })))
      : el('input', { name: f.name, type: f.type ?? 'text', autocomplete: 'off', ...f.attrs });
    input.value = f.value ?? '';
    return el('label', {}, f.label, input);
  }));
  dialogSave = onSave;
  $('adm-dialog').showModal();
  $('adm-dialog-fields').querySelector('input, select')?.focus();
}

$('adm-dialog-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity() || !dialogSave) return;
  const values = Object.fromEntries(new FormData(form));
  const buttons = form.querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  const error = await dialogSave(values);
  buttons.forEach((b) => { b.disabled = false; });
  if (error) {
    $('adm-dialog-error').textContent = error;
    $('adm-dialog-error').hidden = false;
    return;
  }
  $('adm-dialog').close();
});
$('adm-dialog-cancel').addEventListener('click', () => $('adm-dialog').close());
$('adm-dialog').addEventListener('close', () => {
  dialogSave = null;
  $('adm-dialog-fields').replaceChildren(); // drop typed passwords
});

// ───────────────────────────── Actions ─────────────────────────────

// Runs an RPC; on success shows the notice and refreshes everything (ranking included).
async function rpcAction(name, params, notice) {
  const { error } = await client().rpc(name, params);
  if (error) return t(error.message);
  banner('error', '');
  banner('notice', notice);
  await app().refresh(); // fires app:refreshed → load()
  return null;
}

async function withButton(button, run) {
  button.disabled = true;
  const error = await run();
  button.disabled = false;
  if (error) banner('error', error);
}

const playerOptions = () => [...(app()?.players ?? [])]
  .sort((a, b) => a.display_name.localeCompare(b.display_name, 'es'))
  .map((p) => [p.id, p.display_name]);

const MATCH_ACTIONS = {
  confirm: (m) => rpcAction('admin_set_match_status', { p_match_id: m.id, p_status: 'confirmed' },
    'Partida confirmada.'),
  reject: (m) => (window.confirm(`¿Rechazar la partida #${m.id}? No contará para el ranking.`)
    ? rpcAction('admin_set_match_status', { p_match_id: m.id, p_status: 'rejected' }, 'Partida rechazada.')
    : null),
  cancel: (m) => (window.confirm(`¿Anular la partida #${m.id}? Dejará de contar para el ranking. Podrás restaurarla después.`)
    ? rpcAction('admin_set_match_status', { p_match_id: m.id, p_status: 'cancelled' }, 'Partida anulada.')
    : null),
  restore: (m) => (window.confirm(`¿Restaurar la partida #${m.id} como confirmada? Volverá a contar para el ranking.`)
    ? rpcAction('admin_set_match_status', { p_match_id: m.id, p_status: 'confirmed' }, 'Partida restaurada.')
    : null),
  edit: (m) => {
    openDialog({
      title: `Editar la partida #${m.id}`,
      hint: 'El estado no cambia. El ranking se recalcula con los nuevos datos.',
      fields: [
        { name: 'white', label: 'Blancas', type: 'select', options: playerOptions(), value: m.white_id },
        { name: 'black', label: 'Negras', type: 'select', options: playerOptions(), value: m.black_id },
        { name: 'result', label: 'Resultado', type: 'select', options: RESULT_OPTIONS, value: m.result },
        { name: 'date', label: 'Fecha', type: 'date', value: m.played_on, attrs: { required: true, max: today() } },
      ],
      onSave: (v) => {
        if (v.white === v.black) return 'Las blancas y las negras deben ser jugadores distintos.';
        return rpcAction('admin_update_match', {
          p_match_id: m.id, p_white_id: v.white, p_black_id: v.black, p_result: v.result, p_played_on: v.date,
        }, 'Partida actualizada.');
      },
    });
    return null;
  },
};

$('adm-matches').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-act]');
  const m = state.matches.find((row) => String(row.id) === button?.dataset.id);
  const action = MATCH_ACTIONS[button?.dataset.act];
  if (m && action) withButton(button, () => action(m));
});

$('adm-online').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-act="abort"]');
  const g = state.online.find((row) => String(row.id) === button?.dataset.id);
  if (!g) return;
  const text = `¿Anular la partida online entre ${nameOf(g.white_id)} y ${nameOf(g.black_id)}? `
    + 'Termina de inmediato, sin resultado, y no cuenta para el ranking.';
  if (!window.confirm(text)) return;
  withButton(button, () => rpcAction('admin_abort_online_game', { p_game_id: g.id }, 'Partida online anulada.'));
});

async function invokeAdminUsers(body) {
  const { data, error } = await client().functions.invoke('admin-users', { body });
  return error ? { error: await functionError(error) } : { data };
}

const PLAYER_ACTIONS = {
  rename: (p) => {
    openDialog({
      title: `Renombrar a ${p.display_name}`,
      fields: [{ name: 'name', label: 'Nombre visible', value: p.display_name,
        attrs: { required: true, minLength: 2, maxLength: 30 } }],
      onSave: (v) => rpcAction('admin_rename_player', { p_player_id: p.id, p_name: v.name }, 'Nombre actualizado.'),
    });
    return null;
  },
  'grant-admin': (p) => (window.confirm(`¿Hacer admin a ${p.display_name}? Podrá editar partidas, jugadores y cuentas.`)
    ? rpcAction('admin_set_admin', { p_player_id: p.id, p_is_admin: true }, `${p.display_name} ahora es admin.`)
    : null),
  'revoke-admin': (p) => (window.confirm(`¿Quitarle el rol de admin a ${p.display_name}?`)
    ? rpcAction('admin_set_admin', { p_player_id: p.id, p_is_admin: false }, `${p.display_name} ya no es admin.`)
    : null),
  email: (p) => {
    openDialog({
      title: `Correo de vinculación de ${p.display_name}`,
      hint: 'Cuando alguien cree una cuenta con este correo, quedará vinculada a este jugador y a su historial. Déjalo vacío para quitarlo.',
      fields: [{ name: 'email', label: 'Correo @ccs.cl', type: 'email', value: p.email ?? '',
        attrs: { placeholder: 'nombre@ccs.cl' } }],
      onSave: (v) => rpcAction('admin_set_player_email', { p_player_id: p.id, p_email: v.email },
        v.email ? 'Correo de vinculación guardado.' : 'Correo de vinculación eliminado.'),
    });
    return null;
  },
  prefill: (p) => {
    $('adm-create-email').value = p.email ?? '';
    $('adm-create-name').value = p.display_name;
    $('adm-create-password').value = '';
    $('adm-create-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $(p.email ? 'adm-create-password' : 'adm-create-email').focus({ preventScroll: true });
    return null;
  },
  password: (p) => {
    openDialog({
      title: `Restablecer la contraseña de ${p.display_name}`,
      hint: 'Compártela por un canal privado y pídele que la cambie desde su menú al iniciar sesión.',
      fields: [{ name: 'password', label: 'Nueva contraseña temporal',
        attrs: { required: true, minLength: 8, maxLength: 72, spellcheck: 'false' } }],
      onSave: async (v) => {
        const { error } = await invokeAdminUsers({ action: 'set_password', playerId: p.id, password: v.password });
        if (error) return error;
        banner('error', '');
        banner('notice', `Contraseña de ${p.display_name} actualizada.`);
        await load();
        return null;
      },
    });
    return null;
  },
};

$('adm-players').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-act]');
  const p = state.players.find((row) => row.id === button?.dataset.id);
  const action = PLAYER_ACTIONS[button?.dataset.act];
  if (p && action) withButton(button, () => action(p));
});

$('adm-create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('adm-create-email').value.trim().toLowerCase();
  if (!email.endsWith('@ccs.cl')) {
    banner('error', t('Email must be a @ccs.cl address'));
    return;
  }
  const button = event.submitter ?? event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  const { data, error } = await invokeAdminUsers({
    action: 'create',
    email,
    displayName: $('adm-create-name').value,
    password: $('adm-create-password').value,
  });
  button.disabled = false;
  if (error) {
    banner('error', error);
    return;
  }
  $('adm-create-form').reset();
  banner('error', '');
  const name = data?.player?.display_name ?? email;
  banner('notice', data?.linked
    ? `Cuenta creada y vinculada a ${name}, que conserva su historial. Ya puede iniciar sesión.`
    : `Cuenta creada para ${name}. Ya puede iniciar sesión.`);
  await app().refresh();
});

// ───────────────────────────── Start ─────────────────────────────

for (const button of document.querySelectorAll('[data-adm-tab]')) {
  button.addEventListener('click', () => {
    setTab(button.dataset.admTab);
    load();
  });
}

$('adm-status').addEventListener('change', () => { state.page = 0; load(); });
$('adm-player').addEventListener('change', () => { state.page = 0; load(); });
$('adm-prev').addEventListener('click', () => { state.page = Math.max(0, state.page - 1); load(); });
$('adm-next').addEventListener('click', () => { state.page += 1; load(); });

// Load when the Admin tab is opened.
let lastView = main.dataset.view;
new MutationObserver(() => {
  if (main.dataset.view === lastView) return;
  lastView = main.dataset.view;
  if (visible()) load();
}).observe(main, { attributes: true, attributeFilter: ['data-view'] });

// Runs after every app.js refresh (sign-in, sign-out, actions).
function sync() {
  const admin = isAdmin();
  $('admin-section').hidden = !admin;
  if (!admin) {
    if ($('adm-dialog').open) $('adm-dialog').close();
    state.players = [];
    $('adm-players').replaceChildren();
    $('adm-log').replaceChildren();
    return;
  }
  renderPlayerFilter();
  load();
}

let savedTab = 'matches';
try { savedTab = sessionStorage.getItem(TAB_KEY) || savedTab; } catch { /* private mode */ }
setTab(savedTab);
window.addEventListener('app:refreshed', sync);
if (app()) sync();
