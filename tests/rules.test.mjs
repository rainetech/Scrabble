// Run with: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../js/rules.js';

const place = (word, r, c, dir = 'h') =>
  word.split('').map((ch, k) => ({ i: R.idx(dir === 'h' ? r : r + k, dir === 'h' ? c + k : c), ch }));

test('layout is symmetric with the expected premium counts', () => {
  const count = (k) => R.PREMIUM.filter((p) => p === k).length;
  assert.equal(count('TW'), 8);
  assert.equal(count('DW'), 16);
  assert.equal(count('TL'), 12);
  assert.equal(count('DL'), 20);
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      const p = R.PREMIUM[R.idx(r, c)];
      assert.equal(p, R.PREMIUM[R.idx(c, r)]);
      assert.equal(p, R.PREMIUM[R.idx(14 - r, c)]);
      assert.equal(p, R.PREMIUM[R.idx(r, 14 - c)]);
    }
  }
  assert.equal(R.PREMIUM[R.CENTER], '');
});

test('bag has 100 tiles', () => {
  assert.equal(R.newBag(R.makeRng(1)).length, 100);
});

test('first move must cover centre and be 2+ letters', () => {
  assert.equal(R.evaluateMove(R.EMPTY_BOARD, place('CAT', 0, 0)).ok, false);
  assert.equal(R.evaluateMove(R.EMPTY_BOARD, [{ i: R.CENTER, ch: 'A' }]).ok, false);
  const m = R.evaluateMove(R.EMPTY_BOARD, place('CAT', 7, 6));
  assert.equal(m.ok, true);
  assert.deepEqual(m.words.map((w) => w.word), ['CAT']);
  // C3 A1 T1, centre square has no bonus
  assert.equal(m.score, 5);
});

test('premium squares apply only to new tiles', () => {
  // (7,3) is DW. Play QUEST from (7,3) to (7,7): Q10 U2 E1 S1 T1 = 15, x2 = 30
  const m = R.evaluateMove(R.EMPTY_BOARD, place('QUEST', 7, 3));
  assert.equal(m.ok, true);
  assert.equal(m.score, 30);
  const board = R.applyPlacements(R.EMPTY_BOARD, place('QUEST', 7, 3));
  // Extend to QUESTS by adding S at (7,8): no premium on new tile, old DW does not count
  const m2 = R.evaluateMove(board, [{ i: R.idx(7, 8), ch: 'S' }]);
  assert.equal(m2.ok, true);
  assert.equal(m2.words[0].word, 'QUESTS');
  assert.equal(m2.score, 16);
});

test('blank tiles score zero', () => {
  const m = R.evaluateMove(R.EMPTY_BOARD, [{ i: R.idx(7, 6), ch: 'z' }, { i: R.idx(7, 7), ch: 'A' }]);
  assert.equal(m.ok, true);
  assert.equal(m.words[0].word, 'ZA');
  assert.equal(m.score, 1);
});

test('gaps, lines and connection rules', () => {
  const board = R.applyPlacements(R.EMPTY_BOARD, place('CAT', 7, 6));
  // gap filled by existing tile is fine: S above A and S below A forms SAS vertically
  const ok = R.evaluateMove(board, [{ i: R.idx(6, 7), ch: 'S' }, { i: R.idx(8, 7), ch: 'S' }]);
  assert.equal(ok.ok, true);
  assert.equal(ok.words[0].word, 'SAS');
  // real gap
  assert.equal(R.evaluateMove(board, [{ i: R.idx(5, 7), ch: 'S' }, { i: R.idx(8, 7), ch: 'S' }]).ok, false);
  // diagonal
  assert.equal(R.evaluateMove(board, [{ i: R.idx(6, 6), ch: 'A' }, { i: R.idx(5, 5), ch: 'A' }]).ok, false);
  // not connected
  assert.equal(R.evaluateMove(board, place('DOG', 0, 0)).ok, false);
  // occupied square
  assert.equal(R.evaluateMove(board, [{ i: R.idx(7, 7), ch: 'S' }]).ok, false);
});

test('cross words are scored', () => {
  // CAT across, then AT placed below C,A forming "CA"? Build a parallel play.
  let board = R.applyPlacements(R.EMPTY_BOARD, place('CAT', 7, 6));
  // Place "ON" at (8,6)-(8,7): forms ON across, CO and AN down
  const m = R.evaluateMove(board, place('ON', 8, 6));
  assert.equal(m.ok, true);
  const words = m.words.map((w) => w.word).sort();
  assert.deepEqual(words, ['AN', 'CO', 'ON']);
  // ON = 1+1 = 2; CO = 3+1 = 4; AN = 1+1 = 2 (no premiums at (8,6),(8,7))
  assert.equal(m.score, 8);
});

test('single tile can form words in both directions', () => {
  let board = R.applyPlacements(R.EMPTY_BOARD, place('CAT', 7, 6));
  board = R.applyPlacements(board, [{ i: R.idx(8, 6), ch: 'O' }]);
  // O at (8,8) is below T and next to nothing horizontally except (8,7) empty
  const m = R.evaluateMove(board, [{ i: R.idx(8, 7), ch: 'X' }]);
  assert.equal(m.ok, true);
  assert.deepEqual(m.words.map((w) => w.word).sort(), ['AX', 'OX']);
});

test('using all seven tiles earns the bonus', () => {
  const m = R.evaluateMove(R.EMPTY_BOARD, place('RETAINS', 7, 4));
  assert.equal(m.ok, true);
  assert.equal(m.bonus, R.FULL_RACK_BONUS);
  // R E T A I N S at cols 4..10, (7,4)..(7,10): no premiums on row 7 except DL at (7,0),(7,14) and DW at (7,3),(7,11)
  assert.equal(m.score, 7 + R.FULL_RACK_BONUS);
});

test('full game flow: start, play, swap, pass, finish', () => {
  const rng = R.makeRng(42);
  const g = R.createGame({ id: 'g1', host: { id: 'a', name: 'Ann' }, rng });
  R.addPlayer(g, { id: 'b', name: 'Ben' });
  assert.throws(() => R.startGame({ ...g, players: [g.players[0]] }));
  R.startGame(g, rng);
  assert.equal(g.status, 'playing');
  assert.equal(g.bag.length, 100 - 14);
  g.players.forEach((p) => assert.equal(p.rack.length, 7));

  // Force a known rack for the current player
  const cur = g.turn;
  g.players[cur].rack = 'CATSXYZ';
  R.applyPlay(g, cur, place('CAT', 7, 6));
  assert.equal(g.players[cur].score, 5);
  assert.equal(g.players[cur].rack.length, 7);
  assert.equal(g.turn, (cur + 1) % 2);
  assert.throws(() => R.applyPass(g, cur));

  const other = g.turn;
  const before = g.bag.length;
  R.applySwap(g, other, g.players[other].rack.slice(0, 3), rng);
  assert.equal(g.bag.length, before);
  assert.equal(g.players[other].rack.length, 7);

  // Three more scoreless turns end the game (2 players x 2)
  R.applyPass(g, g.turn);
  R.applyPass(g, g.turn);
  assert.equal(g.status, 'playing');
  R.applyPass(g, g.turn);
  assert.equal(g.status, 'finished');
  assert.ok(g.winners.length >= 1);
});

test('going out collects the other racks', () => {
  const g = R.createGame({ id: 'g2', host: { id: 'a', name: 'Ann' }, rng: R.makeRng(3) });
  R.addPlayer(g, { id: 'b', name: 'Ben' });
  R.startGame(g, R.makeRng(3));
  g.bag = '';
  const cur = g.turn;
  const other = 1 - cur;
  g.players[cur].rack = 'CAT';
  g.players[other].rack = 'QZ';
  R.applyPlay(g, cur, place('CAT', 7, 6));
  assert.equal(g.status, 'finished');
  assert.equal(g.players[cur].score, 5 + 20);
  assert.equal(g.players[other].score, -20);
  assert.deepEqual(g.winners, [cur]);
});

test('normalizeGame repairs storage quirks', () => {
  const g = R.normalizeGame({ id: 'x', players: { 0: { id: 'a', name: 'A' } }, log: null });
  assert.equal(g.players[0].rack, '');
  assert.deepEqual(g.log, []);
  assert.equal(g.board.length, 225);
});
