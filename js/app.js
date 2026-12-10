import * as R from './rules.js';
import { Board3D } from './scene.js';
import { createStore } from './store.js';
import { loadDictionary, dictionaryReady, isWord, define } from './dictionary.js';
import { PIN_HASH } from './config.js';
import { kindOf, engineOf } from './games.js';
import { createQuintetUi } from './quintet/ui.js';
import { cardDataUrl } from './quintet/cards.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rand = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => (b % 36).toString(36)).join('');

const params = new URLSearchParams(location.search);
// ?tab gives each browser tab its own identity (handy for trying multiplayer on one computer).
const idStore = params.has('tab') ? sessionStorage : localStorage;

const AVATAR = ['#e6b85c', '#48c2b4', '#ee8a6c', '#9b84f0'];
const DICT_LABEL = { friendly: 'Friendly word check', strict: 'Strict word check', off: 'No word check' };

const ATTRACT_BOARD = (() => {
  const words = [
    ['TESSERA', 7, 4, 'h'], ['WORDS', 3, 6, 'v'], ['PLAY', 5, 10, 'v'], ['TILES', 7, 4, 'v'],
  ];
  let b = R.EMPTY_BOARD;
  for (const [w, r, c, d] of words) {
    const pl = w.split('').map((ch, k) => ({ i: R.idx(d === 'h' ? r : r + k, d === 'h' ? c + k : c), ch }));
    b = R.applyPlacements(b, pl.filter((p) => b[p.i] === '.'));
  }
  return b;
})();

const app = {
  me: null,
  store: null,
  scene: null,
  screen: null,
  games: [],
  game: null,
  watchingId: null,
  rack: [],
  pending: new Map(),
  rackKey: null,
  seq: 0,
  unsubGame: null,
  unsubLobby: null,
  revealed: null,
  busy: false,
  blanked: false,
  lastAway: 0,
  shownResults: new Set(),
  dictMode: localStorage.getItem('tessera.dict') || 'friendly',
  kind: localStorage.getItem('tessera.kind') === 'quintet' ? 'quintet' : 'tessera',
  quintet: null,
  sound: localStorage.getItem('tessera.sound') !== 'off',
};
window.__tessera = app; // for debugging and automated tests

// ---------------------------------------------------------------------------
// Boot

async function boot() {
  app.me = loadMe();
  bindUi();
  app.quintet = createQuintetUi({
    app, $, esc, toast, modal, confirmDialog, sfx, show, tx, ago, modalOpen,
    isHotseat, myIndex, controlIndex, canAct, curtainUp,
  });
  app.scene = new Board3D($('#stage'), { onPlace, onReturn, onReorder, onSelect: () => {} });
  try {
    await app.scene.init();
    app.scene.setState({ board: ATTRACT_BOARD, pending: new Map(), rack: [], last: [], interactive: false });
  } catch (err) {
    console.error(err);
    toast('3D graphics could not start in this browser. Try Chrome, Edge, Safari or Firefox.', 'bad', 8000);
  }
  document.body.classList.remove('is-loading');
  if (!isUnlocked()) {
    show('gate');
    return;
  }
  await afterUnlock();
}

async function afterUnlock() {
  if (!app.me.name) {
    show('name');
    setTimeout(() => $('#name-input').focus(), 50);
    return;
  }
  await ensureStore();
  loadDictionary().catch(() => {});
  if (!app.routing) {
    app.routing = true;
    window.addEventListener('hashchange', route);
  }
  route();
}

async function ensureStore() {
  if (app.store) return;
  try {
    app.store = await createStore();
  } catch (err) {
    console.error(err);
    toast('Could not reach the game server. Check your connection and the Firebase settings.', 'bad', 8000);
    throw err;
  }
  $('#local-note').hidden = app.store.kind !== 'local';
  app.store.watchConnection((ok) => {
    const pill = $('#conn-pill');
    pill.classList.toggle('ok', ok);
    pill.classList.toggle('bad', !ok);
    pill.querySelector('span').textContent = app.store.kind === 'local' ? 'This device' : ok ? 'Online' : 'Offline';
  });
}

function loadMe() {
  let me = null;
  try { me = JSON.parse(idStore.getItem('tessera.me') || 'null'); } catch { /* ignore */ }
  if (!me || !me.id) {
    me = { id: `p${rand(10)}`, name: '' };
    idStore.setItem('tessera.me', JSON.stringify(me));
  }
  return me;
}

function saveMe() {
  idStore.setItem('tessera.me', JSON.stringify(app.me));
}

function show(name) {
  // Dialogs belong to the screen that opened them: close any still open
  // (resolving their promises) when moving to a different screen.
  if (app.screen !== name) for (const close of [...openModals]) close(null);
  app.screen = name;
  for (const s of $$('.screen')) s.hidden = s.id !== `screen-${name}`;
  // Quintet draws with its own 3D scene; everything else uses the word game's.
  const q = name === 'quintet';
  if (app.scene?.renderer) app.scene.setVisible(!q);
  app.quintet?.setVisible(q);
  if (name !== 'game' && !q) $('#curtain').hidden = true;
  if (name !== 'game') {
    hideBlackout(true);
    if (!q) document.title = 'Tessera';
  }
}

function route() {
  const m = location.hash.match(/^#\/game\/([\w-]+)/);
  if (m) openGame(m[1]);
  else openLobby();
}

// ---------------------------------------------------------------------------
// PIN and name

let pin = '';

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function isUnlocked() {
  return localStorage.getItem('tessera.unlock') === PIN_HASH;
}

function pressPin(k) {
  if (app.screen !== 'gate' || pin.length >= 4 && /\d/.test(k)) return;
  $('.pin-error').hidden = true;
  if (/^\d$/.test(k)) pin += k;
  else if (k === 'back') pin = pin.slice(0, -1);
  else if (k === 'clear') pin = '';
  $$('.pin-dots i').forEach((d, i) => d.classList.toggle('on', i < pin.length));
  if (pin.length === 4) checkPin();
}

async function checkPin() {
  const dots = $('.pin-dots');
  let ok = false;
  try { ok = (await sha256(`tessera:${pin}`)) === PIN_HASH; } catch { ok = false; }
  if (ok) {
    dots.classList.add('ok');
    localStorage.setItem('tessera.unlock', PIN_HASH);
    sfx('turn');
    setTimeout(() => afterUnlock(), 380);
  } else {
    dots.classList.remove('shake');
    void dots.offsetWidth;
    dots.classList.add('shake');
    $('.pin-error').hidden = false;
    sfx('bad');
    setTimeout(() => {
      pin = '';
      $$('.pin-dots i').forEach((d) => d.classList.remove('on'));
    }, 420);
  }
}

// ---------------------------------------------------------------------------
// Lobby

function openLobby() {
  stopWatchingGame();
  show('lobby');
  app.scene?.setAttract(true);
  app.scene?.setState({ board: ATTRACT_BOARD, pending: new Map(), rack: [], last: [], interactive: false });
  app.scene?.setBubble(null);
  $('#me-name').textContent = app.me.name;
  setAvatar($('#me-avatar'), app.me.name, 0);
  if (!app.unsubLobby) {
    app.unsubLobby = app.store.watchLobby((list, err) => {
      if (err) {
        toast('Could not load tables. Check the database rules.', 'bad', 6000);
        return;
      }
      app.games = list || [];
      renderLobby();
    });
  }
  renderLobby();
}

function stopWatchingLobby() {
  if (app.unsubLobby) app.unsubLobby();
  app.unsubLobby = null;
}

function hostOf(g) {
  return g.players.find((p) => p.id === g.createdBy) || g.players[0] || { name: 'Someone' };
}

function renderLobby() {
  const list = $('#games-list');
  const games = app.games.filter((g) => g && g.players);
  $('#games-count').textContent = games.length ? `${games.length} table${games.length === 1 ? '' : 's'}` : '';
  if (!games.length) {
    list.innerHTML = `<div class="empty"><div class="tiles">${'PLAY'.split('').map((c) => `<span class="mini-tile">${c}</span>`).join('')}</div>
      No tables yet. Create one and invite your colleague.</div>`;
    return;
  }
  list.innerHTML = games.map((g) => {
    const mine = g.players.some((p) => p.id === app.me.id);
    const host = hostOf(g);
    const quintet = kindOf(g) === 'quintet';
    const names = g.players.map((p) => esc(p.name)).join(', ');
    let badge = '';
    let detail = '';
    let action = '';
    if (g.status === 'waiting') {
      badge = '<span class="badge waiting">Open</span>';
      detail = `${g.players.length} of 4 seats taken`;
      action = mine
        ? `<button class="btn primary" data-open="${g.id}">Open</button>`
        : g.players.length < R.MAX_PLAYERS
          ? `<button class="btn primary" data-join="${g.id}">Join</button>`
          : '<span class="muted small">Full</span>';
    } else if (g.status === 'playing') {
      const turnP = g.players[g.turn];
      const myTurn = turnP && turnP.id === app.me.id && !g.settings.hotseat;
      badge = myTurn ? '<span class="badge turn">Your turn</span>' : '<span class="badge playing">Playing</span>';
      detail = quintet
        ? `${esc(turnP?.name || '')} to play, ${Math.floor(g.deck.length / 2)} cards left`
        : `${esc(turnP?.name || '')} to play, ${g.bag.length} tiles left`;
      action = `<button class="btn ${mine ? 'primary' : ''}" data-open="${g.id}">${mine ? 'Play' : 'Watch'}</button>`;
    } else if (quintet) {
      badge = '<span class="badge finished">Finished</span>';
      const winners = g.players.filter((p) => p.side === g.winner).map((p) => esc(p.name));
      detail = winners.length ? `${winners.join(' and ')} won` : 'A draw';
      action = `<button class="btn" data-open="${g.id}">View</button>`;
    } else {
      const best = [...g.players].sort((a, b) => b.score - a.score)[0];
      badge = '<span class="badge finished">Finished</span>';
      detail = best ? `${esc(best.name)} won with ${best.score}` : '';
      action = `<button class="btn" data-open="${g.id}">View</button>`;
    }
    const canDelete = g.createdBy === app.me.id || (mine && g.status === 'finished') || g.settings.hotseat;
    const del = canDelete
      ? `<button class="icon-btn small" data-del="${g.id}" title="Delete table"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`
      : '';
    const avatars = g.players.map((p, k) => `<span class="avatar" style="background:${AVATAR[k % 4]}">${esc(initial(p.name))}</span>`).join('');
    return `<div class="game-row ${mine && g.status !== 'finished' ? 'yours' : ''}">
      <div class="stack">${avatars}</div>
      <div><div class="title">${badge}${esc(host.name)}'s table<span class="kind-tag ${quintet ? 'quintet' : ''}">${quintet ? 'Quintet' : 'Tessera'}</span></div><div class="sub">${names} &middot; ${detail} &middot; ${ago(g.updatedAt)}</div></div>
      <div class="row-actions">${action}${del}</div>
    </div>`;
  }).join('');
}

async function createGame() {
  const btn = $('#create-game');
  btn.disabled = true;
  try {
    const id = `g${Date.now().toString(36)}${rand(4)}`;
    const hotseat = app.store.kind === 'local';
    const g = app.kind === 'quintet'
      ? engineOf({ type: 'quintet' }).createGame({ id, host: app.me, settings: { hotseat } })
      : R.createGame({ id, host: app.me, settings: { dictionary: app.dictMode, hotseat } });
    await app.store.create(g);
    location.hash = `#/game/${g.id}`;
  } catch (err) {
    toast(err.message || 'Could not create the table.', 'bad');
  } finally {
    btn.disabled = false;
  }
}

async function joinGame(id) {
  try {
    await app.store.update(id, (g) => engineOf(g).addPlayer(g, app.me));
    location.hash = `#/game/${id}`;
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function deleteGame(id) {
  const ok = await confirmDialog({ title: 'Delete this table?', body: 'The game and its scores will be removed for everyone.', ok: 'Delete', danger: true });
  if (!ok) return;
  try { await app.store.remove(id); } catch (err) { toast(err.message, 'bad'); }
}

// ---------------------------------------------------------------------------
// Watching a game

function openGame(id) {
  stopWatchingLobby();
  if (app.watchingId === id && app.game) {
    onGameUpdate(app.game, true);
    return;
  }
  stopWatchingGame();
  app.watchingId = id;
  app.game = null;
  app.unsubGame = app.store.watchGame(id, (g, err) => {
    if (app.watchingId !== id) return;
    if (err) {
      toast('Could not load this game.', 'bad');
      return;
    }
    if (!g) {
      toast('That table is no longer here.', 'bad');
      location.hash = '#/';
      return;
    }
    onGameUpdate(g);
  });
}

function stopWatchingGame() {
  if (app.unsubGame) app.unsubGame();
  app.unsubGame = null;
  app.watchingId = null;
  app.game = null;
  app.rackKey = null;
  app.rack = [];
  app.pending.clear();
  app.quintet?.reset();
}

function onGameUpdate(g, reopen = false) {
  const prev = reopen ? null : app.game;
  app.game = g;
  if (g.status === 'waiting') {
    if (app.screen !== 'room') {
      show('room');
      app.scene.setAttract(true);
    }
    renderRoom();
    return;
  }
  if (kindOf(g) === 'quintet') {
    app.quintet.update(g, prev);
    return;
  }
  const entering = app.screen !== 'game';
  if (entering) {
    show('game');
    app.scene.setAttract(false);
    measureInsets();
    if (!localStorage.getItem('tessera.helpSeen')) {
      localStorage.setItem('tessera.helpSeen', '1');
      setTimeout(() => { if (app.screen === 'game') showHelp(); }, 900);
    }
  }
  const bumped = syncRack(g);
  if (bumped) toast('A tile you had placed was covered, so it went back to your rack.');
  announce(prev, g);
  renderGame();
  if (g.status === 'finished' && !app.shownResults.has(g.id)) {
    app.shownResults.add(g.id);
    setTimeout(showResults, entering ? 600 : 1400);
  }
}

const isHotseat = (g = app.game) => !!g?.settings?.hotseat;
const myIndex = (g = app.game) => (g ? g.players.findIndex((p) => p.id === app.me.id) : -1);

/** Whose tiles this screen shows (in pass-and-play this is whoever's turn it is). */
function controlIndex(g = app.game) {
  if (!g) return -1;
  if (isHotseat(g)) return g.status === 'playing' ? g.turn : -1;
  return myIndex(g);
}

function canAct(g = app.game) {
  const ci = controlIndex(g);
  return !!g && g.status === 'playing' && ci >= 0 && ci === g.turn && !curtainUp(g);
}

// Identifies one turn, so pass-and-play shows the curtain once per turn.
const turnKey = (g) => (kindOf(g) === 'quintet' ? `${g.id}:q${g.turnNo}` : `${g.id}:${g.log.length}:${g.turn}`);
const curtainUp = (g = app.game) => isHotseat(g) && g.status === 'playing' && app.revealed !== turnKey(g);

// ---------------------------------------------------------------------------
// Rack bookkeeping. The server stores racks as plain letters; locally each tile gets an id
// so it can be dragged, reordered and placed.

function syncRack(g) {
  const ci = controlIndex(g);
  const key = `${g.id}:${ci >= 0 ? g.players[ci].id : 'none'}`;
  if (app.rackKey !== key) {
    app.rackKey = key;
    app.rack = [];
    app.pending.clear();
  }
  if (ci < 0) {
    app.rack = [];
    app.pending.clear();
    return false;
  }
  const pool = g.players[ci].rack.split('');
  const kept = [];
  for (const t of app.rack) {
    const k = pool.indexOf(t.letter);
    if (k >= 0) {
      pool.splice(k, 1);
      kept.push(t);
    }
  }
  if (!kept.length) {
    // Restore the order this player last used.
    const saved = localStorage.getItem(`tessera.rack.${key}`) || '';
    const ordered = [];
    for (const ch of saved) {
      const k = pool.indexOf(ch);
      if (k >= 0) { ordered.push(ch); pool.splice(k, 1); }
    }
    pool.unshift(...ordered);
  }
  for (const ch of pool) kept.push({ id: `t${++app.seq}`, letter: ch });
  app.rack = kept;
  let bumped = false;
  for (const [cell, p] of [...app.pending]) {
    if (!kept.some((t) => t.id === p.id)) app.pending.delete(cell);
    else if (g.board[cell] !== '.') {
      app.pending.delete(cell);
      bumped = true;
    }
  }
  saveRackOrder();
  return bumped;
}

function saveRackOrder() {
  if (app.rackKey && app.rack.length) {
    localStorage.setItem(`tessera.rack.${app.rackKey}`, app.rack.map((t) => t.letter).join(''));
  }
}

const isPending = (id) => [...app.pending.values()].some((p) => p.id === id);

function reorder(id, displayIndex) {
  const tile = app.rack.find((t) => t.id === id);
  if (!tile) return;
  const others = app.rack.filter((t) => t.id !== id);
  const visible = others.filter((t) => !isPending(t.id));
  const at = displayIndex >= visible.length ? others.length : others.indexOf(visible[Math.max(0, displayIndex)]);
  others.splice(at, 0, tile);
  app.rack = others;
}

function placements() {
  return [...app.pending].map(([i, p]) => ({ i, ch: p.ch }));
}

// Scene callbacks
function onPlace(id, cell) {
  const g = app.game;
  if (!g || g.status !== 'playing') return;
  const tile = app.rack.find((t) => t.id === id);
  if (!tile || g.board[cell] !== '.') return;
  let prevCh = null;
  for (const [c, p] of [...app.pending]) {
    if (p.id === id) {
      prevCh = p.ch;
      app.pending.delete(c);
    }
  }
  if (tile.letter === '?' && !prevCh) {
    refresh();
    pickBlank().then((ch) => {
      if (ch && app.game?.board[cell] === '.' && !app.pending.has(cell) && !isPending(id)) {
        app.pending.set(cell, { id, ch: ch.toLowerCase() });
        sfx('place');
      }
      refresh();
    });
    return;
  }
  app.pending.set(cell, { id, ch: prevCh || tile.letter });
  sfx('place');
  refresh();
}

function onReturn(id, index) {
  for (const [c, p] of [...app.pending]) if (p.id === id) app.pending.delete(c);
  if (index >= 0) reorder(id, index);
  sfx('lift');
  refresh();
}

function onReorder(id, index) {
  reorder(id, index);
  refresh();
}

// ---------------------------------------------------------------------------
// Rendering the game

function refresh() {
  const g = app.game;
  if (!g || app.screen !== 'game') return;
  const hidden = curtainUp(g);
  app.scene.setState({
    board: g.board,
    pending: hidden ? new Map() : app.pending,
    rack: hidden ? [] : app.rack,
    last: g.lastMove?.cells || [],
    lastKey: g.version,
    interactive: g.status === 'playing' && controlIndex(g) >= 0 && !hidden,
  });
  saveRackOrder();
  updatePreview();
}

function updatePreview() {
  const g = app.game;
  const pl = placements();
  const can = canAct(g);
  let hint = null;
  if (pl.length) {
    const res = R.evaluateMove(g.board, pl);
    if (res.ok) {
      app.scene.setBubble(`+${res.score}`);
      $('#play-score').textContent = res.score;
    } else {
      app.scene.setBubble(null);
      $('#play-score').textContent = '';
      hint = res.error;
    }
  } else {
    app.scene.setBubble(null);
    $('#play-score').textContent = '';
  }
  $('#btn-play').disabled = !can || !pl.length || app.busy;
  $('#btn-pass').disabled = !can || app.busy;
  $('#btn-swap').disabled = !can || app.busy || g.bag.length === 0;
  $('#btn-recall').disabled = !pl.length;
  $('#btn-shuffle').disabled = app.rack.length < 2 || curtainUp(g);
  $('#action-bar').hidden = g.status !== 'playing' || controlIndex(g) < 0;
  renderTurnLine(hint);
}

function renderTurnLine(hint) {
  const g = app.game;
  const el = $('#turn-line');
  if (g.status === 'finished') {
    const best = Math.max(...g.players.map((p) => p.score));
    const names = g.players.filter((p) => p.score === best).map((p) => esc(p.name));
    el.innerHTML = names.length > 1 ? `Game over. <b>${names.join(' and ')}</b> tie on ${best}.` : `Game over. <b>${names[0]}</b> wins with ${best}.`;
  } else if (hint) {
    el.innerHTML = `<span style="color:#ffb8a6">${esc(hint)}</span>`;
  } else if (canAct(g)) {
    el.innerHTML = isHotseat(g)
      ? `<b>${esc(g.players[g.turn].name)}</b>, it's your turn.`
      : '<b>Your turn.</b> Drag tiles onto the board.';
  } else if (controlIndex(g) < 0) {
    el.innerHTML = `Watching. <b>${esc(g.players[g.turn]?.name)}</b> to play.`;
  } else if (curtainUp(g)) {
    el.innerHTML = '';
  } else {
    el.innerHTML = `Waiting for <b>${esc(g.players[g.turn]?.name)}</b> to play. You can plan your move.`;
  }
}

function renderGame() {
  const g = app.game;
  if (!g) return;
  const finished = g.status === 'finished';
  const best = Math.max(...g.players.map((p) => p.score));
  $('#scoreboard').innerHTML = g.players.map((p, k) => {
    const turn = !finished && g.turn === k;
    const me = !isHotseat(g) && p.id === app.me.id;
    const away = p.away > 0
      ? `<span class="away" title="Times ${esc(p.name)} left the window during their turn"><svg viewBox="0 0 24 24" width="12" height="12"><path d="M3 3l18 18M6.6 6.6C4.2 8.1 2.6 10.3 2 12c1 2.5 5 7 10 7 1.9 0 3.6-.6 5.1-1.5M10.6 5.1A10.7 10.7 0 0112 5c5 0 9 4.5 10 7a13 13 0 01-3.2 4.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>${p.away}</span>`
      : '';
    const crown = finished && p.score === best
      ? '<span class="winner"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z" fill="currentColor"/></svg></span>'
      : '';
    return `<div class="score-card ${turn ? 'turn' : ''} ${me ? 'me' : ''}">
      ${crown}<span class="avatar" style="background:${AVATAR[k % 4]}">${esc(initial(p.name))}</span>
      <span class="nm">${esc(p.name)}</span><span class="sc">${p.score}</span>${away}
    </div>`;
  }).join('');
  $('#bag-count').textContent = g.bag.length;

  // Pass-and-play curtain
  const curtain = curtainUp(g);
  $('#curtain').hidden = !curtain;
  if (curtain) {
    $('#curtain-name').textContent = g.players[g.turn].name;
    $('#curtain-go').textContent = 'Show my tiles';
  }

  document.title = canAct(g) && !isHotseat(g) ? '● Your turn · Tessera' : 'Tessera';
  renderLog();
  refresh();
}

function describe(entry, g) {
  const who = esc(g.players[entry.p]?.name ?? 'Someone');
  const words = (entry.w || []).map((w) => String(w).split(':')[0]);
  const links = words.map((w) => `<button class="word-link" data-word="${esc(w)}">${esc(w)}</button>`).join(', ');
  switch (entry.t) {
    case 'start': return { html: 'The game began.' };
    case 'play': return { html: `<span class="who">${who}</span> played ${links}${entry.b ? ' with the full rack bonus' : ''}`, pts: entry.s };
    case 'pass': return { html: `<span class="who">${who}</span> passed` };
    case 'swap': return { html: `<span class="who">${who}</span> swapped ${entry.n} tile${entry.n === 1 ? '' : 's'}` };
    case 'invalid': return { html: `<span class="who">${who}</span> tried ${links}, not in the dictionary, and lost the turn` };
    case 'stop': return { html: `<span class="who">${who}</span> ended the game` };
    case 'end': return { html: entry.p >= 0 ? `<span class="who">${who}</span> used their last tile. Game over.` : 'Game over.' };
    default: return { html: '' };
  }
}

function renderLog() {
  const g = app.game;
  if ($('#log-drawer').hidden) return;
  const items = [...g.log].reverse().map((e) => {
    const d = describe(e, g);
    return `<li>${d.pts != null ? `<span class="pts">+${d.pts}</span>` : ''}${d.html}<span class="t">${ago(e.at)}</span></li>`;
  });
  $('#log-list').innerHTML = items.join('');
}

function announce(prev, g) {
  if (!prev || prev.id !== g.id) return;
  const fresh = g.log.slice(prev.log.length);
  const ci = controlIndex(g);
  for (const e of fresh) {
    if (isHotseat(g) || e.p === myIndex(g)) continue;
    const d = describe(e, g);
    if (!d.html) continue;
    const text = d.html.replace(/<[^>]+>/g, '');
    toast(d.pts != null ? `${text} for ${d.pts}` : text, e.t === 'play' ? 'gold' : '', 4200);
  }
  const wasMine = prev.status === 'playing' && prev.turn === ci;
  if (canAct(g) && !wasMine && !isHotseat(g)) {
    sfx('turn');
    toast("It's your turn", 'good');
  }
}

// ---------------------------------------------------------------------------
// Actions

async function tx(fn, expectVersion) {
  if (app.busy) return { ok: false };
  app.busy = true;
  refreshBusy();
  try {
    const { game, result } = await app.store.update(app.game.id, (g) => {
      if (expectVersion != null && g.version !== expectVersion) {
        throw new Error('The board just changed. Have another look and try again.');
      }
      return fn(g);
    });
    return { ok: true, game, result };
  } catch (err) {
    toast(err.message || 'Something went wrong.', 'bad');
    return { ok: false, error: err };
  } finally {
    app.busy = false;
    if (app.game) refreshBusy();
  }
}

/** Re-enables the buttons of whichever game is on screen once a save finishes. */
function refreshBusy() {
  const g = app.game;
  if (!g) return;
  if (kindOf(g) === 'quintet') app.quintet.renderActions();
  else if (app.screen === 'game') updatePreview();
}

const humanList = (arr) => (arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`);

function shakePending() {
  app.scene.shake([...app.pending.values()].map((p) => p.id));
}

async function doPlay() {
  const g = app.game;
  if (!g || app.busy) return;
  const ci = controlIndex(g);
  if (!canAct(g)) {
    toast(g.status === 'playing' ? `It's ${g.players[g.turn].name}'s turn.` : 'This game is over.');
    return;
  }
  const pl = placements();
  if (!pl.length) {
    toast('Drag tiles from your rack onto the board first.');
    return;
  }
  const res = R.evaluateMove(g.board, pl);
  if (!res.ok) {
    toast(res.error, 'bad');
    shakePending();
    sfx('bad');
    return;
  }
  const mode = g.settings.dictionary || 'friendly';
  if (mode !== 'off') {
    if (!dictionaryReady()) toast('Loading the dictionary...');
    try {
      await loadDictionary();
    } catch {
      toast('The dictionary could not load, so this word was not checked.', 'bad');
    }
    if (dictionaryReady()) {
      const bad = [...new Set(res.words.filter((w) => !isWord(w.word)).map((w) => w.word))];
      if (bad.length) {
        const list = humanList(bad);
        sfx('bad');
        if (mode === 'strict') {
          const r = await tx((g2) => R.applyPass(g2, ci, 'invalid', { w: bad }), g.version);
          if (r.ok) {
            app.pending.clear();
            refresh();
            toast(`${list} ${bad.length > 1 ? 'are' : 'is'} not in the dictionary. You lose this turn.`, 'bad', 4500);
          }
          return;
        }
        shakePending();
        toast(`${list} ${bad.length > 1 ? "aren't" : "isn't"} in the dictionary. Try something else.`, 'bad', 4000);
        return;
      }
    }
  }
  const used = new Set([...app.pending.values()].map((p) => p.id));
  const r = await tx((g2) => R.applyPlay(g2, ci, pl), g.version);
  if (r.ok) {
    app.pending.clear();
    app.rack = app.rack.filter((t) => !used.has(t.id));
    if (app.game) syncRack(app.game);
    refresh();
    const main = res.words[0];
    sfx('play');
    toast(`${main.word} scores ${res.score}${res.bonus ? `, including the ${R.FULL_RACK_BONUS} point full rack bonus` : ''}`, 'gold');
  }
}

async function doPass() {
  const g = app.game;
  if (!canAct(g)) return;
  const ok = await confirmDialog({ title: 'Pass this turn?', body: 'You score nothing and play moves on. If everyone passes twice in a row, the game ends.', ok: 'Pass' });
  if (!ok) return;
  const r = await tx((g2) => R.applyPass(g2, controlIndex(g2)), g.version);
  if (r.ok) {
    app.pending.clear();
    refresh();
  }
}

async function doSwap() {
  const g = app.game;
  if (!canAct(g)) return;
  if (g.bag.length === 0) {
    toast('The bag is empty, so there is nothing to swap with.');
    return;
  }
  const letters = await pickSwap(app.rack, g.bag.length);
  if (!letters) return;
  app.pending.clear();
  const r = await tx((g2) => R.applySwap(g2, controlIndex(g2), letters), g.version);
  if (r.ok) {
    toast(`Swapped ${letters.length} tile${letters.length === 1 ? '' : 's'}.`, 'good');
    refresh();
  }
}

function doRecall() {
  if (!app.pending.size) return;
  app.pending.clear();
  sfx('lift');
  refresh();
}

function doShuffle() {
  if (app.rack.length < 2) return;
  const a = [...app.rack];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  app.rack = a;
  sfx('shuffle');
  refresh();
}

async function endGameForAll() {
  const g = app.game;
  const ok = await confirmDialog({ title: 'End the game for everyone?', body: 'Scores are final once you do this. Tiles left on each rack are taken off that player’s score.', ok: 'End game', danger: true });
  if (!ok) return;
  const idx = isHotseat(g) ? g.turn : myIndex(g);
  await tx((g2) => R.endGameEarly(g2, idx));
}

// ---------------------------------------------------------------------------
// Waiting room

function renderRoom() {
  const g = app.game;
  const host = hostOf(g);
  const mine = g.players.some((p) => p.id === app.me.id);
  const isHost = g.createdBy === app.me.id;
  const local = isHotseat(g);
  $('#room-title').textContent = `${host.name}'s table`;
  const quintet = kindOf(g) === 'quintet';
  $('#room-sub').textContent = quintet
    ? `Quintet · ${g.players.length} of ${R.MAX_PLAYERS} seats taken`
    : `Tessera · ${DICT_LABEL[g.settings.dictionary] || ''} · ${g.players.length} of ${R.MAX_PLAYERS} seats taken`;
  const seats = [];
  for (let k = 0; k < R.MAX_PLAYERS; k++) {
    const p = g.players[k];
    if (p) {
      const removable = local && isHost && p.id !== app.me.id;
      seats.push(`<li><span class="avatar" style="background:${AVATAR[k]}">${esc(initial(p.name))}</span>
        <span class="who">${esc(p.name)}${p.id === g.createdBy ? '<small>Host</small>' : ''}${p.id === app.me.id && !local ? '<small>You</small>' : ''}</span>
        ${removable ? `<button class="remove" data-remove="${p.id}" title="Remove">&times;</button>` : ''}</li>`);
    } else {
      seats.push('<li class="open">Open seat</li>');
    }
  }
  $('#seats').innerHTML = seats.join('');
  $('#add-player').hidden = !(local && isHost && g.players.length < R.MAX_PLAYERS);
  $('#copy-link').hidden = local;
  $('#join-room').hidden = mine || g.players.length >= R.MAX_PLAYERS;
  $('#leave-room').hidden = !mine;
  $('#leave-room').textContent = isHost && g.players.length <= 1 ? 'Close table' : 'Leave';
  $('#start-game').hidden = !isHost;
  $('#start-game').disabled = g.players.length < R.MIN_PLAYERS;
  let hint;
  if (local) hint = `Add everyone who is playing on this device, then start. The screen hides each ${quintet ? 'hand' : 'rack'} until its owner is ready.`;
  else if (!mine) hint = 'Join to take a seat at this table.';
  else if (isHost && g.players.length < 2) hint = 'Send the invite link to your colleague. They will need the PIN too.';
  else if (isHost && quintet && g.players.length === 4) hint = 'Four players play as two pairs, with partners taking alternate turns. Pairs and seats are drawn at random.';
  else if (isHost && quintet && g.players.length === 3) hint = 'Three players each play alone and need one line of five. Seat order is drawn at random.';
  else if (isHost) hint = 'Everyone here? Start when you are ready. Seat order is drawn at random.';
  else hint = `Waiting for ${host.name} to start the game.`;
  $('#room-hint').textContent = hint;
}

async function leaveRoom() {
  const g = app.game;
  const id = g.id;
  if (g.players.length <= 1) {
    await app.store.remove(id).catch((e) => toast(e.message, 'bad'));
    location.hash = '#/';
    return;
  }
  const r = await tx((g2) => {
    engineOf(g2).removePlayer(g2, app.me.id);
    if (g2.createdBy === app.me.id && g2.players.length) g2.createdBy = g2.players[0].id;
  });
  if (r.ok) location.hash = '#/';
}

// ---------------------------------------------------------------------------
// Anti peeking: hide the board when the pointer leaves the window or the tab loses focus.

function guarding() {
  return (app.screen === 'game' || app.screen === 'quintet') && app.game?.status === 'playing';
}

function showBlackout() {
  if (!guarding() || app.blanked) return;
  app.blanked = true;
  const el = $('#blackout');
  el.hidden = false;
  const g = app.game;
  const counting = canAct(g) && !isHotseat(g);
  $('#blackout-note').textContent = counting ? 'It is your turn, so this counts as time away. Everyone can see the count next to your name.' : '';
  if (counting && Date.now() - app.lastAway > 1500) {
    app.lastAway = Date.now();
    const idx = myIndex(g);
    app.store.update(g.id, (g2) => engineOf(g2).markAway(g2, idx)).catch(() => {});
  }
}

function hideBlackout(force = false) {
  if (!app.blanked) return;
  if (!force && !document.hasFocus()) return;
  app.blanked = false;
  $('#blackout').hidden = true;
}

function bindBlackout() {
  const root = document.documentElement;
  root.addEventListener('mouseleave', showBlackout);
  root.addEventListener('mouseenter', () => hideBlackout());
  window.addEventListener('blur', showBlackout);
  document.addEventListener('visibilitychange', () => { if (document.hidden) showBlackout(); });
  const bo = $('#blackout');
  bo.addEventListener('pointermove', () => hideBlackout());
  bo.addEventListener('pointerdown', () => hideBlackout());
}

// ---------------------------------------------------------------------------
// Dialogs

function modal(inner, { dismissable = true, onClose } = {}) {
  const root = $('#modal-root');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="panel modal" role="dialog" aria-modal="true">${inner}</div>`;
  root.appendChild(wrap);
  const close = (v) => {
    if (!wrap.isConnected) return;
    openModals.delete(close);
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
    onClose?.(v);
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && dismissable) {
      e.stopPropagation();
      close(null);
    }
  };
  document.addEventListener('keydown', onKey, true);
  if (dismissable) wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(null); });
  openModals.add(close);
  return { el: wrap.firstElementChild, close };
}

const openModals = new Set();

const modalOpen = () => $('#modal-root').children.length > 0;

function confirmDialog({ title, body, ok = 'OK', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const m = modal(`<h3>${esc(title)}</h3><p>${esc(body)}</p>
      <div class="actions"><button class="btn" data-v="0">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-v="1">${esc(ok)}</button></div>`,
    { onClose: (v) => resolve(v === true) });
    m.el.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => m.close(b.dataset.v === '1')));
    m.el.querySelector('[data-v="1"]').focus();
  });
}

function pickBlank() {
  return new Promise((resolve) => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const m = modal(`<h3>Choose a letter</h3><p>A blank tile can be any letter. It scores no points.</p>
      <div class="letter-grid">${letters.map((l) => `<button data-l="${l}">${l}</button>`).join('')}</div>
      <div class="actions"><button class="btn" data-cancel>Cancel</button></div>`, { onClose: (v) => resolve(v || null) });
    m.el.querySelectorAll('[data-l]').forEach((b) => b.addEventListener('click', () => m.close(b.dataset.l)));
    m.el.querySelector('[data-cancel]').addEventListener('click', () => m.close(null));
    const onKey = (e) => {
      if (/^[a-z]$/i.test(e.key)) {
        document.removeEventListener('keydown', onKey);
        m.close(e.key.toUpperCase());
      }
    };
    document.addEventListener('keydown', onKey);
  });
}

function pickSwap(rack, bagSize) {
  return new Promise((resolve) => {
    const chosen = new Set();
    const m = modal(`<h3>Swap tiles</h3><p>Pick the tiles to put back in the bag. You draw the same number and your turn ends.</p>
      <div class="swap-rack">${rack.map((t) => `<button data-id="${t.id}">${t.letter === '?' ? '&nbsp;' : t.letter}${t.letter === '?' ? '' : `<small>${R.tileValue(t.letter)}</small>`}</button>`).join('')}</div>
      <div class="actions"><button class="btn" data-all>Select all</button><button class="btn" data-cancel>Cancel</button><button class="btn primary" data-ok disabled>Swap</button></div>`,
    { onClose: (v) => resolve(v || null) });
    const okBtn = m.el.querySelector('[data-ok]');
    const update = () => {
      okBtn.disabled = chosen.size === 0 || chosen.size > bagSize;
      okBtn.textContent = chosen.size ? `Swap ${chosen.size}` : 'Swap';
      m.el.querySelectorAll('[data-id]').forEach((b) => b.classList.toggle('on', chosen.has(b.dataset.id)));
    };
    m.el.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => {
      if (chosen.has(b.dataset.id)) chosen.delete(b.dataset.id);
      else chosen.add(b.dataset.id);
      update();
    }));
    m.el.querySelector('[data-all]').addEventListener('click', () => {
      rack.slice(0, bagSize).forEach((t) => chosen.add(t.id));
      update();
    });
    m.el.querySelector('[data-cancel]').addEventListener('click', () => m.close(null));
    okBtn.addEventListener('click', () => m.close(rack.filter((t) => chosen.has(t.id)).map((t) => t.letter).join('')));
  });
}

function showResults() {
  const g = app.game;
  if (!g || g.status !== 'finished' || modalOpen()) return;
  const ranked = g.players.map((p, k) => ({ ...p, k })).sort((a, b) => b.score - a.score);
  const best = ranked[0].score;
  const m = modal(`<h3>Final scores</h3>
    <ol class="results">${ranked.map((p, n) => `<li class="${p.score === best ? 'win' : ''}"><span class="rank">${n + 1}</span>
      <span class="avatar" style="background:${AVATAR[p.k % 4]}">${esc(initial(p.name))}</span><span class="who">${esc(p.name)}</span><span class="sc">${p.score}</span></li>`).join('')}</ol>
    <p class="muted small">Tiles left on a rack come off that player's score. A player who uses every tile gains the total.</p>
    <div class="actions"><button class="btn" data-board>See the board</button><button class="btn primary" data-lobby>Back to tables</button></div>`);
  m.el.querySelector('[data-board]').addEventListener('click', () => m.close());
  m.el.querySelector('[data-lobby]').addEventListener('click', () => { m.close(); location.hash = '#/'; });
  sfx('play');
}

async function showDefinition(word) {
  const m = modal(`<h3>${esc(word)}</h3><div data-body><p class="muted">Looking it up...</p></div>
    <div class="actions"><button class="btn primary" data-close>Close</button></div>`);
  m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
  const body = m.el.querySelector('[data-body]');
  await loadDictionary().catch(() => {});
  const valid = isWord(word);
  try {
    const defs = await define(word);
    const status = `<p class="muted small">${valid ? 'In the game dictionary.' : 'Not in the game dictionary.'}</p>`;
    body.innerHTML = defs && defs.length
      ? `${status}<ol class="defs">${defs.map((d) => `<li><em>${esc(d.part)}</em> ${esc(d.text)}</li>`).join('')}</ol>`
      : `${status}<p>No definition found online for this one.</p>`;
  } catch {
    body.innerHTML = `<p class="muted small">${valid ? 'In the game dictionary.' : 'Not in the game dictionary.'}</p><p>Definitions could not be loaded right now.</p>`;
  }
}

function showHelp() {
  if (modalOpen()) return;
  const sw = (c) => `<i style="background:linear-gradient(135deg, ${c[0]}, ${c[1]})"></i>`;
  const m = modal(`<h3>How to play</h3>
    <div class="help-grid">
      <kbd>Drag a tile</kbd><span>From your rack onto the board. Drag it back to undo, or tap a tile and then a square.</span>
      <kbd>Drag the table</kbd><span>Spin and tilt the board. Right drag or two fingers to slide it, scroll or pinch to zoom.</span>
      <kbd>Enter</kbd><span>Play your word</span>
      <kbd>Esc</kbd><span>Bring your tiles back</span>
      <kbd>Space</kbd><span>Shuffle your rack</span>
    </div>
    <div class="legend">
      <span>${sw(['#f0c065', '#b07a22'])} Word score x3</span>
      <span>${sw(['#ee8a6c', '#b84a33'])} Word score x2</span>
      <span>${sw(['#9b84f0', '#5a3fbf'])} Letter score x3</span>
      <span>${sw(['#48c2b4', '#1f7a70'])} Letter score x2</span>
    </div>
    <p class="small">The first word covers the centre star. Every word after that connects to tiles already down. Use all seven tiles in one go for ${R.FULL_RACK_BONUS} extra points. The board hides if your pointer leaves the window, so no peeking at other tabs.</p>
    <div class="actions"><button class="btn primary" data-close>Got it</button></div>`);
  m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
}

function showMenu() {
  const g = app.game;
  const playing = g?.status === 'playing' && (isHotseat(g) || myIndex(g) >= 0);
  const m = modal(`<h3>Menu</h3><div class="menu-list">
      <button class="btn" data-help>How to play</button>
      <button class="btn" data-sound>Sound: ${app.sound ? 'on' : 'off'}</button>
      ${playing ? '<button class="btn danger" data-end>End the game for everyone</button>' : ''}
      <button class="btn" data-lobby>Back to tables</button>
    </div>`);
  m.el.querySelector('[data-help]').addEventListener('click', () => { m.close(); showHelp(); });
  m.el.querySelector('[data-sound]').addEventListener('click', (e) => {
    app.sound = !app.sound;
    localStorage.setItem('tessera.sound', app.sound ? 'on' : 'off');
    e.currentTarget.textContent = `Sound: ${app.sound ? 'on' : 'off'}`;
  });
  m.el.querySelector('[data-end]')?.addEventListener('click', () => { m.close(); endGameForAll(); });
  m.el.querySelector('[data-lobby]').addEventListener('click', () => { m.close(); location.hash = '#/'; });
}

function renameDialog() {
  const m = modal(`<h3>Your name</h3><form class="name-form" style="display:grid;gap:12px">
    <input maxlength="16" value="${esc(app.me.name)}" required>
    <div class="actions"><button class="btn" type="button" data-cancel>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`);
  const input = m.el.querySelector('input');
  input.focus();
  input.select();
  m.el.querySelector('[data-cancel]').addEventListener('click', () => m.close());
  m.el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    app.me.name = name;
    saveMe();
    $('#me-name').textContent = name;
    setAvatar($('#me-avatar'), name, 0);
    m.close();
  });
}

// ---------------------------------------------------------------------------
// Little helpers

function toast(text, tone = '', ms = 3000) {
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.textContent = text;
  const box = $('#toasts');
  box.appendChild(el);
  while (box.children.length > 3) box.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, ms);
}

function initial(name) {
  return (String(name || '?').trim()[0] || '?').toUpperCase();
}

function setAvatar(el, name, k) {
  el.textContent = initial(name);
  el.style.background = AVATAR[k % 4];
}

function ago(t) {
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

let audio;
function sfx(kind) {
  if (!app.sound) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch {
    return;
  }
  const t0 = audio.currentTime + 0.01;
  const tone = (freq, at, dur, type = 'sine', gain = 0.06) => {
    const o = audio.createOscillator();
    const gn = audio.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0 + at);
    gn.gain.setValueAtTime(0.0001, t0 + at);
    gn.gain.exponentialRampToValueAtTime(gain, t0 + at + 0.008);
    gn.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
    o.connect(gn).connect(audio.destination);
    o.start(t0 + at);
    o.stop(t0 + at + dur + 0.05);
  };
  if (kind === 'place') { tone(1250, 0, 0.04, 'triangle', 0.05); tone(380, 0, 0.09, 'sine', 0.07); }
  if (kind === 'lift') { tone(700, 0, 0.05, 'triangle', 0.035); }
  if (kind === 'shuffle') { [0, 0.05, 0.1, 0.15].forEach((d, k) => tone(900 + k * 120, d, 0.04, 'triangle', 0.03)); }
  if (kind === 'play') { [523.25, 659.25, 783.99, 1046.5].forEach((f, k) => tone(f, k * 0.075, 0.35, 'sine', 0.05)); }
  if (kind === 'turn') { tone(659.25, 0, 0.25, 'sine', 0.05); tone(987.77, 0.12, 0.4, 'sine', 0.045); }
  if (kind === 'bad') { tone(196, 0, 0.18, 'triangle', 0.06); tone(147, 0.09, 0.22, 'triangle', 0.05); }
}

function measureInsets() {
  const top = $('.hud-top').getBoundingClientRect().bottom + 8;
  const bottom = 46 + 10 + 34;
  app.scene.setInsets(top, bottom);
}

// ---------------------------------------------------------------------------
// Wiring

function bindUi() {
  $$('.keypad button').forEach((b) => b.addEventListener('click', () => pressPin(b.dataset.key)));
  $('.name-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#name-input').value.trim();
    if (!name) return;
    app.me.name = name;
    saveMe();
    afterUnlock();
  });

  $$('#dict-mode button').forEach((b) => {
    b.classList.toggle('on', b.dataset.value === app.dictMode);
    b.setAttribute('aria-checked', String(b.dataset.value === app.dictMode));
    b.addEventListener('click', () => {
      app.dictMode = b.dataset.value;
      localStorage.setItem('tessera.dict', app.dictMode);
      $$('#dict-mode button').forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-checked', String(x === b));
      });
    });
  });
  const setKind = (kind) => {
    app.kind = kind;
    localStorage.setItem('tessera.kind', kind);
    $$('#game-kind button').forEach((x) => {
      x.classList.toggle('on', x.dataset.value === kind);
      x.setAttribute('aria-checked', String(x.dataset.value === kind));
    });
    $('#tessera-opts').hidden = kind !== 'tessera';
    $('#quintet-opts').hidden = kind !== 'quintet';
  };
  $$('#game-kind button').forEach((b) => b.addEventListener('click', () => setKind(b.dataset.value)));
  $$('#game-kind img[data-card]').forEach((img) => { img.src = cardDataUrl(img.dataset.card, 0.22); });
  setKind(app.kind);
  $('#create-game').addEventListener('click', createGame);
  $('#me-chip').addEventListener('click', renameDialog);
  $('#games-list').addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.open) location.hash = `#/game/${t.dataset.open}`;
    if (t.dataset.join) joinGame(t.dataset.join);
    if (t.dataset.del) deleteGame(t.dataset.del);
  });

  $$('[data-action="lobby"]').forEach((b) => b.addEventListener('click', () => { location.hash = '#/'; }));
  $('#join-room').addEventListener('click', () => tx((g) => engineOf(g).addPlayer(g, app.me)));
  $('#start-game').addEventListener('click', () => tx((g) => engineOf(g).startGame(g)));
  $('#leave-room').addEventListener('click', leaveRoom);
  $('#copy-link').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      toast('Invite link copied. Send it to your colleague along with the PIN.', 'good');
    } catch {
      toast(location.href);
    }
  });
  $('#seats').addEventListener('click', (e) => {
    const id = e.target.closest('[data-remove]')?.dataset.remove;
    if (id) tx((g) => engineOf(g).removePlayer(g, id));
  });
  $('#add-player').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#add-player-name').value.trim();
    if (!name) return;
    $('#add-player-name').value = '';
    tx((g) => engineOf(g).addPlayer(g, { id: `local-${rand(6)}`, name }));
  });

  $('#btn-play').addEventListener('click', doPlay);
  $('#btn-pass').addEventListener('click', doPass);
  $('#btn-swap').addEventListener('click', doSwap);
  $('#btn-recall').addEventListener('click', doRecall);
  $('#btn-shuffle').addEventListener('click', doShuffle);
  $('#btn-view').addEventListener('click', () => app.scene.resetView());
  $('#btn-top').addEventListener('click', () => app.scene.topView());
  $('#btn-rotate').addEventListener('click', () => app.scene.rotateQuarter());
  $('#btn-menu').addEventListener('click', showMenu);
  $('#btn-log').addEventListener('click', () => {
    const d = $('#log-drawer');
    d.hidden = !d.hidden;
    $('#btn-log').classList.toggle('on', !d.hidden);
    renderLog();
  });
  $('#close-log').addEventListener('click', () => {
    $('#log-drawer').hidden = true;
    $('#btn-log').classList.remove('on');
  });
  $('#log-list').addEventListener('click', (e) => {
    const w = e.target.closest('[data-word]')?.dataset.word;
    if (w) showDefinition(w);
  });
  $('#curtain-go').addEventListener('click', () => {
    app.revealed = turnKey(app.game);
    sfx('turn');
    if (kindOf(app.game) === 'quintet') app.quintet.render();
    else renderGame();
  });

  document.addEventListener('keydown', (e) => {
    if (app.screen === 'gate') {
      if (/^\d$/.test(e.key)) pressPin(e.key);
      else if (e.key === 'Backspace') pressPin('back');
      return;
    }
    if (app.screen !== 'game' || modalOpen() || e.target.closest('input, textarea')) return;
    if (e.key === 'Enter') { e.preventDefault(); doPlay(); }
    else if (e.key === 'Escape') doRecall();
    else if (e.key === ' ') { e.preventDefault(); doShuffle(); }
  });

  window.addEventListener('resize', () => { if (app.screen === 'game') measureInsets(); });
  setInterval(() => { if (app.screen === 'lobby') renderLobby(); }, 30000);
  bindBlackout();
}

boot();
