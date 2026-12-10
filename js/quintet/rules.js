// Quintet rules engine. Pure functions only (no DOM), so it runs in the browser and in node tests.
//
// Cards are two characters: rank then suit. Ranks A 2-9 T(10) J Q K, suits S H C D.
// Hands, the deck and the discard pile are strings of cards joined together.
//
// Board: 100 cells, row by row. '.' is an open space, 'a' 'b' 'c' is a chip of side 0, 1 or 2.
// The four corners are free spaces that count for every side and never hold a chip.
// The board is stored padded to 225 characters so the shared database rules, written for
// the word game, accept it. Only the first 100 characters mean anything.

export const TYPE = 'quintet';
export const N = 10;
export const CELLS = N * N;
export const STORED_LENGTH = 225;
export const EMPTY_BOARD = '.'.repeat(CELLS) + '#'.repeat(STORED_LENGTH - CELLS);
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
export const LINE = 5;
export const SIDE_CHARS = 'abc';

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
export const SUITS = ['S', 'H', 'C', 'D'];
export const RED_SUITS = new Set(['H', 'D']);
export const WILD = new Set(['JC', 'JD']); // place a chip on any open space
export const REMOVE = new Set(['JH', 'JS']); // take an opposing chip off the board
export const CORNERS = [0, N - 1, CELLS - N, CELLS - 1];
const CORNER_SET = new Set(CORNERS);

export const isCorner = (i) => CORNER_SET.has(i);
export const isJack = (card) => card[0] === 'J';
export const isWild = (card) => WILD.has(card);
export const isRemove = (card) => REMOVE.has(card);
export const isRed = (card) => RED_SUITS.has(card[1]);
export const rankLabel = (card) => (card[0] === 'T' ? '10' : card[0]);
export const rowOf = (i) => Math.floor(i / N);
export const colOf = (i) => i % N;
export const idx = (r, c) => r * N + c;

/** Splits a string of cards into an array of two character cards. */
export const cardsOf = (s) => (s ? s.match(/../g) || [] : []);

// Board layouts. Every card except the jacks appears twice, and the four corners are free.
// Each game records which layout it was dealt on, so a game in progress keeps its board.
const BOARD_RANKS = RANKS.filter((r) => r !== 'J');

/** Layout 1, the first board: ranks in order across the top half, turned round below. */
function rankLayout() {
  const cells = new Array(CELLS).fill('**');
  let k = 0;
  for (let i = 0; i < CELLS / 2; i++) {
    if (isCorner(i)) continue;
    const card = BOARD_RANKS[Math.floor(k / SUITS.length)] + SUITS[k % SUITS.length];
    cells[i] = card;
    cells[CELLS - 1 - i] = card;
    k++;
  }
  return cells;
}

/** The 96 spaces in clockwise spiral order, from the top left corner in to the centre. */
function spiralPath() {
  const out = [];
  let top = 0, bot = N - 1, left = 0, right = N - 1;
  while (top <= bot && left <= right) {
    for (let c = left; c <= right; c++) out.push(idx(top, c));
    for (let r = top + 1; r <= bot; r++) out.push(idx(r, right));
    if (top < bot) for (let c = right - 1; c >= left; c--) out.push(idx(bot, c));
    if (left < right) for (let r = bot - 1; r > top; r--) out.push(idx(r, left));
    top++; bot--; left++; right--;
  }
  return out.filter((i) => !isCorner(i));
}

// Where the second pack starts as it winds out from the centre: the 8 of spades. Chosen so
// that no card's two spaces ever fall inside the same line of five.
const SECOND_PACK_START = 4;

/**
 * Layout 2, the spiral board. The first pack runs clockwise from the top left corner, each
 * suit from ace up to king (spades, hearts, clubs, diamonds), so neighbouring spaces are
 * neighbouring cards. The second pack fills the rest winding back out from the centre,
 * counting down, which keeps the two copies of every card well apart.
 */
function spiralLayout() {
  const path = spiralPath();
  const half = path.length / 2;
  const up = SUITS.flatMap((s) => BOARD_RANKS.map((r) => r + s));
  const down = SUITS.flatMap((s) => [...BOARD_RANKS].reverse().map((r) => r + s));
  const second = [...down.slice(SECOND_PACK_START), ...down.slice(0, SECOND_PACK_START)];
  const cells = new Array(CELLS).fill('**');
  path.slice(0, half).forEach((i, k) => (cells[i] = up[k]));
  path.slice(half).reverse().forEach((i, k) => (cells[i] = second[k]));
  return cells;
}

/** card -> the two cells that show it */
function spacesFor(layout) {
  const m = {};
  layout.forEach((card, i) => {
    if (card === '**') return;
    (m[card] = m[card] || []).push(i);
  });
  return m;
}

export const LAYOUTS = { 1: rankLayout(), 2: spiralLayout() };
/** The layout new games are dealt on. */
export const LAYOUT_VERSION = 2;
export const LAYOUT = LAYOUTS[LAYOUT_VERSION];
export const SPACES = spacesFor(LAYOUT);
const SPACE_MAPS = { 1: spacesFor(LAYOUTS[1]), 2: SPACES };

/** A game's layout version. Games from before layouts were versioned are on layout 1. */
export const layoutVersion = (game) => (game && LAYOUTS[game.layout] ? game.layout : 1);
/** The cards on a game's board, cell by cell ('**' for a free corner). */
export const layoutOf = (game) => LAYOUTS[layoutVersion(game)];
/** card -> the two cells that show it, on a game's board. */
export const spacesOf = (game) => SPACE_MAPS[layoutVersion(game)];

/** Cards each player holds, by player count. */
export const HAND_SIZE = { 2: 7, 3: 6, 4: 6 };

/** Number of sides: two players or two pairs play as two sides, three players as three. */
export const sidesFor = (players) => (players === 3 ? 3 : 2);
/** Lines of five a side needs to win. */
export const linesNeeded = (sides) => (sides === 3 ? 1 : 2);

const now = () => Date.now();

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

export function shuffleCards(cards, rng = Math.random) {
  const a = [...cards];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Two full packs, shuffled, as one string. */
export function newDeck(rng = Math.random) {
  const cards = [];
  for (let d = 0; d < 2; d++) for (const s of SUITS) for (const r of RANKS) cards.push(r + s);
  return shuffleCards(cards, rng).join('');
}

// ---------------------------------------------------------------------------
// Game lifecycle

export function createGame({ id, host, settings = {}, rng = Math.random }) {
  const t = now();
  return {
    id,
    type: TYPE,
    createdAt: t,
    updatedAt: t,
    createdBy: host.id,
    status: 'waiting',
    settings: { hotseat: false, ...settings },
    players: [{ id: host.id, name: host.name, hand: '', side: 0, away: 0 }],
    board: EMPTY_BOARD,
    layout: LAYOUT_VERSION,
    deck: newDeck(rng),
    discard: '',
    lines: [],
    sides: 2,
    needed: 2,
    turn: 0,
    turnNo: 0,
    traded: false,
    passes: 0,
    version: 0,
    log: [],
    lastMove: null,
    winner: -1,
  };
}

export function normalizeGame(g) {
  if (!g) return g;
  g.type = TYPE;
  g.players = Array.isArray(g.players) ? g.players : Object.values(g.players || {});
  g.players.forEach((p) => {
    p.hand = p.hand || '';
    p.side = p.side || 0;
    p.away = p.away || 0;
  });
  g.board = typeof g.board === 'string' && g.board.length === STORED_LENGTH ? g.board : EMPTY_BOARD;
  g.layout = layoutVersion(g);
  g.deck = g.deck || '';
  g.discard = g.discard || '';
  g.lines = (Array.isArray(g.lines) ? g.lines : Object.values(g.lines || {})).map((l) => ({
    s: l.s || 0,
    c: Array.isArray(l.c) ? l.c : Object.values(l.c || {}),
  }));
  g.log = Array.isArray(g.log) ? g.log : Object.values(g.log || {});
  g.settings = g.settings || {};
  g.sides = g.sides || 2;
  g.needed = g.needed || linesNeeded(g.sides);
  g.turn = g.turn || 0;
  g.turnNo = g.turnNo || 0;
  g.traded = !!g.traded;
  g.passes = g.passes || 0;
  g.version = g.version || 0;
  g.winner = g.winner ?? -1;
  g.lastMove = g.lastMove || null;
  return g;
}

export function addPlayer(game, player) {
  if (game.status !== 'waiting') throw new Error('This game has already started.');
  if (game.players.some((p) => p.id === player.id)) return game;
  if (game.players.length >= MAX_PLAYERS) throw new Error('This game is full (4 players).');
  game.players.push({ id: player.id, name: player.name, hand: '', side: 0, away: 0 });
  touch(game);
  return game;
}

export function removePlayer(game, playerId) {
  if (game.status !== 'waiting') throw new Error('You cannot leave a game in progress.');
  game.players = game.players.filter((p) => p.id !== playerId);
  touch(game);
  return game;
}

/** Seats players at random. With four, partners sit opposite each other and turns alternate sides. */
export function startGame(game, rng = Math.random) {
  if (game.status !== 'waiting') throw new Error('This game has already started.');
  const n = game.players.length;
  if (n < MIN_PLAYERS) throw new Error('You need at least two players.');
  if (n > MAX_PLAYERS) throw new Error('This game is full (4 players).');
  game.players = shuffleCards(game.players, rng);
  game.sides = sidesFor(n);
  game.needed = linesNeeded(game.sides);
  game.deck = game.deck && game.deck.length === 208 ? game.deck : newDeck(rng);
  // Nothing is on the board yet, so a table opened before the current layout gets it now.
  game.layout = LAYOUT_VERSION;
  const size = HAND_SIZE[n];
  game.players.forEach((p, k) => {
    p.side = k % game.sides;
    p.hand = game.deck.slice(0, size * 2);
    game.deck = game.deck.slice(size * 2);
  });
  game.status = 'playing';
  game.turn = 0;
  game.turnNo = 1;
  game.traded = false;
  game.passes = 0;
  game.startedAt = now();
  pushLog(game, { t: 'start' });
  touch(game);
  return game;
}

// ---------------------------------------------------------------------------
// Board queries

/** Cells that belong to a completed line (their chips can no longer be removed). */
export function lockedCells(game) {
  const s = new Set();
  for (const l of game.lines) for (const c of l.c) if (!isCorner(c)) s.add(c);
  return s;
}

/** Cells a card could be played on right now by the given side. */
export function targetsFor(game, card, side) {
  const b = game.board;
  if (isWild(card)) {
    const out = [];
    for (let i = 0; i < CELLS; i++) if (!isCorner(i) && b[i] === '.') out.push(i);
    return out;
  }
  if (isRemove(card)) {
    const locked = lockedCells(game);
    const mine = SIDE_CHARS[side];
    const out = [];
    for (let i = 0; i < CELLS; i++) {
      const ch = b[i];
      if (ch !== '.' && ch !== mine && SIDE_CHARS.includes(ch) && !locked.has(i)) out.push(i);
    }
    return out;
  }
  return (spacesOf(game)[card] || []).filter((i) => b[i] === '.');
}

/** A dead card has both of its spaces taken. Jacks are never dead. */
export function isDead(game, card) {
  return !isJack(card) && targetsFor(game, card, 0).length === 0;
}

export function hasPlay(game, playerIndex) {
  const p = game.players[playerIndex];
  return cardsOf(p.hand).some((c) => targetsFor(game, c, p.side).length > 0);
}

export function canTrade(game, playerIndex) {
  return !game.traded && cardsOf(game.players[playerIndex].hand).some((c) => isDead(game, c));
}

export function linesBySide(game) {
  const out = new Array(game.sides || 2).fill(0);
  for (const l of game.lines) out[l.s] = (out[l.s] || 0) + 1;
  return out;
}

const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
const inBoard = (r, c) => r >= 0 && r < N && c >= 0 && c < N;
const overlap = (a, b) => a.filter((x) => b.includes(x)).length;

/**
 * Lines of five completed by a chip of `side` on `cell`. A new line may share one space,
 * but no more, with another line of the same side, so a row of nine makes two lines.
 */
export function newLinesAt(board, lines, cell, side) {
  const ch = SIDE_CHARS[side];
  const owns = (i) => isCorner(i) || board[i] === ch;
  const mine = lines.filter((l) => l.s === side).map((l) => l.c);
  const found = [];
  const r0 = rowOf(cell);
  const c0 = colOf(cell);
  for (const [dr, dc] of DIRS) {
    let back = 0;
    while (inBoard(r0 - (back + 1) * dr, c0 - (back + 1) * dc) && owns(idx(r0 - (back + 1) * dr, c0 - (back + 1) * dc))) back++;
    const run = [];
    for (let r = r0 - back * dr, c = c0 - back * dc; inBoard(r, c) && owns(idx(r, c)); r += dr, c += dc) run.push(idx(r, c));
    if (run.length < LINE) continue;
    const pos = back;
    for (let s = Math.max(0, pos - LINE + 1); s <= Math.min(pos, run.length - LINE); s++) {
      const win = run.slice(s, s + LINE);
      if ([...mine, ...found].every((other) => overlap(other, win) <= 1)) found.push(win);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Moves

function touch(game) {
  game.version = (game.version || 0) + 1;
  game.updatedAt = now();
}

function pushLog(game, entry) {
  game.log.push({ ...entry, at: now() });
  if (game.log.length > 300) game.log = game.log.slice(-300);
}

function checkTurn(game, playerIndex) {
  if (game.status !== 'playing') throw new Error('This game is not in progress.');
  if (playerIndex !== game.turn) throw new Error("It's not your turn.");
}

function takeFromHand(player, card) {
  const cards = cardsOf(player.hand);
  const k = cards.indexOf(card);
  if (k < 0) throw new Error("That card isn't in your hand.");
  cards.splice(k, 1);
  player.hand = cards.join('');
}

/** Draws one card, reshuffling the discard pile into a new deck when the deck runs out. */
function draw(game, player, rng = Math.random) {
  if (!game.deck.length && game.discard.length) {
    game.deck = shuffleCards(cardsOf(game.discard), rng).join('');
    game.discard = '';
    pushLog(game, { t: 'reshuffle' });
  }
  if (!game.deck.length) return;
  player.hand += game.deck.slice(0, 2);
  game.deck = game.deck.slice(2);
}

function nextTurn(game) {
  game.turn = (game.turn + 1) % game.players.length;
  game.turnNo = (game.turnNo || 0) + 1;
  game.traded = false;
}

const setCell = (board, i, ch) => board.slice(0, i) + ch + board.slice(i + 1);

/**
 * Plays a card on a cell. A normal card or a wild jack puts down a chip; a remove jack
 * takes an opposing chip off. Returns { lines } with any lines of five just made.
 */
export function applyPlay(game, playerIndex, card, cell, rng = Math.random) {
  checkTurn(game, playerIndex);
  const p = game.players[playerIndex];
  if (!cardsOf(p.hand).includes(card)) throw new Error("That card isn't in your hand.");
  if (!targetsFor(game, card, p.side).includes(cell)) {
    throw new Error(isRemove(card) ? 'That chip cannot be removed.' : 'That card cannot go there.');
  }
  takeFromHand(p, card);
  game.discard += card;
  let made = [];
  if (isRemove(card)) {
    game.board = setCell(game.board, cell, '.');
    pushLog(game, { t: 'remove', p: playerIndex, c: card, x: cell });
    game.lastMove = { p: playerIndex, c: card, x: cell, k: 'remove' };
  } else {
    game.board = setCell(game.board, cell, SIDE_CHARS[p.side]);
    made = newLinesAt(game.board, game.lines, cell, p.side);
    for (const c of made) game.lines.push({ s: p.side, c });
    pushLog(game, { t: 'play', p: playerIndex, c: card, x: cell, n: made.length });
    game.lastMove = { p: playerIndex, c: card, x: cell, k: 'place', n: made.length };
  }
  draw(game, p, rng);
  game.passes = 0;
  if (linesBySide(game)[p.side] >= game.needed) {
    game.status = 'finished';
    game.winner = p.side;
    game.finishedAt = now();
    pushLog(game, { t: 'win', p: playerIndex, s: p.side });
  } else {
    nextTurn(game);
  }
  touch(game);
  return { lines: made };
}

/** Swaps a dead card for a fresh one. Allowed once per turn, before playing. */
export function applyTrade(game, playerIndex, card, rng = Math.random) {
  checkTurn(game, playerIndex);
  if (game.traded) throw new Error('You can only trade one dead card a turn.');
  const p = game.players[playerIndex];
  if (!cardsOf(p.hand).includes(card)) throw new Error("That card isn't in your hand.");
  if (!isDead(game, card)) throw new Error('That card can still be played.');
  takeFromHand(p, card);
  game.discard += card;
  draw(game, p, rng);
  game.traded = true;
  pushLog(game, { t: 'trade', p: playerIndex, c: card });
  touch(game);
}

/** Passing is only allowed with no playable card. If everyone passes in a row the game ends. */
export function applyPass(game, playerIndex) {
  checkTurn(game, playerIndex);
  if (hasPlay(game, playerIndex)) throw new Error('You have a card you can play.');
  if (canTrade(game, playerIndex)) throw new Error('Trade your dead card first.');
  pushLog(game, { t: 'pass', p: playerIndex });
  game.passes = (game.passes || 0) + 1;
  if (game.passes >= game.players.length) {
    finishOnLines(game);
    pushLog(game, { t: 'stall' });
  } else {
    nextTurn(game);
  }
  touch(game);
}

function finishOnLines(game) {
  const counts = linesBySide(game);
  const best = Math.max(...counts);
  const leaders = counts.map((n, s) => (n === best ? s : -1)).filter((s) => s >= 0);
  game.status = 'finished';
  game.winner = best > 0 && leaders.length === 1 ? leaders[0] : -1;
  game.finishedAt = now();
}

/** Ends the game now. The side with the most lines wins; otherwise it is a draw. */
export function endGameEarly(game, playerIndex) {
  if (game.status !== 'playing') throw new Error('This game is not in progress.');
  pushLog(game, { t: 'stop', p: playerIndex });
  finishOnLines(game);
  touch(game);
}

export function markAway(game, playerIndex) {
  if (game.status !== 'playing') return;
  game.players[playerIndex].away = (game.players[playerIndex].away || 0) + 1;
  game.updatedAt = now();
}

/** A label for each side: the names of its players. */
export function sideNames(game, side) {
  return game.players.filter((p) => p.side === side).map((p) => p.name);
}
