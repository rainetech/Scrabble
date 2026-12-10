// Run with: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../js/quintet/rules.js';

const setup = (names = ['Ann', 'Ben'], seed = 7) => {
  const rng = Q.makeRng(seed);
  const g = Q.createGame({ id: 'q1', host: { id: 'p0', name: names[0] }, rng });
  names.slice(1).forEach((n, k) => Q.addPlayer(g, { id: `p${k + 1}`, name: n }));
  Q.startGame(g, rng);
  return g;
};

/** Puts chips straight onto the board for a side, for setting up positions. */
const chips = (g, side, cells) => {
  for (const c of cells) g.board = g.board.slice(0, c) + Q.SIDE_CHARS[side] + g.board.slice(c + 1);
};

/** Gives the player whose turn it is a specific card. */
const give = (g, card) => {
  const p = g.players[g.turn];
  p.hand = card + p.hand.slice(2);
  return g.turn;
};

test('layout has four free corners and every non-jack card twice, opposite each other', () => {
  assert.equal(Q.LAYOUT.length, 100);
  assert.deepEqual(Q.CORNERS.map((i) => Q.LAYOUT[i]), ['**', '**', '**', '**']);
  const cards = Object.keys(Q.SPACES);
  assert.equal(cards.length, 48);
  for (const c of cards) {
    assert.equal(c[0] === 'J', false);
    assert.equal(Q.SPACES[c].length, 2);
    assert.equal(Q.SPACES[c][0] + Q.SPACES[c][1], 99);
  }
});

test('deck is two packs of 52', () => {
  const d = Q.cardsOf(Q.newDeck(Q.makeRng(3)));
  assert.equal(d.length, 104);
  assert.equal(d.filter((c) => c === 'JH').length, 2);
  assert.equal(d.filter((c) => c === '7D').length, 2);
});

test('the stored board satisfies the database rule of 225 characters', () => {
  const g = setup();
  assert.equal(g.board.length, 225);
  const i = give(g, '5H');
  Q.applyPlay(g, i, '5H', Q.SPACES['5H'][0]);
  assert.equal(g.board.length, 225);
});

test('dealing: hand sizes, sides and lines needed by player count', () => {
  const two = setup(['A', 'B']);
  assert.deepEqual(two.players.map((p) => Q.cardsOf(p.hand).length), [7, 7]);
  assert.equal(two.sides, 2);
  assert.equal(two.needed, 2);
  const three = setup(['A', 'B', 'C']);
  assert.deepEqual(three.players.map((p) => p.side), [0, 1, 2]);
  assert.equal(three.needed, 1);
  assert.equal(Q.cardsOf(three.players[0].hand).length, 6);
  const four = setup(['A', 'B', 'C', 'D']);
  assert.deepEqual(four.players.map((p) => p.side), [0, 1, 0, 1]);
  assert.equal(four.needed, 2);
  assert.equal(Q.cardsOf(four.deck).length, 104 - 24);
});

test('a normal card goes only on its own open spaces, then you draw', () => {
  const g = setup();
  const i = give(g, '9C');
  const [a, b] = Q.SPACES['9C'];
  assert.throws(() => Q.applyPlay(g, i, '9C', 50 === a ? 51 : 50), /cannot go there/);
  const before = g.deck.length;
  Q.applyPlay(g, i, '9C', a);
  assert.equal(g.board[a], Q.SIDE_CHARS[g.players[i].side]);
  assert.equal(Q.cardsOf(g.players[i].hand).length, 7);
  assert.equal(g.deck.length, before - 2);
  assert.equal(g.discard.slice(-2), '9C');
  assert.equal(g.turn, 1 - i);
  assert.deepEqual(Q.targetsFor(g, '9C', 0), [b]);
});

test('corners are free and count for everyone', () => {
  const g = setup();
  assert.equal(Q.targetsFor(g, 'JD', 0).includes(0), false);
  // Corner 0 plus cells 1..4 makes a line for side 0.
  chips(g, 0, [1, 2, 3]);
  const i = give(g, Q.LAYOUT[4]);
  g.players[i].side = 0;
  const r = Q.applyPlay(g, i, Q.LAYOUT[4], 4);
  assert.equal(r.lines.length, 1);
  assert.deepEqual(r.lines[0], [0, 1, 2, 3, 4]);
});

test('wild jacks go anywhere open; remove jacks lift an opposing chip not in a line', () => {
  const g = setup();
  const i = give(g, 'JC');
  const side = g.players[i].side;
  Q.applyPlay(g, i, 'JC', 55);
  assert.equal(g.board[55], Q.SIDE_CHARS[side]);
  const j = give(g, 'JS');
  assert.throws(() => Q.applyPlay(g, j, 'JS', 56), /cannot be removed/);
  Q.applyPlay(g, j, 'JS', 55);
  assert.equal(g.board[55], '.');
  assert.equal(g.lastMove.k, 'remove');
});

test('chips in a finished line are safe from remove jacks', () => {
  const g = setup();
  const i = give(g, Q.LAYOUT[15]);
  const side = g.players[i].side;
  chips(g, side, [11, 12, 13, 14]);
  Q.applyPlay(g, i, Q.LAYOUT[15], 15);
  assert.equal(g.lines.length, 1);
  const j = give(g, 'JH');
  assert.deepEqual(Q.targetsFor(g, 'JH', g.players[j].side).filter((c) => c >= 11 && c <= 15), []);
});

test('a row of nine makes two lines that share one chip, and two lines win', () => {
  const g = setup();
  const i = give(g, Q.LAYOUT[24]);
  const side = g.players[i].side;
  chips(g, side, [20, 21, 22, 23, 25, 26, 27, 28]);
  const r = Q.applyPlay(g, i, Q.LAYOUT[24], 24);
  assert.equal(r.lines.length, 2);
  assert.deepEqual(r.lines, [[20, 21, 22, 23, 24], [24, 25, 26, 27, 28]]);
  assert.equal(g.status, 'finished');
  assert.equal(g.winner, side);
  assert.equal(g.log.at(-1).t, 'win');
});

test('a second line in the same row needs four fresh chips', () => {
  const g = setup();
  const side = g.players[g.turn].side;
  g.lines.push({ s: side, c: [30, 31, 32, 33, 34] });
  chips(g, side, [30, 31, 32, 33, 34, 35, 36]);
  const i = give(g, Q.LAYOUT[37]);
  const r = Q.applyPlay(g, i, Q.LAYOUT[37], 37);
  assert.equal(r.lines.length, 0);
  assert.deepEqual(Q.newLinesAt(g.board.slice(0, 38) + Q.SIDE_CHARS[side] + g.board.slice(39), g.lines, 38, side), [[34, 35, 36, 37, 38]]);
});

test('diagonal lines are found', () => {
  const g = setup();
  const i = give(g, Q.LAYOUT[44]);
  const side = g.players[i].side;
  chips(g, side, [11, 22, 33]);
  const r = Q.applyPlay(g, i, Q.LAYOUT[44], 44);
  // Corner 0 counts, so 0, 11, 22, 33, 44 is a line.
  assert.deepEqual(r.lines, [[0, 11, 22, 33, 44]]);
});

test('three players need just one line', () => {
  const g = setup(['A', 'B', 'C']);
  const i = give(g, Q.LAYOUT[64]);
  const side = g.players[i].side;
  chips(g, side, [60, 61, 62, 63]);
  Q.applyPlay(g, i, Q.LAYOUT[64], 64);
  assert.equal(g.status, 'finished');
  assert.equal(g.winner, side);
});

test('dead cards can be traded once a turn', () => {
  const g = setup();
  const [a, b] = Q.SPACES['QD'];
  chips(g, 1, [a, b]);
  const i = give(g, 'QD');
  assert.equal(Q.isDead(g, 'QD'), true);
  assert.equal(Q.canTrade(g, i), true);
  Q.applyTrade(g, i, 'QD');
  assert.equal(Q.cardsOf(g.players[i].hand).length, 7);
  assert.equal(g.turn, i);
  g.players[i].hand = 'QD' + g.players[i].hand.slice(2);
  assert.throws(() => Q.applyTrade(g, i, 'QD'), /one dead card/);
  assert.throws(() => Q.applyTrade(g, i, g.players[i].hand.slice(2, 4)), /still be played|one dead card/);
});

test('the discard pile is reshuffled when the deck runs out', () => {
  const g = setup();
  g.discard = g.deck.slice(0, 20);
  g.deck = '';
  const i = give(g, Q.LAYOUT[1]);
  Q.applyPlay(g, i, Q.LAYOUT[1], 1);
  assert.equal(Q.cardsOf(g.players[i].hand).length, 7);
  assert.ok(g.log.some((e) => e.t === 'reshuffle'));
});

test('passing needs no playable card; ending early picks the side with more lines', () => {
  const g = setup();
  const i = g.turn;
  assert.throws(() => Q.applyPass(g, i), /can play/);
  g.lines.push({ s: g.players[1 - i].side, c: [1, 2, 3, 4, 5] });
  Q.endGameEarly(g, i);
  assert.equal(g.status, 'finished');
  assert.equal(g.winner, g.players[1 - i].side);
});

test('normalizeGame survives the database dropping empty arrays', () => {
  const g = setup();
  const stored = JSON.parse(JSON.stringify(g));
  delete stored.lines;
  delete stored.discard;
  stored.log = { 0: stored.log[0] };
  const n = Q.normalizeGame(stored);
  assert.deepEqual(n.lines, []);
  assert.equal(n.discard, '');
  assert.equal(n.log.length, 1);
  assert.equal(n.type, 'quintet');
});
