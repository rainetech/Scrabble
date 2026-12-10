// Card artwork for Quintet, drawn on a canvas: an Art Deco pack in ivory, navy, deep red and gold.
// Used for the 3D hand, the board spaces and the small cards shown on the page.
import { isRed, isWild, isRemove, rankLabel } from './rules.js';
import { SUIT_PATH } from './look.js';

export const CARD_PX = [360, 504];

const suitPaths = Object.fromEntries(Object.entries(SUIT_PATH).map(([k, d]) => [k, new Path2D(d)]));

const PALETTE = {
  red: ['#e2543f', '#a5281a'],
  black: ['#33416c', '#111830'],
  gold: ['#ffe3a0', '#d6a347', '#9c6e22'],
  panelRed: ['#9a2c22', '#561410'],
  panelBlack: ['#223060', '#0d1328'],
  ivory: ['#fffbf3', '#efe4cc'],
};

export const inkPair = (card) => (isRed(card) ? PALETTE.red : PALETTE.black);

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
  gr.addColorStop(0, PALETTE.gold[0]);
  gr.addColorStop(0.5, PALETTE.gold[1]);
  gr.addColorStop(1, PALETTE.gold[2]);
  return gr;
};

/** Fine paper grain, the same on every card so the pack looks consistent. */
function grain(g, w, h) {
  let s = 1234567;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 1600; k++) {
    g.fillStyle = rnd() > 0.5 ? 'rgba(120, 90, 40, 0.05)' : 'rgba(255, 255, 255, 0.35)';
    g.fillRect(rnd() * w, rnd() * h, 1.6, 1.6);
  }
}

/** A quarter fan of gold rays tucked into a corner, pointing inward. */
function cornerFan(g, x, y, dirX, dirY, r) {
  g.save();
  g.translate(x, y);
  g.scale(dirX, dirY);
  g.strokeStyle = 'rgba(184, 140, 62, 0.55)';
  g.lineWidth = 1.6;
  for (let k = 0; k <= 6; k++) {
    const a = (k / 6) * (Math.PI / 2);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    g.stroke();
  }
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI / 2);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, r * 0.55, 0, Math.PI / 2);
  g.stroke();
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

function crown(g, cx, cy, size, queen) {
  g.save();
  g.translate(cx, cy);
  g.scale(size / 100, size / 100);
  g.beginPath();
  if (queen) {
    // A tiara: a low sweep with three peaks.
    g.moveTo(-46, 30);
    g.lineTo(-40, -6);
    g.lineTo(-20, 10);
    g.lineTo(0, -30);
    g.lineTo(20, 10);
    g.lineTo(40, -6);
    g.lineTo(46, 30);
  } else {
    g.moveTo(-48, 32);
    g.lineTo(-50, -18);
    g.lineTo(-24, 6);
    g.lineTo(0, -34);
    g.lineTo(24, 6);
    g.lineTo(50, -18);
    g.lineTo(48, 32);
  }
  g.closePath();
  g.fillStyle = goldGrad(g, 0, -34, 0, 34);
  g.fill();
  g.fillStyle = goldGrad(g, 0, 26, 0, 42);
  g.fillRect(-50, 28, 100, 12);
  const balls = queen ? [[-40, -6], [0, -30], [40, -6]] : [[-50, -18], [0, -34], [50, -18]];
  for (const [x, y] of balls) {
    g.beginPath();
    g.arc(x, y, 7, 0, Math.PI * 2);
    g.fillStyle = PALETTE.gold[0];
    g.fill();
  }
  g.restore();
}

function panel(g, x, y, w, h, colors) {
  const gr = g.createLinearGradient(x, y, x + w * 0.3, y + h);
  gr.addColorStop(0, colors[0]);
  gr.addColorStop(1, colors[1]);
  g.fillStyle = gr;
  g.beginPath();
  g.roundRect(x, y, w, h, 18);
  g.fill();
  g.strokeStyle = goldGrad(g, x, y, x, y + h);
  g.lineWidth = 4;
  g.stroke();
  g.lineWidth = 1.4;
  g.beginPath();
  g.roundRect(x + 8, y + 8, w - 16, h - 16, 12);
  g.stroke();
}

/** Concentric gold arcs rising from the bottom of a panel: an Art Deco sunrise. */
function sunrise(g, cx, by, rMax, alpha) {
  g.save();
  g.strokeStyle = `rgba(230, 184, 92, ${alpha})`;
  g.lineWidth = 2;
  for (let r = 24; r < rMax; r += 18) {
    g.beginPath();
    g.arc(cx, by, r, Math.PI, 0);
    g.stroke();
  }
  g.restore();
}

function rays(g, cx, cy, r0, r1, count, alpha, width = 2) {
  g.save();
  g.strokeStyle = `rgba(214, 163, 71, ${alpha})`;
  g.lineWidth = width;
  g.lineCap = 'round';
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    g.stroke();
  }
  g.restore();
}

/** Draws a whole card face onto a 2D context sized CARD_PX. */
export function drawCard(g, card, { dead = false } = {}) {
  const [W, H] = CARD_PX;
  const cx = W / 2;
  const suit = card[1];
  const label = rankLabel(card);
  const ink = inkPair(card);
  const flat = ink[1];

  g.clearRect(0, 0, W, H);
  g.save();
  g.beginPath();
  g.roundRect(0, 0, W, H, 30);
  g.clip();
  const bg = g.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, PALETTE.ivory[0]);
  bg.addColorStop(1, PALETTE.ivory[1]);
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  grain(g, W, H);
  g.restore();

  // Gold frame with fans in the two corners that carry no index.
  g.strokeStyle = goldGrad(g, 0, 0, 0, H);
  g.lineWidth = 4;
  g.beginPath();
  g.roundRect(14, 14, W - 28, H - 28, 18);
  g.stroke();
  g.lineWidth = 1.4;
  g.strokeStyle = 'rgba(184, 140, 62, 0.6)';
  g.beginPath();
  g.roundRect(22, 22, W - 44, H - 44, 13);
  g.stroke();
  cornerFan(g, W - 22, 22, -1, 1, 34);
  cornerFan(g, 22, H - 22, 1, -1, 34);

  // Indices
  const index = () => {
    g.fillStyle = flat;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${label.length > 1 ? 46 : 56}px Fraunces, Georgia, serif`;
    g.fillText(label, 50, 62);
    drawSuit(g, suit, 50, 108, 36, ink);
  };
  index();
  g.save();
  g.translate(W, H);
  g.rotate(Math.PI);
  index();
  g.restore();

  const rank = card[0];
  if (isWild(card)) {
    panel(g, 84, 74, W - 168, H - 148, PALETTE.panelBlack);
    rays(g, cx, 222, 30, 118, 36, 0.45, 2);
    g.save();
    g.shadowColor = 'rgba(255, 210, 120, 0.8)';
    g.shadowBlur = 24;
    starPath(g, cx, 222, 76, 26, 8);
    g.fillStyle = goldGrad(g, cx, 146, cx, 298);
    g.fill();
    g.restore();
    starPath(g, cx, 222, 30, 12, 4);
    g.fillStyle = '#fff6dc';
    g.fill();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = goldGrad(g, cx, 340, cx, 370);
    g.font = '700 34px "DM Sans", system-ui, sans-serif';
    spaced(g, 'WILD', cx, 352, 9);
    g.fillStyle = 'rgba(255, 246, 225, 0.72)';
    g.font = '700 14px "DM Sans", system-ui, sans-serif';
    spaced(g, 'ANY OPEN SPACE', cx, 388, 3);
  } else if (isRemove(card)) {
    panel(g, 84, 74, W - 168, H - 148, ['#b8452e', '#5e1810']);
    sunrise(g, cx, 430, 200, 0.22);
    g.save();
    g.translate(cx, 222);
    g.shadowColor = 'rgba(0, 0, 0, 0.35)';
    g.shadowBlur = 12;
    g.fillStyle = goldGrad(g, 0, -36, 0, 36);
    g.beginPath();
    g.arc(0, 0, 38, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(120, 70, 20, 0.6)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, 0, 26, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = '#fff3e4';
    g.lineWidth = 12;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(0, 0, 66, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(-47, 47);
    g.lineTo(47, -47);
    g.stroke();
    g.restore();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff3e4';
    g.font = '700 30px "DM Sans", system-ui, sans-serif';
    spaced(g, 'REMOVE', cx, 352, 7);
    g.fillStyle = 'rgba(255, 236, 220, 0.75)';
    g.font = '700 14px "DM Sans", system-ui, sans-serif';
    spaced(g, 'TAKE AWAY A CHIP', cx, 388, 3);
  } else if (rank === 'K' || rank === 'Q') {
    panel(g, 84, 74, W - 168, H - 148, isRed(card) ? PALETTE.panelRed : PALETTE.panelBlack);
    sunrise(g, cx, 430, 190, 0.2);
    crown(g, cx, 156, 92, rank === 'Q');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.45)';
    g.shadowBlur = 10;
    g.fillStyle = '#fff6e6';
    g.font = '800 132px Fraunces, Georgia, serif';
    g.fillText(rank, cx, 272);
    g.restore();
    drawSuit(g, suit, cx, 370, 48, [PALETTE.gold[0], PALETTE.gold[2]]);
  } else if (rank === 'A') {
    const cy = H / 2;
    rays(g, cx, cy, 70, 132, 48, 0.5, 2);
    g.strokeStyle = goldGrad(g, cx, cy - 96, cx, cy + 96);
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, 96, 0, Math.PI * 2);
    g.stroke();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      g.save();
      g.translate(cx + Math.cos(a) * 96, cy + Math.sin(a) * 96);
      g.rotate(Math.PI / 4);
      g.fillStyle = goldGrad(g, -6, -6, 6, 6);
      g.fillRect(-7, -7, 14, 14);
      g.restore();
    }
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.18)';
    g.shadowBlur = 10;
    g.shadowOffsetY = 4;
    drawSuit(g, suit, cx, cy, 120, ink);
    g.restore();
  } else {
    const n = Number(label);
    const cols = [cx - 64, cx, cx + 64];
    const top = 112;
    const step = (H - 2 * top) / 6;
    const size = n >= 9 ? 56 : 62;
    for (const [c, r] of PIPS[n]) drawSuit(g, suit, cols[c], top + r * step, size, ink, r > 3);
  }

  if (dead) {
    g.save();
    g.beginPath();
    g.roundRect(0, 0, W, H, 30);
    g.clip();
    g.fillStyle = 'rgba(14, 20, 40, 0.58)';
    g.fillRect(0, 0, W, H);
    g.translate(cx, H / 2);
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
}

/** A data URL of a card, for showing it on the page. Cached. */
const urlCache = new Map();
export function cardDataUrl(card, scale = 0.5) {
  const key = `${card}:${scale}`;
  if (urlCache.has(key)) return urlCache.get(key);
  const [W, H] = CARD_PX;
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
