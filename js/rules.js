// Tessera rules engine. Pure functions only (no DOM), so it runs in the browser and in node tests.
//
// Board: a 225 character string, row by row. '.' is empty, 'A'..'Z' is a normal tile,
// 'a'..'z' is a blank tile that was assigned that letter (worth 0 points).
// Racks and the bag are strings of letters, '?' is an unassigned blank.

export const SIZE = 15;
export const CELLS = SIZE * SIZE;
export const CENTER = 7 * SIZE + 7;
export const RACK_SIZE = 7;
export const FULL_RACK_BONUS = 40;
export const EMPTY_BOARD = '.'.repeat(CELLS);
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

// Premium squares. One eighth of the layout is listed; the rest comes from symmetry.
// DL / TL = letter x2 / x3, DW / TW = word x2 / x3.
const SEED = {
  '0,0': 'TL', '0,5': 'TW', '0,7': 'DL',
  '1,3': 'DW',
  '2,4': 'DL', '2,6': 'TL',
  '3,7': 'DW',
  '4,6': 'DL',
  '5,5': 'DW',
};

export const PREMIUM = (() => {
  const p = new Array(CELLS).fill('');
  for (const [key, kind] of Object.entries(SEED)) {
    const [r, c] = key.split(',').map(Number);
    for (const [a, b] of [[r, c], [c, r]]) {
      for (const rr of [a, SIZE - 1 - a]) {
        for (const cc of [b, SIZE - 1 - b]) p[rr * SIZE + cc] = kind;
      }
    }
  }
  return p;
})();

export const LETTER_VALUES = {
  A: 1, B: 4, C: 3, D: 2, E: 1, F: 4, G: 3, H: 3, I: 1, J: 9, K: 5, L: 2, M: 3,
  N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 2, V: 5, W: 4, X: 8, Y: 3, Z: 10, '?': 0,
};

export const DISTRIBUTION = {
  A: 9, B: 2, C: 3, D: 4, E: 12, F: 2, G: 3, H: 3, I: 8, J: 1, K: 1, L: 4, M: 2,
  N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 3, V: 2, W: 2, X: 1, Y: 2, Z: 1, '?': 2,
};

export const rowOf = (i) => Math.floor(i / SIZE);
export const colOf = (i) => i % SIZE;
export const idx = (r, c) => r * SIZE + c;

/** Points for a board or rack character. Blanks (lowercase or '?') score 0. */
export function tileValue(ch) {
  if (!ch || ch === '.' || ch === '?') return 0;
  if (ch >= 'a' && ch <= 'z') return 0;
  return LETTER_VALUES[ch] || 0;
}

export function rackValue(rack) {
  let s = 0;
  for (const ch of rack || '') s += tileValue(ch);
  return s;
}

/** Small seeded PRNG so tests are deterministic. */
export function makeRng(seed = Date.now()) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleString(str, rng = Math.random) {
  const a = str.split('');
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.join('');
}

export function newBag(rng = Math.random) {
  let s = '';
  for (const [ch, n] of Object.entries(DISTRIBUTION)) s += ch.repeat(n);
  return shuffleString(s, rng);
}

/** Removes letters from a rack string (multiset). Returns null if a letter is missing. */
export function removeFromRack(rack, letters) {
  const arr = (rack || '').split('');
  for (const ch of letters) {
    const k = arr.indexOf(ch);
    if (k < 0) return null;
    arr.splice(k, 1);
  }
  return arr.join('');
}

/** Rack letter used up by a board character: blanks come from '?'. */
export const rackCharFor = (ch) => (ch >= 'a' && ch <= 'z' ? '?' : ch);

/**
 * Checks a set of placements and works out every word formed and its score.
 * placements: [{ i: cellIndex, ch: 'A'..'Z' or 'a'..'z' for a blank }]
 * Returns { ok, error?, words: [{ word, cells, score }], score, bonus }.
 */
export function evaluateMove(board, placements) {
  const fail = (error) => ({ ok: false, error, words: [], score: 0, bonus: 0 });
  if (!placements || placements.length === 0) return fail('Place at least one tile.');

  const placed = new Map();
  for (const p of placements) {
    if (p.i < 0 || p.i >= CELLS) return fail('That square is off the board.');
    if (board[p.i] !== '.') return fail('That square is already taken.');
    if (placed.has(p.i)) return fail('Two tiles on one square.');
    if (!/^[A-Za-z]$/.test(p.ch)) return fail('Choose a letter for the blank tile.');
    placed.set(p.i, p.ch);
  }

  const at = (i) => (placed.has(i) ? placed.get(i) : board[i]);
  const filled = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE && at(idx(r, c)) !== '.';

  const rows = new Set(placements.map((p) => rowOf(p.i)));
  const cols = new Set(placements.map((p) => colOf(p.i)));
  let dir; // 'h' or 'v'
  if (placements.length === 1) dir = null;
  else if (rows.size === 1) dir = 'h';
  else if (cols.size === 1) dir = 'v';
  else return fail('Tiles must be in one row or one column.');

  const boardEmpty = !board.split('').some((ch) => ch !== '.');

  // Contiguity along the line (gaps may be filled by tiles already on the board).
  if (dir) {
    const fixed = dir === 'h' ? rowOf(placements[0].i) : colOf(placements[0].i);
    const along = placements.map((p) => (dir === 'h' ? colOf(p.i) : rowOf(p.i)));
    const lo = Math.min(...along);
    const hi = Math.max(...along);
    for (let k = lo; k <= hi; k++) {
      const r = dir === 'h' ? fixed : k;
      const c = dir === 'h' ? k : fixed;
      if (!filled(r, c)) return fail('Tiles must make one connected line with no gaps.');
    }
  }

  if (boardEmpty) {
    if (!placed.has(CENTER)) return fail('The first word must cover the centre star.');
    if (placements.length < 2) return fail('Words need at least two letters.');
  } else {
    const touches = placements.some((p) => {
      const r = rowOf(p.i);
      const c = colOf(p.i);
      return [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].some(
        ([rr, cc]) => rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE && board[idx(rr, cc)] !== '.',
      );
    });
    if (!touches) return fail('New tiles must connect to tiles already on the board.');
  }

  const wordThrough = (i, d) => {
    const dr = d === 'v' ? 1 : 0;
    const dc = d === 'h' ? 1 : 0;
    let r = rowOf(i);
    let c = colOf(i);
    while (filled(r - dr, c - dc)) { r -= dr; c -= dc; }
    const cells = [];
    while (filled(r, c)) { cells.push(idx(r, c)); r += dr; c += dc; }
    return cells;
  };

  const scoreCells = (cells) => {
    let sum = 0;
    let mult = 1;
    for (const i of cells) {
      let v = tileValue(at(i));
      if (placed.has(i)) {
        const prem = PREMIUM[i];
        if (prem === 'DL') v *= 2;
        else if (prem === 'TL') v *= 3;
        else if (prem === 'DW') mult *= 2;
        else if (prem === 'TW') mult *= 3;
      }
      sum += v;
    }
    return sum * mult;
  };

  const words = [];
  const seen = new Set();
  const addWord = (cells) => {
    if (cells.length < 2) return;
    const key = cells.join(',');
    if (seen.has(key)) return;
    seen.add(key);
    words.push({
      word: cells.map((i) => at(i).toUpperCase()).join(''),
      cells,
      score: scoreCells(cells),
    });
  };

  if (dir) {
    addWord(wordThrough(placements[0].i, dir));
    const cross = dir === 'h' ? 'v' : 'h';
    for (const p of placements) addWord(wordThrough(p.i, cross));
  } else {
    addWord(wordThrough(placements[0].i, 'h'));
    addWord(wordThrough(placements[0].i, 'v'));
  }

  if (words.length === 0) return fail('Words need at least two letters.');

  const bonus = placements.length === RACK_SIZE ? FULL_RACK_BONUS : 0;
  const score = words.reduce((s, w) => s + w.score, 0) + bonus;
  return { ok: true, words, score, bonus };
}

export function applyPlacements(board, placements) {
  const a = board.split('');
  for (const p of placements) a[p.i] = p.ch;
  return a.join('');
}

// ---------------------------------------------------------------------------
// Game state. Stored as one JSON object per game.

const now = () => Date.now();

export function createGame({ id, host, settings = {}, rng = Math.random }) {
  const t = now();
  return {
    id,
    createdAt: t,
    updatedAt: t,
    createdBy: host.id,
    status: 'waiting',
    settings: { dictionary: 'friendly', hotseat: false, ...settings },
    players: [{ id: host.id, name: host.name, score: 0, rack: '', away: 0 }],
    board: EMPTY_BOARD,
    bag: newBag(rng),
    turn: 0,
    version: 0,
    scoreless: 0,
    log: [],
    lastMove: null,
    seed: Math.floor(rng() * 1e9),
  };
}

/** Normalises a game read back from storage (Firebase drops empty arrays and strings). */
export function normalizeGame(g) {
  if (!g) return g;
  g.players = Array.isArray(g.players) ? g.players : Object.values(g.players || {});
  g.players.forEach((p) => {
    p.rack = p.rack || '';
    p.score = p.score || 0;
    p.away = p.away || 0;
  });
  g.board = g.board || EMPTY_BOARD;
  g.bag = g.bag || '';
  g.log = Array.isArray(g.log) ? g.log : Object.values(g.log || {});
  g.settings = g.settings || {};
  g.turn = g.turn || 0;
  g.version = g.version || 0;
  g.scoreless = g.scoreless || 0;
  if (g.lastMove) g.lastMove.cells = g.lastMove.cells || [];
  return g;
}

export function addPlayer(game, player) {
  if (game.status !== 'waiting') throw new Error('This game has already started.');
  if (game.players.some((p) => p.id === player.id)) return game;
  if (game.players.length >= MAX_PLAYERS) throw new Error('This game is full (4 players).');
  game.players.push({ id: player.id, name: player.name, score: 0, rack: '', away: 0 });
  touch(game);
  return game;
}

export function removePlayer(game, playerId) {
  if (game.status !== 'waiting') throw new Error('You cannot leave a game in progress.');
  game.players = game.players.filter((p) => p.id !== playerId);
  touch(game);
  return game;
}

export function startGame(game, rng = Math.random) {
  if (game.status !== 'waiting') throw new Error('This game has already started.');
  if (game.players.length < MIN_PLAYERS) throw new Error('You need at least two players.');
  // Random seating order.
  const order = game.players.map((p, k) => ({ p, k: rng() }));
  order.sort((a, b) => a.k - b.k);
  game.players = order.map((o) => o.p);
  for (const p of game.players) {
    p.rack = game.bag.slice(0, RACK_SIZE);
    game.bag = game.bag.slice(RACK_SIZE);
  }
  game.status = 'playing';
  game.turn = 0;
  game.startedAt = now();
  game.log.push({ t: 'start', at: now() });
  touch(game);
  return game;
}

function touch(game) {
  game.version = (game.version || 0) + 1;
  game.updatedAt = now();
}

function nextTurn(game) {
  game.turn = (game.turn + 1) % game.players.length;
}

function pushLog(game, entry) {
  game.log.push({ ...entry, at: now() });
  if (game.log.length > 300) game.log = game.log.slice(-300);
}

function checkTurn(game, playerIndex) {
  if (game.status !== 'playing') throw new Error('This game is not in progress.');
  if (game.turn !== playerIndex) throw new Error("It's not your turn.");
}

export function applyPlay(game, playerIndex, placements) {
  checkTurn(game, playerIndex);
  const result = evaluateMove(game.board, placements);
  if (!result.ok) throw new Error(result.error);
  const player = game.players[playerIndex];
  const rack = removeFromRack(player.rack, placements.map((p) => rackCharFor(p.ch)));
  if (rack === null) throw new Error('Those tiles are not on your rack.');

  game.board = applyPlacements(game.board, placements);
  player.score += result.score;
  const need = RACK_SIZE - rack.length;
  player.rack = rack + game.bag.slice(0, need);
  game.bag = game.bag.slice(need);
  game.scoreless = 0;
  game.lastMove = { p: playerIndex, cells: placements.map((p) => p.i), score: result.score };
  pushLog(game, {
    t: 'play', p: playerIndex, s: result.score, b: result.bonus,
    w: result.words.map((w) => `${w.word}:${w.score}`),
  });

  if (player.rack.length === 0 && game.bag.length === 0) {
    finishGame(game, playerIndex);
  } else {
    nextTurn(game);
  }
  touch(game);
  return result;
}

export function applyPass(game, playerIndex, reason = 'pass', extra = {}) {
  checkTurn(game, playerIndex);
  game.scoreless += 1;
  game.lastMove = null;
  pushLog(game, { t: reason, p: playerIndex, ...extra });
  endIfStalled(game);
  touch(game);
}

export function applySwap(game, playerIndex, letters, rng = Math.random) {
  checkTurn(game, playerIndex);
  if (!letters || letters.length === 0) throw new Error('Pick at least one tile to swap.');
  if (game.bag.length < letters.length) throw new Error('Not enough tiles left in the bag to swap.');
  const player = game.players[playerIndex];
  const rack = removeFromRack(player.rack, letters.split(''));
  if (rack === null) throw new Error('Those tiles are not on your rack.');
  const drawn = game.bag.slice(0, letters.length);
  game.bag = shuffleString(game.bag.slice(letters.length) + letters, rng);
  player.rack = rack + drawn;
  game.scoreless += 1;
  game.lastMove = null;
  pushLog(game, { t: 'swap', p: playerIndex, n: letters.length });
  endIfStalled(game);
  touch(game);
}

function endIfStalled(game) {
  if (game.scoreless >= game.players.length * 2) finishGame(game, -1);
  else nextTurn(game);
}

/** Ends the game. outIndex is the player who used their last tile, or -1. */
export function finishGame(game, outIndex = -1) {
  let pool = 0;
  game.players.forEach((p, k) => {
    if (k === outIndex) return;
    const v = rackValue(p.rack);
    p.score -= v;
    pool += v;
  });
  if (outIndex >= 0) game.players[outIndex].score += pool;
  game.status = 'finished';
  game.endedAt = now();
  const best = Math.max(...game.players.map((p) => p.score));
  game.winners = game.players.map((p, k) => (p.score === best ? k : -1)).filter((k) => k >= 0);
  pushLog(game, { t: 'end', p: outIndex });
}

export function endGameEarly(game, playerIndex) {
  if (game.status !== 'playing') throw new Error('This game is not in progress.');
  pushLog(game, { t: 'stop', p: playerIndex });
  finishGame(game, -1);
  touch(game);
}

export function markAway(game, playerIndex) {
  if (game.status !== 'playing') return;
  game.players[playerIndex].away = (game.players[playerIndex].away || 0) + 1;
  game.updatedAt = now();
}
