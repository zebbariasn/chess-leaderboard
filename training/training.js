// Training: a daily set of puzzles (the same for everyone) and the full catalog for practice.
// Isolated from the leaderboard: app.js only shares its Supabase client (window.chessSupabase).
// Delete training/, its tags in index.html and the migrations to remove it. See docs/training.md.
//
// Views inside the tab (data-tr-view): home → daily | category → solver.
import { Chess } from 'chess.js';
import { createBoard } from './board.js';

const $ = (id) => document.getElementById(id);

const CATEGORIES = ['tactic', 'opening', 'endgame'];
const CATEGORY_TITLES = { tactic: 'Tácticas', opening: 'Aperturas', endgame: 'Finales' };
const CATEGORY_SINGULAR = { tactic: 'Táctica', opening: 'Apertura', endgame: 'Final' };
const CATEGORY_BLURB = {
  tactic: 'Horquillas, clavadas, mates y sacrificios del medio juego.',
  opening: 'Trampas y trucos de las primeras jugadas, por apertura.',
  endgame: 'Finales de torres, peones y dama.',
};
const STATUS_LABEL = { todo: 'Pendiente', solved: 'Resuelto', failed: 'Con errores', solution: 'Solución vista' };
const PAGE_SIZE = 24;
const OPPONENT_DELAY = 600;   // ms before the opponent replies
const WRONG_MOVE_MS = 700;    // how long a wrong move stays on the board

// Generic Lichess themes: not shown as chips nor offered as filters (same list as training_filters()).
const HIDDEN_THEMES = new Set(['short', 'long', 'veryLong', 'oneMove', 'opening', 'middlegame', 'endgame',
  'advantage', 'crushing', 'equality', 'master', 'masterVsMaster', 'superGM']);

// Dev-only: ?trainingDemo=1 uses these real puzzles from the seed instead of the database,
// so every view works before the migration is applied.
const DEMO = [
  { id: '7Jji3', category: 'tactic', rating: 976, themes: ['advantage', 'attackingF2F7', 'fork', 'middlegame', 'short'], opening_tags: ['Benoni_Defense', 'Benoni_Defense_Hromadka_System'], fen: 'rnbq1r1k/pp2p2p/6p1/2p5/2Bb4/2N2NQ1/PP4PP/R1B1K2R w KQ - 3 14', moves: 'f3g5 d4f2 g3f2 f8f2' },
  { id: 'LF6un', category: 'tactic', rating: 859, themes: ['mate', 'mateIn1', 'middlegame', 'oneMove'], opening_tags: ['Caro-Kann_Defense', 'Caro-Kann_Defense_Rasa-Studier_Gambit'], fen: 'r3q2r/pp1nR2k/2p2p1p/3P3Q/8/2N3R1/PPP3PP/6K1 b - - 0 18', moves: 'e8e7 h5f5' },
  { id: 'LF6lb', category: 'tactic', rating: 1139, themes: ['crushing', 'fork', 'long', 'middlegame'], opening_tags: [], fen: '6k1/5p1p/p4qp1/3b1B2/PB1p4/6N1/1P4rP/R3RK2 b - - 1 30', moves: 'g6f5 e1e8 g8g7 g3h5 g7g6 h5f6' },
  { id: '7JjZa', category: 'tactic', rating: 1450, themes: ['advantage', 'master', 'middlegame', 'short'], opening_tags: [], fen: 'r2qb3/1prkn3/p2bNpP1/2p1p2Q/3pP3/P2P3R/1PP3PP/R1B3K1 b - - 2 23', moves: 'd7e6 h5g4 f6f5 e4f5' },
  { id: 'yTuFW', category: 'opening', rating: 972, themes: ['kingsideAttack', 'mate', 'mateIn1', 'oneMove', 'opening'], opening_tags: ['Sicilian_Defense', 'Sicilian_Defense_Open'], fen: 'r1b1k2r/ppqp1ppp/4p3/2b5/2Q1P1n1/2NB4/PPP2PPP/R1B2RK1 w kq - 8 10', moves: 'c3b5 c7h2' },
  { id: 'rX8LT', category: 'opening', rating: 1342, themes: ['mate', 'mateIn1', 'oneMove', 'opening'], opening_tags: ['Pirc_Defense', 'Pirc_Defense_Byrne_Variation'], fen: 'r1bq3r/pppnpkbp/4B1p1/6B1/6n1/2N2N2/PPP2PPP/R2QK2R b KQ - 0 10', moves: 'f7e6 d1d5' },
  { id: 'DazaB', category: 'opening', rating: 1305, themes: ['advantage', 'fork', 'opening', 'short'], opening_tags: ['Italian_Game', 'Italian_Game_Anti-Fried_Liver_Defense'], fen: 'r1bq2kr/1n1p2p1/p1p2n1p/1p2N3/1b2PP2/2NP4/P1PB2PP/R2QK2R b KQ - 1 13', moves: 'd7d6 e5c6 d8c7 c6b4' },
  { id: 'f3UxW', category: 'opening', rating: 1073, themes: ['advantage', 'fork', 'opening', 'short'], opening_tags: ['Nimzowitsch_Defense', 'Nimzowitsch_Defense_Scandinavian_Variation'], fen: 'r2qkb1r/ppp1n1pp/5p2/1N2Pb2/3p4/8/PPnK1Q1P/1RB2BNR b kq - 1 13', moves: 'd8d5 b5c7 e8d8 c7d5' },
  { id: 'rX9XM', category: 'opening', rating: 822, themes: ['backRankMate', 'mate', 'mateIn2', 'opening', 'short'], opening_tags: ['Kings_Gambit_Accepted', 'Kings_Gambit_Accepted_Allgaier_Gambit'], fen: 'rnb1kb1r/ppppnQ2/2q4p/8/4P2P/3P4/PPP3P1/RNB2R1K b - - 2 13', moves: 'e8d8 f7f8 h8f8 f1f8' },
  { id: 'v5kcA', category: 'endgame', rating: 953, themes: ['crushing', 'endgame', 'master', 'rookEndgame', 'short', 'skewer'], opening_tags: [], fen: '4r3/8/3k4/8/8/8/3K4/2R5 b - - 11 61', moves: 'd6e5 c1e1 e5f4 e1e8' },
  { id: '7Jk7T', category: 'endgame', rating: 1309, themes: ['crushing', 'discoveredAttack', 'endgame', 'long'], opening_tags: [], fen: '6k1/p3Rpp1/bp1N3p/3P4/r5P1/5P2/7P/7K w - - 0 32', moves: 'e7a7 a4a1 h1g2 a6f1 g2g1 a1a7' },
  { id: 'v5kUz', category: 'endgame', rating: 1360, themes: ['advantage', 'endgame', 'short'], opening_tags: [], fen: '2r3k1/p4p1p/1q3bp1/3p4/8/P2QPN1P/5PP1/3R2K1 w - - 0 24', moves: 'd3d5 c8d8 d5d8 f6d8' },
  { id: '7Jjf4', category: 'endgame', rating: 1083, themes: ['advantage', 'endgame', 'hangingPiece', 'long'], opening_tags: [], fen: '4r1k1/5pp1/5P1p/8/3r4/1P3Q1P/P1q1p1P1/1R2R2K b - - 0 31', moves: 'c2b1 e1b1 e2e1r b1e1 e8e1 h1h2' },
];

const state = {
  client: null,
  session: null,
  myPlayerId: null,
  setUp: true,      // false while the training migration is not applied
  daily: [],        // today's puzzles
  totals: {},       // category → number of puzzles
  status: {},       // puzzle id → { status, mistakes, category }
  standings: [],
  cat: null,        // category view: { category, filter, hideDone, offset, rows, total, filters }
  context: null,    // where the solver was opened from: { kind: 'daily' } | { kind: 'category', seen: Set }
  current: null,    // solver state (see openPuzzle)
};

const isDemo = new URLSearchParams(location.search).has('trainingDemo');

// ───────── Supabase client (shared with app.js) ─────────

async function getClient() {
  if (window.chessSupabase) return window.chessSupabase;
  // Fallback if app.js ever stops sharing it.
  const [{ createClient }, { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY }] = await Promise.all([
    import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'),
    import('../config.js'),
  ]);
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { flowType: 'implicit' } });
}

// ───────── Data sources: the database, or the demo puzzles ─────────

const isMissing = (error) =>
  error && (error.code === 'PGRST202' || error.code === 'PGRST205' || error.code === '42P01' ||
            /does not exist|Could not find/i.test(error.message || ''));

const sortByRating = (a, b) => a.rating - b.rating || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const after = (p, cursor) => !cursor || p.rating > cursor.rating || (p.rating === cursor.rating && p.id > cursor.id);
const matchesFilter = (p, filter) =>
  !filter || (p.category === 'opening' ? p.opening_tags?.[0] === filter : p.themes.includes(filter));

const demoApi = {
  async daily() {
    return CATEGORIES.flatMap((c) => DEMO.filter((p) => p.category === c).slice(0, c === 'tactic' ? 3 : 2).sort(sortByRating));
  },
  async totals() {
    return Object.fromEntries(CATEGORIES.map((c) => [c, DEMO.filter((p) => p.category === c).length]));
  },
  async filters(category) {
    const counts = new Map();
    for (const p of DEMO.filter((x) => x.category === category)) {
      const values = category === 'opening' ? [p.opening_tags?.[0]] : p.themes.filter((t) => !HIDDEN_THEMES.has(t));
      for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
    }
    return [...counts].map(([value, n]) => ({ value, n })).sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
  },
  async catalog({ category, filter, exclude = [], offset = 0, limit = PAGE_SIZE, cursor = null }) {
    const skip = new Set(exclude);
    const all = DEMO.filter((p) => p.category === category && matchesFilter(p, filter) && !skip.has(p.id) && after(p, cursor))
      .sort(sortByRating);
    return { rows: all.slice(offset, offset + limit), total: all.length };
  },
};

const dbApi = {
  async totals() {
    const { data, error } = await state.client.rpc('training_categories');
    if (error) throw error;
    return Object.fromEntries((data || []).map((r) => [r.category, r.total]));
  },
  async filters(category) {
    const { data, error } = await state.client.rpc('training_filters', { p_category: category });
    if (error) throw error;
    return data || [];
  },
  async catalog({ category, filter, exclude = [], offset = 0, limit = PAGE_SIZE, cursor = null }) {
    const { data, error } = await state.client.rpc('training_catalog', {
      p_category: category,
      p_filter: filter || null,
      p_exclude: exclude,
      p_offset: offset,
      p_limit: limit,
      p_after_rating: cursor?.rating ?? null,
      p_after_id: cursor?.id ?? null,
    });
    if (error) throw error;
    return { rows: data || [], total: data?.[0]?.total ?? 0 };
  },
};

const api = isDemo ? demoApi : dbApi;

// ───────── Progress: the database when signed in, this browser when signed out ─────────

const LOCAL_KEY = 'training:progress';
function loadLocal() {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || {}; } catch { return {}; }
}
function saveLocal() {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state.status)); } catch { /* private mode */ }
}

const statusFromAttempt = (a) => (a.used_solution ? 'solution' : a.mistakes > 0 ? 'failed' : 'solved');
const signedIn = () => Boolean(state.session) && !isDemo;

async function loadProgress() {
  state.myPlayerId = null;
  if (!signedIn()) { state.status = loadLocal(); return; }

  state.status = {};
  const { data: me } = await state.client
    .from('players').select('id').eq('user_id', state.session.user.id).maybeSingle();
  state.myPlayerId = me?.id ?? null;
  if (!state.myPlayerId) return;

  // Every attempt of mine, 1000 rows per request (the API's page size).
  for (let from = 0; ; from += 1000) {
    const { data, error } = await state.client
      .from('puzzle_attempts')
      .select('puzzle_id, solved, mistakes, used_solution, puzzles(category)')
      .eq('player_id', state.myPlayerId)
      .range(from, from + 999);
    if (error) { console.warn('[training] could not load progress', error.message); return; }
    for (const a of data) {
      state.status[a.puzzle_id] = { status: statusFromAttempt(a), mistakes: a.mistakes, category: a.puzzles?.category };
    }
    if (data.length < 1000) return;
  }
}

const statusOf = (id) => state.status[id]?.status || 'todo';
const doneIds = () => Object.keys(state.status);
const doneIn = (category) => Object.values(state.status).filter((s) => s.category === category).length;

async function loadStandings() {
  state.standings = [];
  if (!state.setUp || isDemo) return;
  const { data, error } = await state.client.rpc('training_standings');
  if (!error) state.standings = data || [];
}

async function refresh() {
  try {
    // daily_puzzles doubles as the check that the training migration is applied.
    const daily = isDemo ? { data: await demoApi.daily() } : await state.client.rpc('daily_puzzles');
    state.setUp = !isMissing(daily.error);
    if (!state.setUp) { renderNotSetUp(); return; }
    if (daily.error) throw daily.error;
    state.daily = daily.data || [];
    state.totals = await api.totals();
    await Promise.all([loadProgress(), loadStandings()]);
    $('training-message').hidden = true;
    $('training-signed-out').hidden = signedIn();
    renderHome();
    renderStandings();
    if (currentView() === 'daily') renderDaily();
    if (currentView() === 'category') await renderCategory();
  } catch (err) {
    console.warn('[training]', err);
    showMessage('No se pudo cargar el entrenamiento. Inténtalo de nuevo en un momento.');
  }
}

// ───────── Views ─────────

function show(view) {
  if (state.setUp) $('training-message').hidden = true;
  for (const el of document.querySelectorAll('[data-tr-view]')) el.hidden = el.dataset.trView !== view;
  $('tr-promotion').hidden = true;
  if (view !== 'solver') state.current = null;
}
const currentView = () => document.querySelector('[data-tr-view]:not([hidden])')?.dataset.trView ?? null;

function showMessage(text) {
  $('training-message').textContent = text;
  $('training-message').hidden = false;
}

function renderNotSetUp() {
  show(null);
  $('training-signed-out').hidden = true;
  showMessage('El entrenamiento aún no está configurado. Vuelve pronto.');
}

// ───────── Labels ─────────

// Display labels for Lichess themes. Unknown themes fall back to a readable English phrase.
const THEME_LABELS = {
  mate: 'Jaque mate', mateIn1: 'Mate en 1', mateIn2: 'Mate en 2', mateIn3: 'Mate en 3',
  mateIn4: 'Mate en 4', mateIn5: 'Mate en 5',
  fork: 'Horquilla', pin: 'Clavada', skewer: 'Ensartada', sacrifice: 'Sacrificio',
  discoveredAttack: 'Ataque descubierto', discoveredCheck: 'Jaque descubierto', doubleCheck: 'Jaque doble',
  deflection: 'Desviación', attraction: 'Atracción', clearance: 'Despeje', interference: 'Interferencia',
  intermezzo: 'Jugada intermedia', quietMove: 'Jugada tranquila', zugzwang: 'Zugzwang',
  hangingPiece: 'Pieza colgada', trappedPiece: 'Pieza atrapada', capturingDefender: 'Captura del defensor',
  defensiveMove: 'Jugada defensiva', exposedKing: 'Rey expuesto', advancedPawn: 'Peón avanzado',
  promotion: 'Coronación', underPromotion: 'Subpromoción', enPassant: 'Al paso',
  kingsideAttack: 'Ataque en el flanco de rey', queensideAttack: 'Ataque en el flanco de dama',
  attackingF2F7: 'Ataque a f2/f7', xRayAttack: 'Ataque de rayos X', castling: 'Enroque',
  rookEndgame: 'Final de torres', pawnEndgame: 'Final de peones', queenEndgame: 'Final de damas',
  bishopEndgame: 'Final de alfiles', knightEndgame: 'Final de caballos', queenRookEndgame: 'Final de dama y torre',
  backRankMate: 'Mate del pasillo', smotheredMate: 'Mate ahogado', arabianMate: 'Mate árabe',
  anastasiaMate: 'Mate de Anastasia', bodenMate: 'Mate de Boden', dovetailMate: 'Mate de cola de milano',
  hookMate: 'Mate del gancho', operaMate: 'Mate de la ópera', pillsburysMate: 'Mate de Pillsbury',
  epauletteMate: 'Mate de charreteras', swallowstailMate: 'Mate de cola de golondrina',
  vukovicMate: 'Mate de Vuković', doubleBishopMate: 'Mate de los dos alfiles', cornerMate: 'Mate de esquina',
  balestraMate: 'Mate de Balestra', triangleMate: 'Mate del triángulo',
};
// Fallback: "someTheme" → "Some theme".
function themeLabel(theme) {
  if (THEME_LABELS[theme]) return THEME_LABELS[theme];
  const words = theme.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
}
// "Kings_Gambit_Accepted" → "Kings Gambit Accepted" (opening names stay in English).
const openingLabel = (tag) => tag.replace(/_/g, ' ');
const filterLabel = (category, value) => (category === 'opening' ? openingLabel(value) : themeLabel(value));

function chips(puzzle) {
  const list = puzzle.category === 'opening' && puzzle.opening_tags?.length
    ? [openingLabel(puzzle.opening_tags[0])]
    : [];
  for (const t of puzzle.themes || []) if (!HIDDEN_THEMES.has(t)) list.push(themeLabel(t));
  return list.slice(0, 3);
}

// ───────── Home: daily card + catalog by category ─────────

function myStanding() {
  return state.standings.find((row) => row.player_id === state.myPlayerId);
}

function renderHome() {
  const done = state.daily.filter((p) => statusOf(p.id) !== 'todo').length;
  const total = state.daily.length;
  $('tr-daily-progress').textContent = `${done} / ${total} resueltos`;
  $('tr-daily-card').classList.toggle('tr-daily-done', total > 0 && done === total);

  const streak = myStanding()?.streak ?? 0;
  $('tr-daily-streak').textContent = !signedIn() ? '' : streak ? `🔥 racha de ${streak} ${streak === 1 ? 'día' : 'días'}` : 'Resuelve uno para iniciar una racha';

  const grid = $('tr-categories');
  grid.textContent = '';
  for (const category of CATEGORIES) {
    const totalIn = state.totals[category] ?? 0;
    const doneCount = Math.min(doneIn(category), totalIn);

    const card = document.createElement('div');
    card.className = 'tr-category card';
    card.innerHTML = `
      <button type="button" class="tr-category-open">
        <span class="tr-category-title"></span>
        <span class="muted small tr-category-blurb"></span>
      </button>
      <span class="tr-category-count small"></span>
      <span class="tr-bar"><i></i></span>
      <span class="tr-category-actions">
        <button type="button" class="secondary tr-browse">Explorar</button>
        <button type="button" class="tr-continue">Continuar →</button>
      </span>`;
    card.querySelector('.tr-category-title').textContent = CATEGORY_TITLES[category];
    card.querySelector('.tr-category-blurb').textContent = CATEGORY_BLURB[category];
    card.querySelector('.tr-category-count').textContent = `${doneCount} / ${totalIn} resueltos`;
    card.querySelector('.tr-bar i').style.width = totalIn ? `${(doneCount / totalIn) * 100}%` : '0';
    const browse = () => openCategory(category);
    card.querySelector('.tr-category-open').addEventListener('click', browse);
    card.querySelector('.tr-browse').addEventListener('click', browse);
    const cont = card.querySelector('.tr-continue');
    cont.disabled = totalIn > 0 && doneCount >= totalIn;
    cont.addEventListener('click', () => continueCategory(category));
    grid.appendChild(card);
  }
}

function renderStandings() {
  const body = $('training-standings');
  if (!state.standings.length) {
    body.innerHTML = '<tr><td colspan="3" class="empty">Nadie ha entrenado aún. Sé el primero.</td></tr>';
    return;
  }
  body.textContent = '';
  for (const row of state.standings) {
    const tr = document.createElement('tr');
    if (row.player_id === state.myPlayerId) tr.className = 'me';
    tr.innerHTML = '<td class="left name"></td><td class="rating"></td><td></td>';
    tr.children[0].textContent = row.display_name;
    tr.children[1].textContent = row.streak ? `🔥 ${row.streak}` : '0';
    tr.children[2].textContent = String(row.solved_today);
    body.appendChild(tr);
  }
}

function goHome() {
  show('home');
  renderHome();
  renderStandings();
}

// ───────── Puzzle cards (daily list and catalog) ─────────

function card(puzzle, onOpen) {
  const status = statusOf(puzzle.id);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `tr-card tr-${status}`;
  button.dataset.puzzle = puzzle.id;

  const top = document.createElement('span');
  top.className = 'tr-card-top';
  const rating = document.createElement('span');
  rating.className = 'tr-rating';
  rating.textContent = puzzle.rating;
  const badge = document.createElement('span');
  badge.className = 'tr-status';
  badge.textContent = STATUS_LABEL[status];
  top.append(rating, badge);

  const themes = document.createElement('span');
  themes.className = 'tr-chips';
  for (const c of chips(puzzle)) {
    const chip = document.createElement('span');
    chip.className = 'tr-chip';
    chip.textContent = c;
    themes.appendChild(chip);
  }
  button.append(top, themes);
  button.addEventListener('click', onOpen);
  return button;
}

// ───────── Daily list ─────────

function renderDaily() {
  const list = $('training-list');
  list.textContent = '';
  const done = state.daily.filter((p) => statusOf(p.id) !== 'todo').length;
  $('training-progress').textContent = `${done} de ${state.daily.length} resueltos`;

  for (const category of CATEGORIES) {
    const items = state.daily.filter((p) => p.category === category);
    if (!items.length) continue;
    const group = document.createElement('div');
    group.className = 'tr-group';
    const title = document.createElement('h3');
    title.textContent = CATEGORY_TITLES[category];
    const grid = document.createElement('div');
    grid.className = 'tr-cards';
    for (const puzzle of items) grid.appendChild(card(puzzle, () => openDailyPuzzle(puzzle.id)));
    group.append(title, grid);
    list.appendChild(group);
  }
}

function openDaily() {
  show('daily');
  renderDaily();
}

function openDailyPuzzle(id) {
  state.context = { kind: 'daily' };
  openPuzzle(state.daily.find((p) => p.id === id));
}

// ───────── Category (catalog) ─────────

async function openCategory(category, { hideDone = false } = {}) {
  const same = state.cat?.category === category;
  state.cat = {
    category,
    filter: same ? state.cat.filter : '',
    hideDone: same ? state.cat.hideDone : hideDone,
    offset: 0,
    rows: [],
    total: 0,
    filters: same ? state.cat.filters : null,
  };
  show('category');
  $('tr-cat-title').textContent = CATEGORY_TITLES[category];
  $('tr-filter-label').textContent = category === 'opening' ? 'Apertura' : 'Tema';
  $('tr-cat-list').textContent = '';
  await renderCategory();
}

async function renderCategory() {
  const cat = state.cat;
  if (!cat) return;
  $('tr-hide-done').checked = cat.hideDone;

  if (!cat.filters) {
    try { cat.filters = await api.filters(cat.category); } catch (err) { console.warn('[training]', err); cat.filters = []; }
  }
  const select = $('tr-filter');
  select.textContent = '';
  const all = new Option(cat.category === 'opening' ? 'Todas las aperturas' : 'Todos los temas', '');
  select.appendChild(all);
  for (const f of cat.filters) select.appendChild(new Option(`${filterLabel(cat.category, f.value)} (${f.n})`, f.value));
  select.value = cat.filter;

  const request = Symbol('page');
  cat.request = request;
  let page;
  try {
    page = await api.catalog({
      category: cat.category,
      filter: cat.filter,
      exclude: cat.hideDone ? doneIds() : [],
      offset: cat.offset,
    });
  } catch (err) {
    console.warn('[training]', err);
    showMessage('No se pudieron cargar los ejercicios. Inténtalo de nuevo en un momento.');
    return;
  }
  if (cat.request !== request) return; // a newer page was asked for meanwhile
  // Hiding done puzzles can leave this page empty: step back.
  if (!page.rows.length && cat.offset > 0) {
    cat.offset = Math.max(0, cat.offset - PAGE_SIZE);
    await renderCategory();
    return;
  }
  cat.rows = page.rows;
  cat.total = page.total;

  const list = $('tr-cat-list');
  list.textContent = '';
  for (const puzzle of cat.rows) list.appendChild(card(puzzle, () => openCategoryPuzzle(puzzle)));
  if (!cat.rows.length) {
    const empty = document.createElement('p');
    empty.className = 'muted tr-empty';
    empty.textContent = cat.hideDone ? 'Ya resolviste todos los ejercicios de aquí. 🎉' : 'Ningún ejercicio coincide con este filtro.';
    list.appendChild(empty);
  }

  const pages = Math.max(1, Math.ceil(cat.total / PAGE_SIZE));
  const pageNo = Math.floor(cat.offset / PAGE_SIZE) + 1;
  $('tr-page').textContent = `Página ${pageNo} de ${pages}`;
  $('tr-prev').disabled = cat.offset === 0;
  $('tr-more').disabled = cat.offset + PAGE_SIZE >= cat.total;
  $('tr-cat-count').textContent = `${Math.min(doneIn(cat.category), state.totals[cat.category] ?? 0)} / ${state.totals[cat.category] ?? 0} resueltos`;
  $('tr-continue').disabled = cat.hideDone && !cat.rows.length;
}

function openCategoryPuzzle(puzzle) {
  state.context = { kind: 'category', seen: new Set() };
  openPuzzle(puzzle);
}

// Next puzzle of the category view's list (same filter and "Hide done"), after `cursor`.
async function nextInCategory(cursor) {
  const cat = state.cat;
  const exclude = cat.hideDone ? [...new Set([...doneIds(), ...state.context.seen])] : [];
  const { rows } = await api.catalog({ category: cat.category, filter: cat.filter, exclude, limit: 1, cursor });
  return rows[0] ?? null;
}

// "Continue": the easiest puzzle of the category I haven't done yet.
async function continueCategory(category) {
  if (state.cat?.category !== category) await openCategory(category, { hideDone: true });
  state.context = { kind: 'category', seen: new Set() };
  const cat = state.cat;
  const { rows } = await api.catalog({ category, filter: cat.filter, exclude: doneIds(), limit: 1 });
  if (rows[0]) openPuzzle(rows[0]);
  else { show('category'); await renderCategory(); }
}

$('tr-filter').addEventListener('change', (event) => {
  state.cat.filter = event.target.value;
  state.cat.offset = 0;
  renderCategory();
});
$('tr-hide-done').addEventListener('change', (event) => {
  state.cat.hideDone = event.target.checked;
  state.cat.offset = 0;
  renderCategory();
});
$('tr-prev').addEventListener('click', () => {
  state.cat.offset = Math.max(0, state.cat.offset - PAGE_SIZE);
  renderCategory();
});
$('tr-more').addEventListener('click', () => {
  state.cat.offset += PAGE_SIZE;
  renderCategory();
});
$('tr-continue').addEventListener('click', () => continueCategory(state.cat.category));
$('tr-daily-card').addEventListener('click', openDaily);
for (const el of document.querySelectorAll('[data-tr-home]')) el.addEventListener('click', goHome);

// ───────── Solver ─────────

const board = createBoard($('training-board'), {
  canMove: (square) => {
    const s = state.current;
    if (!s || s.locked || s.finished) return false;
    return s.chess.get(square)?.color === s.playerColor;
  },
  targets: (square) => {
    const s = state.current;
    if (!s) return [];
    return [...new Set(s.chess.moves({ square, verbose: true }).map((m) => m.to))];
  },
  onMove: (from, to) => handleUserMove(from, to),
});

function setSolverMessage(text, tone = '') {
  const el = $('tr-solver-message');
  el.textContent = text;
  el.className = `tr-solver-message ${tone}`;
}

const sideName = (color) => (color === 'w' ? 'blancas' : 'negras');
const parseUci = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function openPuzzle(puzzle) {
  if (!puzzle) return;
  show('solver');
  if (state.context?.kind === 'category') state.context.seen.add(puzzle.id);

  const chess = new Chess(puzzle.fen);
  const playerColor = chess.turn() === 'w' ? 'b' : 'w'; // the opponent moves first
  state.current = {
    puzzle,
    chess,
    playerColor,
    solution: puzzle.moves.split(' '),
    ply: 0,
    mistakes: 0,
    usedSolution: false,
    locked: true,
    finished: false,
    token: Symbol('puzzle'), // invalidates pending timers when another puzzle opens
  };

  const daily = state.context?.kind === 'daily';
  const index = daily ? state.daily.findIndex((p) => p.id === puzzle.id) : -1;
  $('tr-back').textContent = daily ? '← Entrenamiento diario' : `← ${CATEGORY_TITLES[puzzle.category]}`;
  $('tr-solver-title').textContent = `${CATEGORY_SINGULAR[puzzle.category]} · ${puzzle.rating}`;
  $('tr-solver-chips').textContent = chips(puzzle).join(' · ');
  $('tr-next').hidden = daily && index >= state.daily.length - 1;
  $('tr-next').disabled = false;
  $('tr-hint').disabled = false;
  $('tr-solution').disabled = false;
  board.setOrientation(playerColor === 'w' ? 'white' : 'black');
  board.setPosition(puzzle.fen);
  setSolverMessage('Mira la jugada del oponente…');

  playOpponent();
}

async function playOpponent() {
  const s = state.current;
  const token = s.token;
  s.locked = true;
  await wait(OPPONENT_DELAY);
  if (state.current?.token !== token) return;
  const { from, to, promotion } = parseUci(s.solution[s.ply]);
  s.chess.move({ from, to, promotion });
  s.ply += 1;
  await board.animateMove(from, to, s.chess.fen());
  if (state.current?.token !== token) return;
  s.locked = false;
  setSolverMessage(`Tu turno: encuentra la mejor jugada para las ${sideName(s.playerColor)}.`);
}

// Pawn reaching the last rank: ask which piece (resolves to 'q' | 'r' | 'b' | 'n', or null).
function askPromotion() {
  const picker = $('tr-promotion');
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

async function handleUserMove(from, to) {
  const s = state.current;
  if (!s || s.locked || s.finished) return;
  const token = s.token;

  const piece = s.chess.get(from);
  let promotion;
  if (piece?.type === 'p' && (to[1] === '8' || to[1] === '1')) {
    s.locked = true;
    promotion = await askPromotion();
    if (state.current?.token !== token) return;
    s.locked = false;
    if (!promotion) { board.setPosition(s.chess.fen()); return; }
  }

  const fenBefore = s.chess.fen();
  let move;
  try {
    move = s.chess.move({ from, to, promotion });
  } catch {
    board.setPosition(fenBefore);
    return;
  }

  const uci = from + to + (promotion || '');
  const isLast = s.ply === s.solution.length - 1;
  const correct = uci === s.solution[s.ply] || (isLast && s.chess.isCheckmate());

  if (!correct) {
    s.mistakes += 1;
    s.locked = true;
    board.setPosition(s.chess.fen(), { wrong: [from, to] });
    setSolverMessage('No es la mejor jugada. Inténtalo de nuevo.', 'bad');
    await wait(WRONG_MOVE_MS);
    if (state.current?.token !== token) return;
    s.chess.undo();
    board.setPosition(s.chess.fen(), { lastMove: lastMoveOf(s) });
    s.locked = false;
    return;
  }

  s.ply += 1;
  board.setPosition(s.chess.fen(), { lastMove: [move.from, move.to] });
  if (s.ply >= s.solution.length) {
    finish();
    return;
  }
  setSolverMessage('¡Buena jugada! Sigue así…', 'good');
  await playOpponent();
}

function lastMoveOf(s) {
  const history = s.chess.history({ verbose: true });
  const last = history[history.length - 1];
  return last ? [last.from, last.to] : null;
}

$('tr-hint').addEventListener('click', () => {
  const s = state.current;
  if (!s || s.locked || s.finished) return;
  s.mistakes += 1;
  board.setHint(parseUci(s.solution[s.ply]).from);
  setSolverMessage('Pista: mueve la pieza resaltada.');
});

$('tr-solution').addEventListener('click', async () => {
  const s = state.current;
  if (!s || s.finished) return;
  const token = s.token;
  s.usedSolution = true;
  s.locked = true;
  $('tr-hint').disabled = true;
  $('tr-solution').disabled = true;
  setSolverMessage('Solución:');
  while (s.ply < s.solution.length) {
    await wait(OPPONENT_DELAY);
    if (state.current?.token !== token) return;
    const { from, to, promotion } = parseUci(s.solution[s.ply]);
    s.chess.move({ from, to, promotion });
    s.ply += 1;
    await board.animateMove(from, to, s.chess.fen());
  }
  finish();
});

async function finish() {
  const s = state.current;
  s.finished = true;
  s.locked = true;
  $('tr-hint').disabled = true;
  $('tr-solution').disabled = true;

  const status = s.usedSolution ? 'solution' : s.mistakes > 0 ? 'failed' : 'solved';
  const text = {
    solved: '¡Resuelto! 🎉',
    failed: `Resuelto, con ${s.mistakes} ${s.mistakes === 1 ? 'error' : 'errores'}.`,
    solution: 'Esa era la solución. Prueba con el siguiente.',
  }[status];
  setSolverMessage(text, status === 'solution' ? '' : 'good');

  // Only the first finish of a puzzle counts.
  if (state.status[s.puzzle.id]) return;
  state.status[s.puzzle.id] = { status, mistakes: s.mistakes, category: s.puzzle.category };

  if (!signedIn()) { saveLocal(); return; }
  if (!state.setUp) return;
  const { error } = await state.client.rpc('submit_puzzle_attempt', {
    p_puzzle_id: s.puzzle.id,
    p_solved: !s.usedSolution,
    p_mistakes: s.mistakes,
    p_used_solution: s.usedSolution,
  });
  if (error) console.warn('[training] could not save the attempt', error.message);
  else loadStandings();
}

async function back() {
  if (state.context?.kind === 'category') {
    show('category');
    await renderCategory();
  } else {
    openDaily();
  }
}

$('tr-back').addEventListener('click', back);
$('tr-next').addEventListener('click', async () => {
  const s = state.current;
  if (!s) return back();
  if (state.context?.kind === 'daily') {
    const next = state.daily[state.daily.findIndex((p) => p.id === s.puzzle.id) + 1];
    return next ? openPuzzle(next) : back();
  }
  $('tr-next').disabled = true;
  try {
    const next = await nextInCategory({ rating: s.puzzle.rating, id: s.puzzle.id });
    if (state.current !== s) return; // the player moved on meanwhile
    if (next) openPuzzle(next);
    else { await back(); showMessage('Ese era el último ejercicio de esta lista.'); }
  } catch (err) {
    console.warn('[training]', err);
    $('tr-next').disabled = false;
  }
});

// ───────── Start ─────────

(async () => {
  state.client = await getClient();
  const { data } = await state.client.auth.getSession();
  state.session = data.session;
  show('home');
  await refresh();

  state.client.auth.onAuthStateChange((_event, session) => {
    const changed = (session?.user?.id ?? null) !== (state.session?.user?.id ?? null);
    state.session = session;
    if (changed) setTimeout(refresh, 0); // never await Supabase calls inside this callback
  });
})().catch((err) => console.warn('[training] disabled', err));
