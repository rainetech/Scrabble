// The Quintet game screen: hand bookkeeping, the HUD, moves, the log and dialogs.
// Shared helpers (store, toasts, dialogs, sound, turn logic) come from the app in `ctx`.
import * as Q from './rules.js';
import { QuintetScene } from './scene.js';
import { SIDE_COLORS, SIDE_NAMES, suitSvg, cardName, cardShort } from './look.js';
import { cardDataUrl } from './cards.js';

const SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };
const RANK_ORDER = 'A23456789TJQK';

/** Jacks first (wild, then remove), then by suit and rank, so the hand stays tidy. */
function compareCards(a, b) {
  const ja = Q.isJack(a.card) ? (Q.isWild(a.card) ? 0 : 1) : 2;
  const jb = Q.isJack(b.card) ? (Q.isWild(b.card) ? 0 : 1) : 2;
  if (ja !== jb) return ja - jb;
  if (a.card[1] !== b.card[1]) return SUIT_ORDER[a.card[1]] - SUIT_ORDER[b.card[1]];
  return RANK_ORDER.indexOf(a.card[0]) - RANK_ORDER.indexOf(b.card[0]);
}

export function createQuintetUi(ctx) {
  const { app, $, esc, toast, modal, confirmDialog, sfx } = ctx;
  const ui = {
    scene: null,
    starting: null,
    hand: [],
    handKey: null,
    seq: 0,
    selected: null,
    pending: null, // { id, cell, kind }
    spent: null, // { id, version }: the card just played or traded, until the game moves on
    curtainHold: 0, // pass and play: when the curtain may come down after a move, so it can be seen
    holdTimer: null,
    shownResults: new Set(),
  };

  const game = () => app.game;
  const isQuintet = (g = game()) => g?.type === Q.TYPE;
  const onScreen = () => app.screen === 'quintet' && isQuintet();
  const sideOf = (g, ci) => (ci >= 0 ? g.players[ci].side : -1);

  // ---------------------------------------------------------------------------
  // Scene

  function ensureScene() {
    if (ui.scene) return Promise.resolve(ui.scene);
    if (!ui.starting) {
      ui.starting = (async () => {
        const sc = new QuintetScene($('#stage'), { onSelect, onDrop, onCell });
        await sc.init();
        ui.scene = sc;
        window.__tessera.quintetScene = sc;
        return sc;
      })().catch((err) => {
        console.error(err);
        ui.starting = null;
        toast('3D graphics could not start in this browser. Try Chrome, Edge, Safari or Firefox.', 'bad', 8000);
        throw err;
      });
    }
    return ui.starting;
  }

  function setVisible(on) {
    ui.scene?.setVisible(on);
  }

  function measure() {
    if (!ui.scene) return;
    const screen = $('#screen-quintet');
    const top = screen.querySelector('.hud-top').getBoundingClientRect().bottom + 8;
    // With room beside the hand, the buttons sit to its right and the board grows.
    const spare = (innerWidth - (ui.scene.handWidthPx || 700)) / 2;
    screen.classList.toggle('side-actions', innerWidth > innerHeight && spare >= 200);
    const turn = $('#q-turn');
    let above = parseFloat(getComputedStyle(turn).bottom);
    if (!Number.isFinite(above)) above = (ui.scene.handAreaPx || 190) + 66;
    ui.scene.setInsets(top, above + Math.max(turn.offsetHeight, innerWidth <= 640 ? 42 : 24) + 6);
  }

  // ---------------------------------------------------------------------------
  // Updates from the store

  function update(g, prev) {
    const entering = app.screen !== 'quintet';
    if (entering) {
      ctx.show('quintet');
      ensureScene().then(() => {
        if (!onScreen()) return;
        ui.scene.setVisible(true);
        measure();
        ui.scene.resetView(false);
        render();
      }).catch(() => {});
      if (!localStorage.getItem('tessera.quintetHelpSeen')) {
        localStorage.setItem('tessera.quintetHelpSeen', '1');
        setTimeout(() => { if (onScreen()) showHelp(); }, 1100);
      }
    }
    syncHand(g);
    announce(prev, g);
    render();
    if (g.status === 'finished' && !ui.shownResults.has(g.id)) {
      ui.shownResults.add(g.id);
      setTimeout(showResults, entering ? 700 : 2600);
    }
  }

  function reset() {
    ui.hand = [];
    ui.handKey = null;
    ui.selected = null;
    ui.pending = null;
    ui.spent = null;
  }

  function syncHand(g) {
    const ci = ctx.controlIndex(g);
    const key = `${g.id}:${ci >= 0 ? g.players[ci].id : 'none'}`;
    if (ui.handKey !== key) {
      ui.handKey = key;
      ui.hand = [];
      ui.selected = null;
      ui.pending = null;
      ui.spent = null;
    }
    // The card just played leaves the hand by name, even if an identical one is drawn.
    if (ui.spent && (g.version || 0) > ui.spent.version) {
      ui.hand = ui.hand.filter((t) => t.id !== ui.spent.id);
      ui.spent = null;
    }
    if (ci < 0) {
      ui.hand = [];
      return;
    }
    const pool = Q.cardsOf(g.players[ci].hand);
    const kept = [];
    for (const t of ui.hand) {
      const k = pool.indexOf(t.card);
      if (k >= 0) {
        pool.splice(k, 1);
        kept.push(t);
      }
    }
    for (const card of pool) kept.push({ id: `q${++ui.seq}`, card });
    kept.sort(compareCards);
    ui.hand = kept;
    const side = sideOf(g, ci);
    if (ui.selected && !kept.some((t) => t.id === ui.selected)) ui.selected = null;
    if (ui.pending) {
      const t = kept.find((x) => x.id === ui.pending.id);
      if (!t || !Q.targetsFor(g, t.card, side).includes(ui.pending.cell)) ui.pending = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Choosing a move

  function handItems() {
    const g = game();
    const ci = ctx.controlIndex(g);
    if (ci < 0 || ctx.curtainUp(g) || g.status !== 'playing') return [];
    const side = sideOf(g, ci);
    return ui.hand.map((t) => ({ id: t.id, card: t.card, dead: Q.isDead(g, t.card), targets: Q.targetsFor(g, t.card, side) }));
  }

  function whyNot(card, cell) {
    const g = game();
    const ch = g.board[cell];
    if (Q.isCorner(cell)) return 'The corners are free spaces. They already count for everyone.';
    if (Q.isRemove(card)) {
      if (ch === '.') return 'A remove jack takes away an opposing chip. Pick a chip of another colour.';
      if (ch === Q.SIDE_CHARS[sideOf(g, ctx.controlIndex(g))]) return 'That chip is yours. Pick one of another colour.';
      return 'That chip is part of a finished line, so it stays.';
    }
    if (ch !== '.') return 'That space is taken.';
    if (Q.isWild(card)) return 'That space is taken.';
    return `The ${cardName(card)} goes on one of its own two spaces.`;
  }

  function choose(id, cell) {
    const t = ui.hand.find((x) => x.id === id);
    if (!t) return;
    ui.selected = id;
    ui.pending = { id, cell, kind: Q.isRemove(t.card) ? 'remove' : 'place' };
    sfx('place');
    render();
    if (!ctx.canAct(game())) toast(`It's ${game().players[game().turn].name}'s turn. Your move is ready for when it comes round.`);
  }

  function onSelect(id) {
    if (!handItems().length) return;
    ui.selected = id;
    if (ui.pending && ui.pending.id !== id) ui.pending = null;
    sfx('lift');
    render();
  }

  function onDrop(id, cell, valid) {
    const t = ui.hand.find((x) => x.id === id);
    if (!t) return;
    if (!valid) {
      toast(whyNot(t.card, cell), 'bad');
      sfx('bad');
      return;
    }
    choose(id, cell);
  }

  function onCell(cell) {
    const g = game();
    const items = handItems();
    if (!items.length) return;
    if (ui.pending && ui.pending.cell === cell) return;
    const sel = items.find((t) => t.id === ui.selected);
    if (sel) {
      if (sel.targets.includes(cell)) choose(sel.id, cell);
      else {
        toast(whyNot(sel.card, cell), 'bad');
        sfx('bad');
      }
      return;
    }
    // Nothing chosen yet: use the card that naturally fits the space tapped.
    const ch = g.board[cell];
    const side = sideOf(g, ctx.controlIndex(g));
    if (ch === '.' && !Q.isCorner(cell)) {
      const normal = items.find((t) => !Q.isJack(t.card) && t.targets.includes(cell));
      if (normal) return choose(normal.id, cell);
      const wild = items.find((t) => Q.isWild(t.card));
      toast(wild
        ? `That is the ${cardName(Q.layoutOf(g)[cell])} space. Pick your wild jack first to use it here.`
        : `That is the ${cardName(Q.layoutOf(g)[cell])} space, and you don't hold that card.`);
    } else if (Q.SIDE_CHARS.includes(ch) && ch !== Q.SIDE_CHARS[side]) {
      const rem = items.find((t) => Q.isRemove(t.card) && t.targets.includes(cell));
      if (rem) return choose(rem.id, cell);
      toast(Q.lockedCells(g).has(cell)
        ? 'That chip is part of a finished line, so it stays.'
        : 'You need a remove jack (hearts or spades) to take that chip away.');
    }
  }

  function cancel() {
    if (!ui.pending && !ui.selected) return;
    ui.pending = null;
    ui.selected = null;
    sfx('lift');
    render();
  }

  // ---------------------------------------------------------------------------
  // Actions

  async function doPlay() {
    const g = game();
    if (!g || app.busy) return;
    if (!ctx.canAct(g)) {
      toast(g.status === 'playing' ? `It's ${g.players[g.turn].name}'s turn.` : 'This game is over.');
      return;
    }
    if (!ui.pending) {
      toast('Pick a card, then a glowing space.');
      return;
    }
    const t = ui.hand.find((x) => x.id === ui.pending.id);
    const cell = ui.pending.cell;
    const kind = ui.pending.kind;
    ui.spent = { id: t.id, version: g.version || 0 };
    if (ctx.isHotseat(g)) ui.curtainHold = Date.now() + 1500;
    const r = await ctx.tx((g2) => Q.applyPlay(g2, ctx.controlIndex(g2), t.card, cell), g.version);
    if (!r.ok) {
      ui.spent = null;
      ui.curtainHold = 0;
      return;
    }
    ui.pending = null;
    ui.selected = null;
    const made = r.result?.lines?.length || 0;
    if (made) {
      sfx('play');
      toast(made > 1 ? 'Two lines of five in one go!' : 'A line of five!', 'gold', 3500);
    } else {
      sfx(kind === 'remove' ? 'lift' : 'place');
    }
    render();
  }

  async function doTrade() {
    const g = game();
    if (!ctx.canAct(g)) return;
    const items = handItems();
    const dead = items.filter((t) => t.dead);
    if (!dead.length) return;
    const pick = dead.find((t) => t.id === ui.selected) || dead[0];
    const ok = await confirmDialog({
      title: 'Trade a dead card?',
      body: `Both ${cardName(pick.card)} spaces are taken. Put it down and draw a new card. You can do this once a turn, then play as normal.`,
      ok: 'Trade it',
    });
    if (!ok) return;
    ui.spent = { id: pick.id, version: g.version || 0 };
    const r = await ctx.tx((g2) => Q.applyTrade(g2, ctx.controlIndex(g2), pick.card), g.version);
    if (!r.ok) ui.spent = null;
    if (r.ok) {
      if (ui.selected === pick.id) ui.selected = null;
      toast('Traded. You drew a new card.', 'good');
      sfx('shuffle');
    }
  }

  async function doPass() {
    const g = game();
    if (!ctx.canAct(g)) return;
    const ok = await confirmDialog({ title: 'Pass this turn?', body: 'None of your cards can be played right now, so play moves on.', ok: 'Pass' });
    if (!ok) return;
    await ctx.tx((g2) => Q.applyPass(g2, ctx.controlIndex(g2)), g.version);
  }

  async function endForAll() {
    const g = game();
    const ok = await confirmDialog({ title: 'End the game for everyone?', body: 'The side with the most lines of five wins. Level means a draw.', ok: 'End game', danger: true });
    if (!ok) return;
    const idx = ctx.isHotseat(g) ? g.turn : ctx.myIndex(g);
    await ctx.tx((g2) => Q.endGameEarly(g2, idx));
  }

  // ---------------------------------------------------------------------------
  // Rendering

  function render() {
    const g = game();
    if (!g || !isQuintet(g) || app.screen !== 'quintet') return;
    renderSides(g);
    renderLast(g);
    $('#q-deck').textContent = Math.floor(g.deck.length / 2);
    const curtain = ctx.curtainUp(g);
    // In pass and play the curtain waits a moment after a move, so everyone sees it land.
    const wait = curtain ? ui.curtainHold - Date.now() : 0;
    $('#curtain').hidden = !curtain || wait > 0;
    if (wait > 0 && !ui.holdTimer) {
      ui.holdTimer = setTimeout(() => {
        ui.holdTimer = null;
        render();
      }, wait + 20);
    }
    if (curtain) {
      $('#curtain-name').textContent = g.players[g.turn].name;
      $('#curtain-go').textContent = 'Show my cards';
    }
    document.title = ctx.canAct(g) && !ctx.isHotseat(g) ? '● Your turn · Quintet' : 'Quintet';
    renderScene(g);
    renderActions();
    renderLog();
  }

  function renderScene(g) {
    if (!ui.scene) return;
    const ci = ctx.controlIndex(g);
    const lm = g.lastMove;
    const pile = Q.cardsOf(g.discard);
    ui.scene.setState({
      gameId: g.id,
      layout: Q.layoutOf(g),
      board: g.board,
      lines: g.lines,
      hand: handItems(),
      selected: ui.selected,
      side: sideOf(g, ci),
      pending: ui.pending ? { cell: ui.pending.cell, kind: ui.pending.kind } : null,
      last: lm ? { cell: lm.x, kind: lm.k, key: `${lm.p}:${lm.x}:${g.log.length}` } : null,
      deck: Math.floor(g.deck.length / 2),
      discard: pile.slice(-3),
      discardCount: pile.length,
      sides: g.sides || 2,
      turnSide: g.status === 'playing' ? sideOf(g, g.turn) : -1,
      winner: g.status === 'finished' && g.winner >= 0 ? g.winner : -1,
    });
  }

  function renderSides(g) {
    const counts = Q.linesBySide(g);
    const finished = g.status === 'finished';
    const mySide = ctx.isHotseat(g) ? -1 : sideOf(g, ctx.myIndex(g));
    const html = [];
    for (let s = 0; s < g.sides; s++) {
      const members = g.players.map((p, k) => ({ p, k })).filter((x) => x.p.side === s);
      const turn = !finished && g.players[g.turn]?.side === s;
      const pips = Array.from({ length: g.needed }, (_, k) => `<i class="${k < counts[s] ? 'on' : ''}"></i>`).join('');
      const names = members.map(({ p, k }) => `<span class="${!finished && g.turn === k ? 'now' : ''}">${esc(p.name)}${!ctx.isHotseat(g) && p.id === app.me.id ? '<em> (you)</em>' : ''}</span>`).join('<span class="amp">&amp;</span>');
      const crown = finished && g.winner === s
        ? '<span class="winner"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z" fill="currentColor"/></svg></span>'
        : '';
      const awayN = members.reduce((n, { p }) => n + (p.away || 0), 0);
      const awayTip = members.filter(({ p }) => p.away).map(({ p }) => `${p.name} ${p.away}`).join(', ');
      const away = awayN > 0
        ? `<span class="away" title="Times they left the window during their turn: ${esc(awayTip)}"><svg viewBox="0 0 24 24" width="12" height="12"><path d="M3 3l18 18M6.6 6.6C4.2 8.1 2.6 10.3 2 12c1 2.5 5 7 10 7 1.9 0 3.6-.6 5.1-1.5M10.6 5.1A10.7 10.7 0 0112 5c5 0 9 4.5 10 7a13 13 0 01-3.2 4.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>${awayN}</span>`
        : '';
      html.push(`<div class="side-card ${turn ? 'turn' : ''} ${s === mySide ? 'me' : ''}" style="--side:${SIDE_COLORS[s]}">
        ${crown}${away}<span class="chip-dot s${s}"></span>
        <span class="side-names">${names}</span>
        <span class="side-lines" title="${counts[s]} of ${g.needed} lines">${pips}</span>
      </div>`);
    }
    $('#q-sides').innerHTML = html.join('');
  }

  function renderLast(g) {
    const el = $('#q-last');
    const top = g.discard.slice(-2);
    const entry = [...g.log].reverse().find((e) => e.c && (e.t === 'play' || e.t === 'remove' || e.t === 'trade'));
    if (!top || !entry) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const img = el.querySelector('img');
    const url = cardDataUrl(top, 0.4);
    if (img.getAttribute('src') !== url) img.src = url;
    img.alt = cardName(top);
    el.querySelector('span').textContent = `${g.players[entry.p]?.name ?? 'Someone'} played`;
  }

  function renderActions() {
    const g = game();
    if (!g || !isQuintet(g)) return;
    const can = ctx.canAct(g);
    const ci = ctx.controlIndex(g);
    const playing = g.status === 'playing' && ci >= 0;
    $('#q-actions').hidden = !playing || ctx.curtainUp(g);
    const items = handItems();
    const anyDead = items.some((t) => t.dead);
    const play = $('#q-play');
    play.disabled = !can || !ui.pending || app.busy;
    play.querySelector('span').textContent = ui.pending?.kind === 'remove' ? 'Remove chip' : 'Place chip';
    $('#q-cancel').hidden = !ui.pending && !ui.selected;
    $('#q-trade').hidden = !anyDead;
    $('#q-trade').disabled = !can || g.traded || app.busy;
    const stuck = can && !Q.hasPlay(g, ci) && !Q.canTrade(g, ci);
    $('#q-pass').hidden = !stuck;
    renderTurnLine(g);
  }

  function renderTurnLine(g) {
    const el = $('#q-turn');
    const ci = ctx.controlIndex(g);
    if (g.status === 'finished') {
      if (g.winner >= 0) {
        const names = Q.sideNames(g, g.winner).map(esc).join(' and ');
        el.innerHTML = `Game over. <b>${names}</b> ${Q.sideNames(g, g.winner).length > 1 ? 'win' : 'wins'}.`;
      } else {
        el.innerHTML = 'Game over. <b>A draw.</b>';
      }
      return;
    }
    if (ctx.curtainUp(g)) {
      el.innerHTML = '';
      return;
    }
    if (ci < 0) {
      el.innerHTML = `Watching. <b>${esc(g.players[g.turn]?.name)}</b> to play.`;
      return;
    }
    if (ui.pending) {
      const t = ui.hand.find((x) => x.id === ui.pending.id);
      const what = ui.pending.kind === 'remove' ? 'Remove this chip' : Q.isWild(t.card) ? 'Wild card: place a chip here' : `Place a chip on the ${esc(cardShort(t.card))}`;
      el.innerHTML = ctx.canAct(g) ? `${what}? <b>Press Place chip</b> to confirm.` : `${what} when your turn comes.`;
      return;
    }
    if (ctx.canAct(g)) {
      el.innerHTML = ctx.isHotseat(g)
        ? `<b>${esc(g.players[g.turn].name)}</b>, it's your turn. Pick a card.`
        : '<b>Your turn.</b> Pick a card, then a glowing space.';
      if (g.traded) el.innerHTML = '<b>Your turn.</b> Card traded. Now play one.';
    } else {
      el.innerHTML = `Waiting for <b>${esc(g.players[g.turn]?.name)}</b>. You can plan your move.`;
    }
  }

  // ---------------------------------------------------------------------------
  // Log and announcements

  function cardHtml(card) {
    return `<span class="card-chip ${Q.isRed(card) ? 'red' : ''}">${Q.rankLabel(card)}${suitSvg(card[1], 12)}</span>`;
  }

  function describe(e, g) {
    const who = esc(g.players[e.p]?.name ?? 'Someone');
    const sideWord = (s) => esc(Q.sideNames(g, s).join(' and '));
    switch (e.t) {
      case 'start': return { html: 'The game began.' };
      case 'play': return {
        html: `<span class="who">${who}</span> played ${cardHtml(e.c)}${Q.isWild(e.c) ? ' as a wild card' : ''}${e.n ? `, making ${e.n > 1 ? 'two lines' : 'a line'} of five` : ''}`,
        text: `${g.players[e.p]?.name ?? 'Someone'} played ${cardShort(e.c)}${e.n ? `, making ${e.n > 1 ? 'two lines' : 'a line'} of five` : ''}`,
        gold: !!e.n,
      };
      case 'remove': return {
        html: `<span class="who">${who}</span> used ${cardHtml(e.c)} to remove a chip`,
        text: `${g.players[e.p]?.name ?? 'Someone'} removed a chip with ${cardShort(e.c)}`,
      };
      case 'trade': return { html: `<span class="who">${who}</span> traded a dead ${cardHtml(e.c)}`, text: `${g.players[e.p]?.name ?? 'Someone'} traded a dead card` };
      case 'pass': return { html: `<span class="who">${who}</span> passed`, text: `${g.players[e.p]?.name ?? 'Someone'} passed` };
      case 'reshuffle': return { html: 'The discard pile was shuffled into a new deck.' };
      case 'win': return { html: `<span class="who">${sideWord(e.s)}</span> won the game` };
      case 'stop': return { html: `<span class="who">${who}</span> ended the game` };
      case 'stall': return { html: 'Nobody could move, so the game ended.' };
      default: return { html: '' };
    }
  }

  function renderLog() {
    const g = game();
    if (!g || $('#q-log-drawer').hidden) return;
    $('#q-log-list').innerHTML = [...g.log].reverse().map((e) => {
      const d = describe(e, g);
      return d.html ? `<li>${d.html}<span class="t">${ctx.ago(e.at)}</span></li>` : '';
    }).join('');
  }

  function announce(prev, g) {
    if (!prev || prev.id !== g.id) return;
    const fresh = g.log.slice(prev.log.length);
    for (const e of fresh) {
      if (ctx.isHotseat(g) || e.p === ctx.myIndex(g)) continue;
      const d = describe(e, g);
      if (d.text) toast(d.text, d.gold ? 'gold' : '', 4200);
    }
    const ci = ctx.controlIndex(g);
    const wasMine = prev.status === 'playing' && prev.turn === ci;
    if (ctx.canAct(g) && !wasMine && !ctx.isHotseat(g)) {
      sfx('turn');
      toast("It's your turn", 'good');
    }
  }

  // ---------------------------------------------------------------------------
  // Dialogs

  function showResults() {
    const g = game();
    if (!g || !isQuintet(g) || g.status !== 'finished' || ctx.modalOpen()) return;
    const counts = Q.linesBySide(g);
    const title = g.winner >= 0
      ? `${Q.sideNames(g, g.winner).join(' and ')} ${Q.sideNames(g, g.winner).length > 1 ? 'win' : 'wins'}`
      : 'A draw';
    const rows = [];
    for (let s = 0; s < g.sides; s++) {
      rows.push(`<li class="${g.winner === s ? 'win' : ''}"><span class="chip-dot s${s}" style="--side:${SIDE_COLORS[s]}"></span>
        <span class="who">${esc(Q.sideNames(g, s).join(' and '))}</span><span class="sc">${counts[s]}<small> ${counts[s] === 1 ? 'line' : 'lines'}</small></span></li>`);
    }
    const m = modal(`<h3>${esc(title)}</h3>
      <ol class="results">${rows.join('')}</ol>
      <div class="actions"><button class="btn" data-board>See the board</button><button class="btn primary" data-lobby>Back to tables</button></div>`);
    m.el.querySelector('[data-board]').addEventListener('click', () => m.close());
    m.el.querySelector('[data-lobby]').addEventListener('click', () => { m.close(); location.hash = '#/'; });
    sfx('play');
  }

  function showHelp() {
    if (ctx.modalOpen()) return;
    const m = modal(`<h3>How to play Quintet</h3>
      <p>Play a card from your hand to put a chip on a matching space. Each card has two spaces on the board. Make lines of five in a row: across, down or diagonally.</p>
      <div class="help-grid">
        <kbd>Pick a card</kbd><span>Its spaces glow. Tap one, then press Place chip. You can also drag the card onto the board, or tap a space and the matching card is used.</span>
        <kbd>Enter</kbd><span>Place the chip</span>
        <kbd>Esc</kbd><span>Change your mind</span>
        <kbd>Drag the table</kbd><span>Spin and tilt the board. Right drag or two fingers to slide it, scroll or pinch to zoom.</span>
      </div>
      <div class="q-help-cards">
        <figure><img src="${cardDataUrl('JD', 0.32)}" alt=""><figcaption>Jack of clubs or diamonds: wild, any open space</figcaption></figure>
        <figure><img src="${cardDataUrl('JS', 0.32)}" alt=""><figcaption>Jack of hearts or spades: remove an opposing chip</figcaption></figure>
      </div>
      <p class="small">The four corners count for everyone. A chip in a finished line can't be removed. Two players, or two pairs, need two lines to win, and a second line may share one chip with the first. Three players need one line. If both spaces for a card are taken, it's a dead card: trade it once a turn.</p>
      <div class="actions"><button class="btn primary" data-close>Got it</button></div>`);
    m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
  }

  function showMenu() {
    const g = game();
    const playing = g?.status === 'playing' && (ctx.isHotseat(g) || ctx.myIndex(g) >= 0);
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
    m.el.querySelector('[data-end]')?.addEventListener('click', () => { m.close(); endForAll(); });
    m.el.querySelector('[data-lobby]').addEventListener('click', () => { m.close(); location.hash = '#/'; });
  }

  // ---------------------------------------------------------------------------
  // Wiring

  function bind() {
    $('#q-play').addEventListener('click', doPlay);
    $('#q-cancel').addEventListener('click', cancel);
    $('#q-trade').addEventListener('click', doTrade);
    $('#q-pass').addEventListener('click', doPass);
    $('#q-view').addEventListener('click', () => ui.scene?.resetView());
    $('#q-top').addEventListener('click', () => ui.scene?.topView());
    $('#q-rotate').addEventListener('click', () => ui.scene?.rotateQuarter());
    $('#q-menu').addEventListener('click', showMenu);
    $('#q-help').addEventListener('click', showHelp);
    $('#q-log').addEventListener('click', () => {
      const d = $('#q-log-drawer');
      d.hidden = !d.hidden;
      $('#q-log').classList.toggle('on', !d.hidden);
      renderLog();
    });
    $('#q-close-log').addEventListener('click', () => {
      $('#q-log-drawer').hidden = true;
      $('#q-log').classList.remove('on');
    });
    document.addEventListener('keydown', (e) => {
      if (!onScreen() || ctx.modalOpen() || e.target.closest('input, textarea')) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        doPlay();
      } else if (e.key === 'Escape') {
        cancel();
      }
    });
    // Re-fit the board after a real size change (a rotated phone, a resized window),
    // but not when a mobile browser bar slides in and out.
    let fitTimer = 0;
    let fitSize = [innerWidth, innerHeight];
    window.addEventListener('resize', () => {
      if (!onScreen()) return;
      measure();
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => {
        const [w, h] = fitSize;
        if (!onScreen() || (w === innerWidth && Math.abs(h - innerHeight) < 120)) return;
        fitSize = [innerWidth, innerHeight];
        measure();
        ui.scene?.resetView();
      }, 200);
    });
  }

  bind();
  return { update, render, renderActions, reset, setVisible, showHelp, state: ui, SIDE_NAMES };
}
