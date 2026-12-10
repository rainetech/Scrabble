// Shared look for Quintet: side colours and suit shapes, used by the 3D scene and the page.
import { isRed, rankLabel } from './rules.js';

export const SIDE_COLORS = ['#ee6a52', '#2fb5a4', '#8f76f2'];
export const SIDE_NAMES = ['Coral', 'Teal', 'Violet'];
export const INK = { red: '#c63d2c', black: '#1a2340' };

// Suit outlines in a 100 by 100 box, drawn so every part winds the same way (so they fill solid).
export const SUIT_PATH = {
  H: 'M50 92 C34 78 4 60 4 34 A24 24 0 0 1 50 22 A24 24 0 0 1 96 34 C96 60 66 78 50 92 Z',
  D: 'M50 4 Q66 30 86 50 Q66 70 50 96 Q34 70 14 50 Q34 30 50 4 Z',
  S: 'M50 4 C66 24 96 40 96 62 A22 22 0 0 1 56 74 Q58 86 70 96 L30 96 Q42 86 44 74 A22 22 0 0 1 4 62 C4 40 34 24 50 4 Z',
  C: 'M30 30 a20 20 0 1 0 40 0 a20 20 0 1 0 -40 0 Z M8 58 a20 20 0 1 0 40 0 a20 20 0 1 0 -40 0 Z M52 58 a20 20 0 1 0 40 0 a20 20 0 1 0 -40 0 Z M38 50 L42 66 L58 66 L62 50 Z M46 60 Q46 84 32 96 L68 96 Q54 84 54 60 Z',
};

export const SUIT_NAMES = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };
export const inkOf = (card) => (isRed(card) ? INK.red : INK.black);

export function suitSvg(suit, size = 14, color = 'currentColor') {
  return `<svg class="suit" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true"><path d="${SUIT_PATH[suit]}" fill="${color}"/></svg>`;
}

/** Plain text name of a card, such as "10 of hearts". */
export function cardName(card) {
  const r = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' }[card[0]] || rankLabel(card);
  return `${r} of ${SUIT_NAMES[card[1]]}`;
}

/** Short label for text, such as "10♥" (with the text-style selector so it never turns into an emoji). */
export function cardShort(card) {
  const sym = { S: '♠', H: '♥', C: '♣', D: '♦' }[card[1]];
  return `${rankLabel(card)}${sym}︎`;
}
