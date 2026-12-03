const START_RATING = 1200;
const K_FACTOR = 32;
const RECENT_GAMES = 20;

// Score for [white, black] per result notation.
const SCORES = {
  '1-0': [1, 0],
  '0-1': [0, 1],
  '1/2-1/2': [0.5, 0.5],
};

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function validationError(match) {
  if (!match || typeof match !== 'object') return 'not an object';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(match.date ?? '')) return 'date must be YYYY-MM-DD';
  if (typeof match.white !== 'string' || !match.white.trim()) return 'missing white';
  if (typeof match.black !== 'string' || !match.black.trim()) return 'missing black';
  if (match.white.trim().toLowerCase() === match.black.trim().toLowerCase()) return 'white and black are the same player';
  if (!(match.result in SCORES)) return 'result must be "1-0", "0-1" or "1/2-1/2"';
  return null;
}

function expectedScore(rating, opponentRating) {
  return 1 / (1 + 10 ** ((opponentRating - rating) / 400));
}

function computeLeaderboard(matches) {
  // Names are matched case-insensitively; the first spelling seen is displayed.
  const players = new Map();
  const playerFor = (name) => {
    const key = name.trim().toLowerCase();
    if (!players.has(key)) {
      players.set(key, { name: name.trim(), rating: START_RATING, wins: 0, draws: 0, losses: 0 });
    }
    return players.get(key);
  };

  // Chronological order; games on the same day keep their order in the file.
  const ordered = matches
    .map((match, index) => ({ match, index }))
    .sort((a, b) => a.match.date.localeCompare(b.match.date) || a.index - b.index)
    .map(({ match }) => match);

  const games = ordered.map((match) => {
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

    return { ...match, white: white.name, black: black.name, whiteDelta, blackDelta };
  });

  const standings = [...players.values()].sort((a, b) => b.rating - a.rating);
  return { standings, games };
}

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
    return `<tr>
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
  const label = { '1-0': '1 – 0', '0-1': '0 – 1', '1/2-1/2': '½ – ½' };
  $('games').innerHTML = recent.map((g) => `<li>
    <span class="date">${escapeHtml(g.date)}</span>
    <span class="player white-side">♔ ${escapeHtml(g.white)} ${formatDelta(g.whiteDelta)}</span>
    <span class="result">${label[g.result]}</span>
    <span class="player">♚ ${escapeHtml(g.black)} ${formatDelta(g.blackDelta)}</span>
  </li>`).join('');
}

function renderSummary(standings, games) {
  if (games.length === 0) {
    $('summary').textContent = 'No games recorded yet.';
    return;
  }
  const last = games[games.length - 1].date;
  $('summary').textContent = `${games.length} games · ${standings.length} players · last game ${last}`;
}

function showBanner(id, message) {
  $(id).textContent = message;
  $(id).hidden = false;
}

async function main() {
  let data;
  try {
    const response = await fetch('matches.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
    if (!Array.isArray(data)) throw new Error('matches.json must be an array');
  } catch (err) {
    $('summary').textContent = '';
    showBanner('error', `Could not load matches.json: ${err.message}`);
    return;
  }

  const invalid = [];
  const valid = data.filter((match, i) => {
    const error = validationError(match);
    if (error) invalid.push(`entry #${i + 1}: ${error}`);
    return !error;
  });
  if (invalid.length > 0) {
    showBanner('warning', `Skipped ${invalid.length} invalid ${invalid.length === 1 ? 'entry' : 'entries'} — ${invalid.join('; ')}`);
  }

  const { standings, games } = computeLeaderboard(valid);
  renderSummary(standings, games);
  renderStandings(standings);
  renderGames(games);
}

main();
