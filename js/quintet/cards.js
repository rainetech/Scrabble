// Card artwork for Quintet, drawn on a canvas in the style of a classic pack: white card stock,
// corner indices, standard pip layouts and double-headed court figures in red, blue and gold.
// The jacks of hearts and spades are drawn in profile (one eye), the other two face front.
// Used for the 3D hand, the board spaces, the table props and the small cards on the page.
import { isRed, isWild, isRemove, rankLabel } from './rules.js';
import { SUIT_PATH } from './look.js';

export const CARD_PX = [360, 504];
const [W, H] = CARD_PX;
const RADIUS = 22;

const suitPaths = Object.fromEntries(Object.entries(SUIT_PATH).map(([k, d]) => [k, new Path2D(d)]));

const INK_RED = ['#e3343f', '#b8111f'];
const INK_BLACK = ['#33343d', '#0f1014'];
export const inkPair = (card) => (isRed(card) ? INK_RED : INK_BLACK);

// The traditional court palette, with black line work.
const C = { red: '#c8202d', blue: '#203c8e', gold: '#f0b630', ink: '#141414', skin: '#f7dbb7', white: '#fdfaf2', steel: '#dfe5ec' };
const COURT = {
  S: { robe: C.blue, trim: C.gold, lining: C.red },
  H: { robe: C.red, trim: C.gold, lining: C.blue },
  C: { robe: C.gold, trim: C.blue, lining: C.red },
  D: { robe: C.red, trim: C.blue, lining: C.gold },
};

/** Fills a suit shape centred on (cx, cy). `fill` is a colour or a [top, bottom] pair for a gradient. */
export function drawSuit(g, suit, cx, cy, size, fill, flip = false) {
  g.save();
  g.translate(cx, cy);
  if (flip) g.rotate(Math.PI);
  g.translate(-size / 2, -size / 2);
  g.scale(size / 100, size / 100);
  if (Array.isArray(fill)) {
    const gr = g.createLinearGradient(0, 0, 40, 100);
    gr.addColorStop(0, fill[0]);
    gr.addColorStop(1, fill[1]);
    g.fillStyle = gr;
  } else {
    g.fillStyle = fill;
  }
  g.fill(suitPaths[suit]);
  g.restore();
}

export function starPath(g, cx, cy, outer, inner, points = 8) {
  g.beginPath();
  for (let k = 0; k < points * 2; k++) {
    const a = (k * Math.PI) / points - Math.PI / 2;
    const r = k % 2 === 0 ? outer : inner;
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  g.closePath();
}

export function spaced(g, text, x, y, spacing) {
  if ('letterSpacing' in g) {
    g.letterSpacing = `${spacing}px`;
    g.fillText(text, x + spacing / 2, y);
    g.letterSpacing = '0px';
  } else {
    g.fillText(text, x, y);
  }
}

const goldGrad = (g, x0, y0, x1, y1) => {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  gr.addColorStop(0, '#ffe7a6');
  gr.addColorStop(0.5, '#d9a647');
  gr.addColorStop(1, '#9c6e22');
  return gr;
};

/** Fine paper grain, the same on every card so the pack looks consistent. */
function grain(g) {
  let s = 1234567;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 1400; k++) {
    g.fillStyle = rnd() > 0.5 ? 'rgba(90, 80, 60, 0.035)' : 'rgba(255, 255, 255, 0.5)';
    g.fillRect(rnd() * W, rnd() * H, 1.5, 1.5);
  }
}

/** White card stock with rounded corners. */
function stock(g, fine = true) {
  g.clearRect(0, 0, W, H);
  g.save();
  g.beginPath();
  g.roundRect(0, 0, W, H, RADIUS);
  g.clip();
  const bg = g.createLinearGradient(0, 0, W * 0.5, H);
  bg.addColorStop(0, '#fffefb');
  bg.addColorStop(1, '#f3f0e7');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  if (fine) grain(g);
  g.restore();
  g.strokeStyle = 'rgba(0, 0, 0, 0.14)';
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(1, 1, W - 2, H - 2, RADIUS);
  g.stroke();
}

/** Rank above suit in the top left corner, and the same turned round in the bottom right. */
function indices(g, card, s) {
  const label = rankLabel(card);
  const ink = inkPair(card);
  const one = () => {
    g.fillStyle = ink[1];
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const x = s > 1 ? 56 : 38;
    g.save();
    g.translate(x, 66 * s + 4);
    g.scale(label.length > 1 ? 0.66 : 0.9, 1);
    g.font = `700 ${58 * s}px Fraunces, Georgia, serif`;
    g.fillText(label, 0, 0);
    g.restore();
    drawSuit(g, card[1], x, 92 * s + 4, 34 * s, ink);
  };
  one();
  g.save();
  g.translate(W, H);
  g.rotate(Math.PI);
  one();
  g.restore();
}

// Pip positions for the number cards, in a 3 column by 7 row grid (column, row).
const PIPS = {
  2: [[1, 0], [1, 6]],
  3: [[1, 0], [1, 3], [1, 6]],
  4: [[0, 0], [2, 0], [0, 6], [2, 6]],
  5: [[0, 0], [2, 0], [1, 3], [0, 6], [2, 6]],
  6: [[0, 0], [2, 0], [0, 3], [2, 3], [0, 6], [2, 6]],
  7: [[0, 0], [2, 0], [1, 1.5], [0, 3], [2, 3], [0, 6], [2, 6]],
  8: [[0, 0], [2, 0], [1, 1.5], [0, 3], [2, 3], [1, 4.5], [0, 6], [2, 6]],
  9: [[0, 0], [2, 0], [0, 2], [2, 2], [1, 3], [0, 4], [2, 4], [0, 6], [2, 6]],
  10: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2], [0, 4], [2, 4], [1, 5], [0, 6], [2, 6]],
};

function pips(g, card, board) {
  const n = Number(rankLabel(card));
  const cx = W / 2;
  const dx = board ? 48 : 70;
  const top = board ? 134 : 108;
  const step = (H - 2 * top) / 6;
  const size = board ? (n >= 9 ? 36 : 40) : n >= 9 ? 54 : 60;
  for (const [c, r] of PIPS[n]) drawSuit(g, card[1], cx + (c - 1) * dx, top + r * step, size, inkPair(card), r > 3);
}

function ace(g, card, board) {
  const cx = W / 2;
  const cy = H / 2;
  const ink = inkPair(card);
  if (card[1] !== 'S') {
    drawSuit(g, card[1], cx, cy, board ? 118 : 112, ink);
    return;
  }
  // The ace of spades gets the big ornate spade.
  const size = board ? 136 : 196;
  g.save();
  g.shadowColor = 'rgba(0, 0, 0, 0.18)';
  g.shadowBlur = 8;
  g.shadowOffsetY = 3;
  drawSuit(g, 'S', cx, cy, size, ink);
  g.restore();
  g.save();
  g.translate(cx - size * 0.36, cy - size * 0.36);
  g.scale(size * 0.0072, size * 0.0072);
  g.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  g.lineWidth = 3;
  g.stroke(suitPaths.S);
  g.restore();
  g.strokeStyle = C.ink;
  g.lineWidth = 2;
  for (const dir of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx + dir * size * 0.18, cy + size * 0.6);
    g.bezierCurveTo(cx + dir * size * 0.5, cy + size * 0.62, cx + dir * size * 0.6, cy + size * 0.38, cx + dir * size * 0.42, cy + size * 0.32);
    g.stroke();
  }
}

/** One half of a court figure, in a 232 by 202 box whose bottom edge is the middle of the card. */
function courtHalf(g, rank, suit) {
  const p = COURT[suit];
  const profile = rank === 'J' && (suit === 'H' || suit === 'S');
  const hx = 124;
  const hy = 92;
  const line = (w = 2.2) => { g.strokeStyle = C.ink; g.lineWidth = w; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke(); };
  const fill = (c) => { g.fillStyle = c; g.fill(); };

  // What the figure holds, behind the robe.
  if (rank === 'K') {
    g.beginPath();
    g.rect(hx + 54, hy - 78, 9, 150);
    fill(C.steel);
    line(1.8);
    g.beginPath();
    g.moveTo(hx + 54, hy - 78);
    g.lineTo(hx + 58.5, hy - 92);
    g.lineTo(hx + 63, hy - 78);
    fill(C.steel);
    line(1.8);
  } else if (rank === 'J') {
    g.beginPath();
    g.rect(hx - 66, hy - 58, 7, 170);
    fill('#9a6430');
    line(1.6);
    g.beginPath();
    g.moveTo(hx - 59, hy - 52);
    g.quadraticCurveTo(hx - 28, hy - 46, hx - 36, hy - 16);
    g.quadraticCurveTo(hx - 48, hy - 30, hx - 59, hy - 26);
    g.closePath();
    fill(C.steel);
    line(1.8);
  }

  // Hair that falls behind the shoulders (the queen's).
  if (rank === 'Q') {
    g.beginPath();
    g.moveTo(hx - 30, hy - 20);
    g.bezierCurveTo(hx - 46, hy + 20, hx - 40, hy + 46, hx - 30, hy + 52);
    g.lineTo(hx + 30, hy + 52);
    g.bezierCurveTo(hx + 40, hy + 46, hx + 46, hy + 20, hx + 30, hy - 20);
    g.closePath();
    fill(C.gold);
    line();
  }

  // Robe
  const robe = new Path2D();
  robe.moveTo(hx - 28, hy + 34);
  robe.bezierCurveTo(hx - 74, hy + 42, 16, 150, 8, 204);
  robe.lineTo(224, 204);
  robe.bezierCurveTo(216, 150, hx + 74, hy + 42, hx + 28, hy + 34);
  robe.closePath();
  g.fillStyle = p.robe;
  g.fill(robe);
  g.save();
  g.clip(robe);
  // Bands of trim across the robe, dotted with the lining colour.
  for (const y of [158, 186]) {
    g.fillStyle = p.trim;
    g.fillRect(0, y, 232, 11);
    g.strokeStyle = C.ink;
    g.lineWidth = 1.5;
    g.strokeRect(-2, y, 236, 11);
    g.fillStyle = p.lining;
    for (let x = 12; x < 232; x += 20) {
      g.beginPath();
      g.arc(x, y + 5.5, 2.6, 0, Math.PI * 2);
      g.fill();
    }
  }
  // Front panel in the lining colour, with a column of diamonds.
  g.beginPath();
  g.moveTo(hx - 15, hy + 34);
  g.lineTo(hx + 15, hy + 34);
  g.lineTo(hx + 36, 204);
  g.lineTo(hx - 36, 204);
  g.closePath();
  fill(p.lining);
  line(1.8);
  for (let y = hy + 52; y < 200; y += 22) {
    g.beginPath();
    g.moveTo(hx, y - 8);
    g.lineTo(hx + 7, y);
    g.lineTo(hx, y + 8);
    g.lineTo(hx - 7, y);
    g.closePath();
    fill(p.trim);
    line(1.2);
  }
  if (rank === 'K') {
    // Ermine bands either side of the front panel.
    for (const dir of [-1, 1]) {
      g.beginPath();
      g.moveTo(hx + dir * 15, hy + 34);
      g.lineTo(hx + dir * 36, 204);
      g.lineTo(hx + dir * 50, 204);
      g.lineTo(hx + dir * 26, hy + 34);
      g.closePath();
      fill(C.white);
      line(1.4);
      g.fillStyle = C.ink;
      for (let y = hy + 50; y < 200; y += 18) {
        const x = hx + dir * (22 + (y - hy - 34) * 0.15);
        g.beginPath();
        g.moveTo(x, y - 3);
        g.lineTo(x + 2.4, y + 3);
        g.lineTo(x - 2.4, y + 3);
        g.closePath();
        g.fill();
      }
    }
  }
  g.restore();
  g.strokeStyle = C.ink;
  g.lineWidth = 2.4;
  g.stroke(robe);

  // Neck and collar
  g.beginPath();
  g.rect(hx - 9, hy + 18, 18, 18);
  fill(C.skin);
  line(1.6);
  g.beginPath();
  g.ellipse(hx, hy + 37, 40, 11, 0, 0, Math.PI * 2);
  fill(C.white);
  line(1.8);
  for (let k = -3; k <= 3; k++) {
    g.beginPath();
    g.arc(hx + k * 11, hy + 44, 5.5, 0, Math.PI);
    line(1.3);
  }

  // Hair behind the face
  if (rank === 'K' || rank === 'J') {
    g.beginPath();
    g.ellipse(hx + (profile ? 6 : 0), hy - 2, 30, 32, 0, 0, Math.PI * 2);
    fill(rank === 'K' ? '#efe3c4' : C.gold);
    line();
  }

  // Face
  g.beginPath();
  g.ellipse(hx, hy, 24, 29, 0, 0, Math.PI * 2);
  fill(C.skin);
  line();
  g.fillStyle = 'rgba(230, 110, 100, 0.28)';
  if (profile) {
    // Turned to the left: one eye, the nose and mouth on the near side, hair over the far side.
    g.beginPath();
    g.moveTo(hx - 17, hy - 6);
    g.lineTo(hx - 31, hy + 9);
    g.lineTo(hx - 18, hy + 11);
    g.closePath();
    fill(C.skin);
    line(1.8);
    g.beginPath();
    g.ellipse(hx - 9, hy - 4, 5, 3.4, 0, 0, Math.PI * 2);
    fill('#fff');
    line(1.4);
    g.beginPath();
    g.arc(hx - 10.5, hy - 4, 2, 0, Math.PI * 2);
    fill(C.ink);
    g.beginPath();
    g.moveTo(hx - 16, hy - 12);
    g.quadraticCurveTo(hx - 9, hy - 16, hx - 2, hy - 12);
    line(1.6);
    g.beginPath();
    g.moveTo(hx - 19, hy + 18);
    g.lineTo(hx - 9, hy + 17);
    g.strokeStyle = '#b4262e';
    g.lineWidth = 2.4;
    g.stroke();
    g.beginPath();
    g.moveTo(hx + 1, hy - 30);
    g.bezierCurveTo(hx + 30, hy - 30, hx + 30, hy + 10, hx + 18, hy + 26);
    g.bezierCurveTo(hx + 10, hy + 12, hx + 8, hy - 8, hx + 1, hy - 30);
    fill(C.gold);
    line(1.8);
  } else {
    for (const dir of [-1, 1]) {
      g.beginPath();
      g.ellipse(hx + dir * 9, hy - 4, 5, 3.4, 0, 0, Math.PI * 2);
      fill('#fff');
      line(1.4);
      g.beginPath();
      g.arc(hx + dir * 9, hy - 4, 2, 0, Math.PI * 2);
      fill(C.ink);
      g.beginPath();
      g.moveTo(hx + dir * 3, hy - 12);
      g.quadraticCurveTo(hx + dir * 9, hy - 16, hx + dir * 15, hy - 11);
      line(1.6);
      g.beginPath();
      g.arc(hx + dir * 13, hy + 8, 4.5, 0, Math.PI * 2);
      g.fillStyle = 'rgba(230, 110, 100, 0.3)';
      g.fill();
    }
    g.beginPath();
    g.moveTo(hx, hy - 2);
    g.lineTo(hx - 3, hy + 9);
    g.lineTo(hx + 2, hy + 10);
    line(1.5);
    g.beginPath();
    g.moveTo(hx - 6, hy + 17);
    g.quadraticCurveTo(hx, hy + 21, hx + 6, hy + 17);
    g.strokeStyle = '#b4262e';
    g.lineWidth = 2.6;
    g.stroke();
  }

  // Beard for the king
  if (rank === 'K') {
    g.beginPath();
    g.moveTo(hx - 23, hy + 6);
    g.quadraticCurveTo(hx - 22, hy + 34, hx - 8, hy + 44);
    g.lineTo(hx, hy + 52);
    g.lineTo(hx + 8, hy + 44);
    g.quadraticCurveTo(hx + 22, hy + 34, hx + 23, hy + 6);
    g.quadraticCurveTo(hx + 12, hy + 26, hx, hy + 24);
    g.quadraticCurveTo(hx - 12, hy + 26, hx - 23, hy + 6);
    fill('#efe3c4');
    line(1.8);
    g.beginPath();
    g.moveTo(hx - 13, hy + 15);
    g.quadraticCurveTo(hx - 4, hy + 10, hx, hy + 14);
    g.quadraticCurveTo(hx + 4, hy + 10, hx + 13, hy + 15);
    line(2);
  }

  // Headwear
  if (rank === 'K') {
    g.beginPath();
    g.ellipse(hx, hy - 40, 26, 16, 0, Math.PI, 0);
    fill(p.lining);
    line(1.6);
    g.beginPath();
    g.moveTo(hx - 28, hy - 30);
    g.lineTo(hx - 31, hy - 66);
    g.lineTo(hx - 15, hy - 48);
    g.lineTo(hx, hy - 72);
    g.lineTo(hx + 15, hy - 48);
    g.lineTo(hx + 31, hy - 66);
    g.lineTo(hx + 28, hy - 30);
    g.closePath();
    fill(C.gold);
    line();
    for (const [x, y] of [[-31, -66], [0, -72], [31, -66]]) {
      g.beginPath();
      g.arc(hx + x, hy + y, 4.5, 0, Math.PI * 2);
      fill(C.gold);
      line(1.4);
    }
    g.beginPath();
    g.rect(hx - 29, hy - 38, 58, 10);
    fill(C.gold);
    line(1.6);
    for (const [x, c] of [[-16, C.red], [0, C.blue], [16, C.red]]) {
      g.beginPath();
      g.arc(hx + x, hy - 33, 3.2, 0, Math.PI * 2);
      fill(c);
    }
  } else if (rank === 'Q') {
    g.beginPath();
    g.rect(hx - 24, hy - 36, 48, 9);
    fill(C.gold);
    line(1.6);
    for (const [x, y] of [[-17, -44], [0, -50], [17, -44]]) {
      g.beginPath();
      g.moveTo(hx + x, hy - 36);
      g.lineTo(hx + x, hy + y + 4);
      line(1.6);
      for (const [ox, oy] of [[-4.5, 2], [4.5, 2], [0, -3]]) {
        g.beginPath();
        g.arc(hx + x + ox, hy + y + oy, 3.6, 0, Math.PI * 2);
        fill(C.gold);
        line(1.2);
      }
    }
    g.beginPath();
    g.arc(hx, hy - 31.5, 3, 0, Math.PI * 2);
    fill(C.red);
  } else {
    g.beginPath();
    g.ellipse(hx + (profile ? 6 : 0), hy - 30, 32, 10, profile ? 0.12 : -0.06, 0, Math.PI * 2);
    fill(p.robe);
    line(1.8);
    g.beginPath();
    g.ellipse(hx + (profile ? 6 : 0), hy - 38, 22, 12, 0, Math.PI, 0);
    fill(p.robe);
    line(1.8);
    g.beginPath();
    g.rect(hx - 22 + (profile ? 6 : 0), hy - 34, 44, 5);
    fill(p.trim);
    line(1.2);
    // A feather
    g.beginPath();
    g.moveTo(hx + 18, hy - 42);
    g.bezierCurveTo(hx + 30, hy - 72, hx + 54, hy - 84, hx + 62, hy - 86);
    g.bezierCurveTo(hx + 52, hy - 70, hx + 40, hy - 50, hx + 22, hy - 38);
    g.closePath();
    fill(p.trim === C.gold ? C.gold : C.red);
    line(1.6);
    g.beginPath();
    g.moveTo(hx + 20, hy - 40);
    g.quadraticCurveTo(hx + 40, hy - 64, hx + 60, hy - 84);
    line(1);
  }

  // Hands, and the queen's flower, in front of the robe.
  const hand = (x, y) => {
    g.beginPath();
    g.ellipse(x, y, 8, 7, 0, 0, Math.PI * 2);
    fill(C.skin);
    line(1.6);
  };
  if (rank === 'K') {
    g.beginPath();
    g.rect(hx + 42, hy + 66, 33, 7);
    fill(C.gold);
    line(1.6);
    hand(hx + 58, hy + 82);
  } else if (rank === 'Q') {
    g.beginPath();
    g.moveTo(hx - 46, hy + 92);
    g.quadraticCurveTo(hx - 62, hy + 50, hx - 56, hy + 8);
    g.strokeStyle = '#2d7a3a';
    g.lineWidth = 3;
    g.stroke();
    g.beginPath();
    g.moveTo(hx - 58, hy + 46);
    g.quadraticCurveTo(hx - 74, hy + 40, hx - 72, hy + 30);
    g.quadraticCurveTo(hx - 62, hy + 34, hx - 58, hy + 46);
    fill('#3f9a4c');
    line(1.2);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      g.beginPath();
      g.arc(hx - 56 + Math.cos(a) * 7, hy + 2 + Math.sin(a) * 7, 5.5, 0, Math.PI * 2);
      fill(p.lining === C.gold ? C.red : p.lining);
      line(1.2);
    }
    g.beginPath();
    g.arc(hx - 56, hy + 2, 4.5, 0, Math.PI * 2);
    fill(C.gold);
    line(1.2);
    hand(hx - 48, hy + 88);
  } else {
    hand(hx - 62, hy + 78);
  }

  drawSuit(g, suit, 26, 28, 30, suit === 'H' || suit === 'D' ? INK_RED : INK_BLACK);
}

function court(g, card, board) {
  const fw = board ? 178 : 232;
  const k = fw / 232;
  const hh = 202 * k;
  const x0 = (W - fw) / 2;
  const y0 = H / 2 - hh;
  g.save();
  g.beginPath();
  g.rect(x0, y0, fw, hh * 2);
  g.fillStyle = C.white;
  g.fill();
  g.clip();
  for (const turned of [false, true]) {
    g.save();
    if (turned) {
      g.translate(W, H);
      g.rotate(Math.PI);
    }
    g.translate(x0, y0);
    g.scale(k, k);
    courtHalf(g, card[0], card[1]);
    g.restore();
  }
  g.restore();
  g.strokeStyle = C.ink;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x0, H / 2);
  g.lineTo(x0 + fw, H / 2);
  g.stroke();
  g.lineWidth = 2.5;
  g.strokeRect(x0, y0, fw, hh * 2);
  g.strokeStyle = isRed(card) ? 'rgba(200, 32, 45, 0.6)' : 'rgba(32, 60, 142, 0.6)';
  g.lineWidth = 1.2;
  g.strokeRect(x0 - 5, y0 - 5, fw + 10, hh * 2 + 10);

  // The two kinds of jack carry a small ribbon saying what they do.
  if (isWild(card) || isRemove(card)) {
    const wild = isWild(card);
    const rw = fw + 18;
    const rx = (W - rw) / 2;
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.25)';
    g.shadowBlur = 6;
    g.shadowOffsetY = 2;
    g.beginPath();
    g.moveTo(rx - 10, H / 2 - 16);
    g.lineTo(rx + rw + 10, H / 2 - 16);
    g.lineTo(rx + rw, H / 2);
    g.lineTo(rx + rw + 10, H / 2 + 16);
    g.lineTo(rx - 10, H / 2 + 16);
    g.lineTo(rx, H / 2);
    g.closePath();
    g.fillStyle = wild ? goldGrad(g, 0, H / 2 - 16, 0, H / 2 + 16) : '#d4513a';
    g.fill();
    g.restore();
    g.fillStyle = wild ? '#2a1d08' : '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 19px "DM Sans", system-ui, sans-serif';
    spaced(g, wild ? 'WILD' : 'REMOVE', W / 2, H / 2 + 1, 5);
  }
}

function deadOverlay(g) {
  g.save();
  g.beginPath();
  g.roundRect(0, 0, W, H, RADIUS);
  g.clip();
  g.fillStyle = 'rgba(14, 20, 40, 0.58)';
  g.fillRect(0, 0, W, H);
  g.translate(W / 2, H / 2);
  g.rotate(-0.42);
  g.fillStyle = '#d4513a';
  g.fillRect(-W, -34, W * 2, 68);
  g.fillStyle = goldGrad(g, 0, -34, 0, 34);
  g.fillRect(-W, -38, W * 2, 4);
  g.fillRect(-W, 34, W * 2, 4);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 30px "DM Sans", system-ui, sans-serif';
  spaced(g, 'DEAD CARD', 0, 2, 6);
  g.restore();
}

/**
 * Draws a whole card face onto a 2D context sized CARD_PX. `board` gives the version printed
 * on the board: larger corner indices so a space reads at a glance, and a smaller picture.
 */
export function drawCard(g, card, { dead = false, board = false } = {}) {
  stock(g, !board);
  indices(g, card, board ? 1.7 : 1);
  const rank = card[0];
  if (rank === 'K' || rank === 'Q' || rank === 'J') court(g, card, board);
  else if (rank === 'A') ace(g, card, board);
  else pips(g, card, board);
  if (dead) deadOverlay(g);
}

/** The back of a card: navy with a gold lattice and a star medallion. `free` makes a free space. */
export function drawCardBack(g, { free = false } = {}) {
  g.clearRect(0, 0, W, H);
  g.save();
  g.beginPath();
  g.roundRect(0, 0, W, H, RADIUS);
  g.clip();
  g.fillStyle = '#f8f5ec';
  g.fillRect(0, 0, W, H);
  const m = 18;
  g.beginPath();
  g.roundRect(m, m, W - 2 * m, H - 2 * m, 12);
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#22346e');
  bg.addColorStop(1, '#0e1636');
  g.fillStyle = bg;
  g.fill();
  g.clip();
  g.strokeStyle = 'rgba(230, 184, 92, 0.32)';
  g.lineWidth = 1.6;
  for (let d = -H; d < W + H; d += 26) {
    g.beginPath();
    g.moveTo(d, 0);
    g.lineTo(d + H, H);
    g.stroke();
    g.beginPath();
    g.moveTo(d, H);
    g.lineTo(d + H, 0);
    g.stroke();
  }
  g.fillStyle = 'rgba(230, 184, 92, 0.45)';
  for (let y = 0; y < H + 26; y += 26) {
    for (let x = (y / 26) % 2 ? 13 : 0; x < W + 26; x += 26) {
      g.beginPath();
      g.arc(x + 4, y + 9, 1.8, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();
  g.strokeStyle = goldGrad(g, 0, 0, 0, H);
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(m + 9, m + 9, W - 2 * m - 18, H - 2 * m - 18, 8);
  g.stroke();

  const cx = W / 2;
  const cy = free ? H * 0.43 : H / 2;
  const r = free ? 104 : 74;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = '#121b40';
  g.fill();
  g.strokeStyle = goldGrad(g, cx, cy - r, cx, cy + r);
  g.lineWidth = 4;
  g.stroke();
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(cx, cy, r - 9, 0, Math.PI * 2);
  g.stroke();
  g.save();
  g.shadowColor = 'rgba(255, 210, 120, 0.7)';
  g.shadowBlur = 18;
  starPath(g, cx, cy, r * 0.72, r * 0.27, 8);
  g.fillStyle = goldGrad(g, cx, cy - r, cx, cy + r);
  g.fill();
  g.restore();
  starPath(g, cx, cy, r * 0.26, r * 0.1, 4);
  g.fillStyle = '#fff6dc';
  g.fill();
  if (free) {
    g.fillStyle = '#121b40';
    g.beginPath();
    g.roundRect(cx - 104, H * 0.76, 208, 64, 12);
    g.fill();
    g.strokeStyle = goldGrad(g, 0, H * 0.76, 0, H * 0.76 + 64);
    g.lineWidth = 2.5;
    g.stroke();
    g.fillStyle = goldGrad(g, 0, H * 0.78, 0, H * 0.86);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 46px "DM Sans", system-ui, sans-serif';
    spaced(g, 'FREE', cx, H * 0.76 + 34, 12);
  }
}

/** A data URL of a card, for showing it on the page. Cached. */
const urlCache = new Map();
export function cardDataUrl(card, scale = 0.5) {
  const key = `${card}:${scale}`;
  if (urlCache.has(key)) return urlCache.get(key);
  const c = document.createElement('canvas');
  c.width = Math.round(W * scale);
  c.height = Math.round(H * scale);
  const g = c.getContext('2d');
  g.scale(scale, scale);
  drawCard(g, card);
  const url = c.toDataURL('image/png');
  urlCache.set(key, url);
  return url;
}
