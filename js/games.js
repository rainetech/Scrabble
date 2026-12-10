// The games this site offers. Each game type has its own rules module with the same
// lifecycle functions (createGame, normalizeGame, addPlayer, removePlayer, startGame, ...).
import * as Tessera from './rules.js';
import * as Quintet from './quintet/rules.js';

export const GAMES = {
  tessera: { name: 'Tessera', engine: Tessera },
  quintet: { name: 'Quintet', engine: Quintet },
};

/** Games saved before there was a choice have no type: they are all Tessera. */
export const kindOf = (g) => (g?.type === Quintet.TYPE ? 'quintet' : 'tessera');
export const engineOf = (g) => GAMES[kindOf(g)].engine;
export const normalizeAny = (g) => (g ? engineOf(g).normalizeGame(g) : g);
