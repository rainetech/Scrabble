// Quintet in 3D: a portrait board of real playing cards on a felt table, the chips, the deck,
// the discard pile and each side's supply of chips, plus the hand of cards in front of you.
// Renders with its own canvas on the shared stage and reports moves back to the page.
import * as THREE from '../../vendor/three.min.js';
import { N, CELLS, LAYOUT, SIDE_CHARS, isCorner, isRemove } from './rules.js';
import { SIDE_COLORS } from './look.js';
import { CARD_PX, drawCard, drawCardBack, drawSuit, starPath, spaced } from './cards.js';

const { OrbitControls, RoundedBoxGeometry, RoomEnvironment } = THREE;

// Cards in the hand, in the overlay's units.
const CARD_W = 0.7;
const CARD_H = 0.98;

// The board. Each space is an upright playing card, so the board is taller than it is wide.
const CELL_W = 1;
const CELL_D = 1.4;
const HALF_W = (N * CELL_W) / 2;
const HALF_D = (N * CELL_D) / 2;
const BORDER = 0.75;
const BOARD_W = N * CELL_W + 2 * BORDER;
const BOARD_D = N * CELL_D + 2 * BORDER;
const SPACE_W = 0.9;
const SPACE_D = 1.26;
const SPACE_Y = 0.008;
const TABLE_Y = -0.3;

const CHIP_R = 0.37;
const CHIP_H = 0.13;
const BASE_Y = SPACE_Y + 0.002;

// The piles and supplies beside the board.
const PILE_W = 1.0;
const PILE_D = 1.4;
const CARD_T = 0.0045;
const SUPPLY = 32;
const TOWERS = [[-0.42, -0.42], [0.42, -0.42], [-0.42, 0.42], [0.42, 0.42]];

const Y_AXIS = new THREE.Vector3(0, 1, 0);

const cellToWorld = (i, y = 0, out = new THREE.Vector3()) =>
  out.set(((i % N) + 0.5) * CELL_W - HALF_W, y, (Math.floor(i / N) + 0.5) * CELL_D - HALF_D);

const worldToCell = (x, z) => {
  const c = Math.floor((x + HALF_W) / CELL_W);
  const r = Math.floor((z + HALF_D) / CELL_D);
  if (r < 0 || r >= N || c < 0 || c >= N) return -1;
  return r * N + c;
};

const damp = (k, dt) => 1 - Math.exp(-k * dt);
const clamp = THREE.MathUtils.clamp;
const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t) => 1 - (1 - t) ** 3;
// Repeatable "random" numbers, so a pile looks the same every time it is drawn.
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Where the deck, the discard pile and the chip supplies sit: beside the board, or above it. */
function propLayout(kind) {
  const ex = BOARD_W / 2;
  const ez = BOARD_D / 2;
  if (kind === 'side') {
    const x = ex + 1.25;
    return {
      kind,
      deck: new THREE.Vector3(-x, 0, -1.6),
      discard: new THREE.Vector3(-x, 0, 1.3),
      yaw: 0,
      supply: (s, n) => new THREE.Vector3(x + 0.1, 0, (s - (n - 1) / 2) * 3),
      box: { x0: -x - 0.95, x1: x + 1.1, z0: -ez, z1: ez },
    };
  }
  const z = -ez - 1.15;
  return {
    kind,
    deck: new THREE.Vector3(-ex + 1, 0, z),
    discard: new THREE.Vector3(-ex + 2.75, 0, z),
    yaw: Math.PI / 2,
    supply: (s, n) => new THREE.Vector3(ex - 1 - (n - 1 - s) * 2.05, 0, z),
    box: { x0: -ex, x1: ex, z0: z - 0.95, z1: ez },
  };
}

/** Where the card at `index` in the discard pile lies: a little askew, the same each time. */
const pileSlot = (index) => ({
  x: (hash(index) - 0.5) * 0.14,
  z: (hash(index * 3 + 1) - 0.5) * 0.14,
  y: (index + 1) * CARD_T + 0.001,
  yaw: (hash(index + 50) - 0.5) * 0.5,
});

export class QuintetScene {
  constructor(container, handlers = {}) {
    this.container = container;
    this.h = handlers; // onSelect(id | null), onDrop(id, cell, valid), onCell(cell)
    this.state = {
      gameId: null, board: '.'.repeat(CELLS), lines: [], hand: [], selected: null, side: -1, pending: null, last: null,
      deck: 0, discard: [], discardCount: 0, sides: 2, turnSide: -1, winner: -1,
    };
    this.chips = new Map(); // cell -> chip record
    this.homing = []; // chips taken off the board, on their way back to a supply
    this.cards = new Map(); // card id -> card record
    this.leavingCards = [];
    this.bars = [];
    this.ripples = [];
    this.texCache = new Map();
    this.insets = { top: 80, bottom: 260 };
    this.lastT = performance.now();
    this.dirty = true;
    this.fly = null;
    this.drag = null;
    this.down = null;
    this.hoverCard = null;
    this.hoverCell = -1;
    this.ghostCell = -1;
    this.ghostKind = 'place';
    this.activeTargets = new Set();
    this.activeKind = 'place';
    this.paused = false;
    this.layout = propLayout('side');
    this.returning = [0, 0, 0];
    this.pileWait = 0;
    this.drop = null;
    this.confettiIn = -1;
  }

  async init() {
    try {
      await Promise.all([
        document.fonts.load('700 160px Fraunces'),
        document.fonts.load('800 160px Fraunces'),
        document.fonts.load('700 48px "DM Sans"'),
      ]);
    } catch { /* fonts are a nicety */ }

    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NeutralToneMapping;
    r.autoClear = false;
    r.setClearColor(0x000000, 0);
    r.domElement.className = 'board-canvas';
    this.container.appendChild(r.domElement);

    const pmrem = new THREE.PMREMGenerator(r);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    this.buildMainScene();
    this.buildHud();
    this.bindInput();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
    this.resetView(false);

    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  setVisible(on) {
    this.paused = !on;
    this.renderer.domElement.style.display = on ? '' : 'none';
    if (on) {
      this.lastT = performance.now();
      this.resize();
    }
    this.dirty = true;
  }

  // ---------------------------------------------------------------------------
  // Scene construction

  buildMainScene() {
    const scene = (this.scene = new THREE.Scene());
    scene.environment = this.envMap;
    scene.environmentIntensity = 0.5;

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 300);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.08, minDistance: 5, maxDistance: 55,
      maxPolarAngle: 1.32, screenSpacePanning: false, rotateSpeed: 0.7, panSpeed: 0.9, zoomSpeed: 0.9,
    });
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('change', () => {
      const t = this.controls.target;
      t.x = clamp(t.x, -BOARD_W / 2 - 3, BOARD_W / 2 + 3);
      t.z = clamp(t.z, -BOARD_D / 2 - 3, BOARD_D / 2 + 3);
      t.y = 0;
      this.dirty = true;
    });
    this.controls.addEventListener('start', () => { this.fly = null; });

    scene.add(new THREE.HemisphereLight(0xd8e2ff, 0x1c2a22, 0.5));
    const key = (this.keyLight = new THREE.DirectionalLight(0xfff0da, 2.4));
    key.position.set(6, 14, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 50 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fb8ff, 0.55);
    rim.position.set(-9, 6, -7);
    scene.add(rim);

    this.buildChipResources();
    this.buildTable();
    this.buildBoard();
    this.buildProps();
    this.buildParticles();

    // Ring around the most recent move.
    this.ringGeo = new THREE.RingGeometry(0.43, 0.485, 56).rotateX(-Math.PI / 2);
    this.lastRing = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, depthWrite: false }));
    this.lastRing.visible = false;
    this.lastRing.renderOrder = 3;
    scene.add(this.lastRing);

    // Ghost chip for drags and the chosen space, and a mark for a chip about to be removed.
    this.ghost = this.makeChip(0, 'ghost', true);
    this.ghost.group.visible = false;
    scene.add(this.ghost.group);
    const xMat = new THREE.MeshStandardMaterial({ color: 0xff6a4d, emissive: 0xff4a2a, emissiveIntensity: 0.8, roughness: 0.4 });
    this.xMark = new THREE.Group();
    for (const a of [Math.PI / 4, -Math.PI / 4]) {
      const b = new THREE.Mesh(new RoundedBoxGeometry(0.7, 0.07, 0.12, 2, 0.03), xMat);
      b.rotation.y = a;
      this.xMark.add(b);
    }
    this.xMark.visible = false;
    scene.add(this.xMark);
  }

  canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')];
  }

  texture(c, srgb = true, aniso = true) {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (aniso) t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return t;
  }

  /** The table: green felt in a pool of light that fades into the room. */
  buildTable() {
    const s = 1024;
    const [c, g] = this.canvas(s, s);
    const rg = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    rg.addColorStop(0, '#24704f');
    rg.addColorStop(0.26, '#1b5a40');
    rg.addColorStop(0.5, '#103a2a');
    rg.addColorStop(0.78, '#0a1d18');
    rg.addColorStop(1, '#070c14');
    g.fillStyle = rg;
    g.fillRect(0, 0, s, s);
    const map = this.texture(c, true, false);

    // A fine woven texture for the felt.
    const n = 128;
    const [nc, ng] = this.canvas(n, n);
    const img = ng.createImageData(n, n);
    let seed = 99;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < n * n; k++) {
      const v = 112 + rnd() * 40 + ((k % 2) ^ (Math.floor(k / n) % 2)) * 10;
      img.data[k * 4] = img.data[k * 4 + 1] = img.data[k * 4 + 2] = v;
      img.data[k * 4 + 3] = 255;
    }
    ng.putImageData(img, 0, 0);
    const bump = this.texture(nc, false, true);
    bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
    bump.repeat.set(90, 90);

    const felt = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 0.7, roughness: 0.96, metalness: 0, envMapIntensity: 0.3 }),
    );
    felt.position.y = TABLE_Y;
    felt.receiveShadow = true;
    this.scene.add(felt);
  }

  /** The board: a leather slab with gold tooling, and a real playing card on every space. */
  buildBoard() {
    const group = (this.boardGroup = new THREE.Group());
    const slabH = -TABLE_Y;
    const r = 0.14;
    const slab = new THREE.Mesh(
      new RoundedBoxGeometry(BOARD_W + 2 * r, slabH, BOARD_D + 2 * r, 4, r),
      new THREE.MeshPhysicalMaterial({ color: 0x16224a, roughness: 0.42, metalness: 0.08, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
    );
    slab.position.y = -slabH / 2;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);

    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(BOARD_W, BOARD_D).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: this.drawSurface(), roughness: 0.6, metalness: 0.06 }),
    );
    surface.position.y = 0.001;
    surface.receiveShadow = true;
    group.add(surface);

    // The spaces share one picture of all the cards and each shows its own part of it.
    this.boardLayout = LAYOUT;
    const atlas = this.drawSpaceAtlas(LAYOUT);
    this.spaceMat = new THREE.MeshStandardMaterial({ map: atlas.tex, alphaTest: 0.5, roughness: 0.48, metalness: 0, envMapIntensity: 0.45 });
    this.dimMat = new THREE.MeshBasicMaterial({ map: atlas.tex, color: 0x000000, transparent: true, opacity: 0, depthWrite: false });
    const hlTex = this.glowTexture();
    const hlMat = (c) => new THREE.MeshBasicMaterial({ map: hlTex, color: c, transparent: true, depthWrite: false });
    this.hlMats = { place: hlMat(0xffb52e), remove: hlMat(0xff5a3c) };
    const hlGeo = new THREE.PlaneGeometry(SPACE_W + 0.24, SPACE_D + 0.24).rotateX(-Math.PI / 2);
    const base = new THREE.PlaneGeometry(SPACE_W, SPACE_D).rotateX(-Math.PI / 2);
    this.spaces = [];
    for (let i = 0; i < CELLS; i++) {
      const geo = base.clone();
      const uv = geo.attributes.uv;
      const { u0, u1, v0, v1 } = atlas.rect(i);
      for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * (u1 - u0), v0 + uv.getY(k) * (v1 - v0));
      const face = new THREE.Mesh(geo, this.spaceMat);
      cellToWorld(i, SPACE_Y, face.position);
      face.receiveShadow = true;
      const dim = new THREE.Mesh(geo, this.dimMat);
      dim.position.y = 0.002;
      dim.visible = false;
      dim.renderOrder = 1;
      const hl = new THREE.Mesh(hlGeo, this.hlMats.place);
      hl.position.y = 0.003;
      hl.visible = false;
      hl.renderOrder = 2;
      face.add(dim, hl);
      group.add(face);
      this.spaces.push({ face, dim, hl, y: 0, rx: 0, rz: 0, kick: 0 });
    }
    this.hover = new THREE.Mesh(hlGeo, new THREE.MeshBasicMaterial({ map: hlTex, color: 0xfff0c0, transparent: true, depthWrite: false }));
    this.hover.position.y = 0.004;
    this.hover.visible = false;
    this.hover.renderOrder = 3;
    this.scene.add(group);
  }

  /** Leather with gold tooling, the name at both ends and a soft shadow under each card. */
  drawSurface() {
    const u = 100;
    const W = Math.round(BOARD_W * u);
    const H = Math.round(BOARD_D * u);
    const [c, g] = this.canvas(W, H);
    const bg = g.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, Math.hypot(W, H) / 2);
    bg.addColorStop(0, '#1f2f5e');
    bg.addColorStop(1, '#0d1532');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 14000; k++) {
      g.fillStyle = rnd() > 0.5 ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.12)';
      g.fillRect(rnd() * W, rnd() * H, 2.5, 1.5);
    }
    const gold = (y0, y1) => {
      const gr = g.createLinearGradient(0, y0, 0, y1);
      gr.addColorStop(0, '#ffe3a0');
      gr.addColorStop(0.5, '#d6a64b');
      gr.addColorStop(1, '#9a6d24');
      return gr;
    };
    const B = BORDER * u;
    const line = (inset, width, r) => {
      g.lineWidth = width;
      g.beginPath();
      g.roundRect(inset, inset, W - inset * 2, H - inset * 2, r);
      g.stroke();
    };
    g.strokeStyle = gold(0, H);
    line(9, 4, 16);
    line(17, 1.5, 10);
    line(B - 14, 3, 10);
    line(B - 20, 1, 8);

    // Little stars in the corners of the border.
    for (const [x, y] of [[B / 2, B / 2], [W - B / 2, B / 2], [B / 2, H - B / 2], [W - B / 2, H - B / 2]]) {
      starPath(g, x, y, 16, 5, 4);
      g.fillStyle = gold(y - 16, y + 16);
      g.fill();
    }
    // A column of suits down each side.
    const suits = ['S', 'H', 'C', 'D'];
    for (let r = 0; r < N; r++) {
      const y = B + (r + 0.5) * CELL_D * u;
      for (const x of [B / 2 - 2, W - B / 2 + 2]) drawSuit(g, suits[r % 4], x, y, 18, 'rgba(230, 184, 92, 0.42)', x > W / 2);
    }
    // The name on a plate at each end, the far one turned round for the players opposite.
    const plate = (flip) => {
      g.save();
      if (flip) {
        g.translate(W, H);
        g.rotate(Math.PI);
      }
      const cy = H - B / 2 + 1;
      const pw = 300;
      g.fillStyle = '#0b1230';
      g.beginPath();
      g.roundRect(W / 2 - pw / 2, cy - 21, pw, 42, 21);
      g.fill();
      g.strokeStyle = gold(cy - 21, cy + 21);
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = gold(cy - 14, cy + 14);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '800 30px Fraunces, Georgia, serif';
      spaced(g, 'QUINTET', W / 2, cy + 2, 12);
      suits.forEach((st, k) => {
        const x = W / 2 + (k < 2 ? -1 : 1) * (pw / 2 + 26 + (k % 2) * 30);
        drawSuit(g, st, x, cy, 22, 'rgba(230, 184, 92, 0.85)');
      });
      g.restore();
    };
    plate(false);
    plate(true);

    // Soft shadows and fine gold outlines where the cards lie.
    const sw = SPACE_W * u;
    const sd = SPACE_D * u;
    for (let i = 0; i < CELLS; i++) {
      const x = B + ((i % N) + 0.5) * CELL_W * u - sw / 2;
      const y = B + (Math.floor(i / N) + 0.5) * CELL_D * u - sd / 2;
      g.save();
      g.shadowColor = 'rgba(0, 0, 0, 0.6)';
      g.shadowBlur = 9;
      g.shadowOffsetX = -2;
      g.shadowOffsetY = -3;
      g.fillStyle = '#0d1532';
      g.beginPath();
      g.roundRect(x, y, sw, sd, 7);
      g.fill();
      g.restore();
      g.strokeStyle = 'rgba(214, 168, 78, 0.38)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.roundRect(x - 3.5, y - 3.5, sw + 7, sd + 7, 9);
      g.stroke();
    }
    return this.texture(c);
  }

  /** Every board card drawn once into a single picture, laid out cell by cell like the board. */
  drawSpaceAtlas(layout) {
    const k = 0.45;
    const cw = Math.round(CARD_PX[0] * k);
    const ch = Math.round(CARD_PX[1] * k);
    const pad = 6;
    const CW = cw + pad * 2;
    const CH = ch + pad * 2;
    const AW = CW * N;
    const AH = CH * N;
    const [c, g] = this.canvas(AW, AH);
    for (let i = 0; i < CELLS; i++) {
      g.save();
      g.translate((i % N) * CW + pad, Math.floor(i / N) * CH + pad);
      g.scale(cw / CARD_PX[0], ch / CARD_PX[1]);
      if (isCorner(i)) drawCardBack(g, { free: true });
      else drawCard(g, layout[i], { board: true });
      g.restore();
    }
    const rect = (i) => {
      const x = (i % N) * CW + pad;
      const y = Math.floor(i / N) * CH + pad;
      return { u0: x / AW, u1: (x + cw) / AW, v0: 1 - (y + ch) / AH, v1: 1 - y / AH };
    };
    return { tex: this.texture(c), rect };
  }

  /** Repaints the board's cards when a game dealt on another layout is shown. */
  setBoardLayout(layout) {
    if (!layout || layout === this.boardLayout) return;
    this.boardLayout = layout;
    const old = this.spaceMat.map;
    const { tex } = this.drawSpaceAtlas(layout);
    this.spaceMat.map = tex;
    this.dimMat.map = tex;
    old.dispose();
    this.dirty = true;
  }

  /** A glowing outline the shape of a board card, used to show where a card can go. */
  glowTexture() {
    const k = 200;
    const w = Math.round((SPACE_W + 0.24) * k);
    const h = Math.round((SPACE_D + 0.24) * k);
    const m = Math.round(0.12 * k);
    const [c, g] = this.canvas(w, h);
    g.shadowColor = '#fff';
    g.shadowBlur = 16;
    g.strokeStyle = '#fff';
    g.lineWidth = 7;
    g.beginPath();
    g.roundRect(m, m, w - 2 * m, h - 2 * m, 12);
    g.stroke();
    g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255, 255, 255, 0.14)';
    g.fill();
    return this.texture(c, true, false);
  }

  /** The deck, the discard pile and a supply of chips for each side, on the felt. */
  buildProps() {
    const props = (this.props = new THREE.Group());
    props.position.y = TABLE_Y;
    this.scene.add(props);

    const edgeTex = () => {
      const [c, g] = this.canvas(16, 256);
      g.fillStyle = '#f1ebdc';
      g.fillRect(0, 0, 16, 256);
      g.fillStyle = '#c9bea6';
      for (let y = 0; y < 256; y += 4) g.fillRect(0, y, 16, 1.2);
      const t = this.texture(c, true, false);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    };
    const box = new THREE.BoxGeometry(PILE_W, 1, PILE_D).translate(0, 0.5, 0);
    const plain = new THREE.MeshStandardMaterial({ color: 0xf2ecdd, roughness: 0.7 });
    const backMat = new THREE.MeshStandardMaterial({ map: this.backTexture(true), roughness: 0.5 });

    this.deckEdge = edgeTex();
    const deckSide = new THREE.MeshStandardMaterial({ map: this.deckEdge, roughness: 0.8 });
    this.deck = new THREE.Group();
    this.deckBody = new THREE.Mesh(box, [deckSide, deckSide, backMat, plain, deckSide, deckSide]);
    this.deckBody.castShadow = true;
    this.deckBody.receiveShadow = true;
    this.deck.add(this.deckBody);

    this.pileEdge = edgeTex();
    const pileSide = new THREE.MeshStandardMaterial({ map: this.pileEdge, roughness: 0.8 });
    this.pile = new THREE.Group();
    this.pileBody = new THREE.Mesh(box, [pileSide, pileSide, plain, plain, pileSide, pileSide]);
    this.pileBody.castShadow = true;
    this.pileBody.receiveShadow = true;
    this.pile.add(this.pileBody);
    this.pileFaceGeo = new THREE.PlaneGeometry(PILE_W, PILE_D).rotateX(-Math.PI / 2);
    this.pileTops = [0, 1, 2].map(() => {
      const m = new THREE.Mesh(this.pileFaceGeo, new THREE.MeshStandardMaterial({ alphaTest: 0.5, roughness: 0.5 }));
      m.castShadow = true;
      m.receiveShadow = true;
      m.visible = false;
      this.pile.add(m);
      return m;
    });

    // A card falling onto the pile: face and back.
    this.dropCard = new THREE.Group();
    this.dropFace = new THREE.Mesh(this.pileFaceGeo, new THREE.MeshStandardMaterial({ alphaTest: 0.5, roughness: 0.5 }));
    const dropBack = new THREE.Mesh(
      new THREE.PlaneGeometry(PILE_W, PILE_D).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: this.backTexture(false), alphaTest: 0.5, roughness: 0.5 }),
    );
    dropBack.position.y = -0.002;
    this.dropFace.castShadow = true;
    this.dropCard.add(this.dropFace, dropBack);
    this.dropCard.visible = false;
    this.pile.add(this.dropCard);

    // Gold outlines on the felt where the deck and the pile go.
    const spotTex = (() => {
      const k = 120;
      const [c, g] = this.canvas(Math.round((PILE_W + 0.3) * k), Math.round((PILE_D + 0.3) * k));
      g.strokeStyle = 'rgba(230, 184, 92, 0.75)';
      g.lineWidth = 4;
      g.setLineDash([12, 10]);
      g.beginPath();
      g.roundRect(0.1 * k, 0.1 * k, (PILE_W + 0.1) * k, (PILE_D + 0.1) * k, 14);
      g.stroke();
      return this.texture(c, true, false);
    })();
    const spotGeo = new THREE.PlaneGeometry(PILE_W + 0.3, PILE_D + 0.3).rotateX(-Math.PI / 2);
    for (const holder of [this.deck, this.pile]) {
      const spot = new THREE.Mesh(spotGeo, new THREE.MeshBasicMaterial({ map: spotTex, transparent: true, depthWrite: false }));
      spot.position.y = 0.003;
      holder.add(spot);
    }
    props.add(this.deck, this.pile);

    // Each side's chips, in four short towers on a coloured mat.
    const disc = (() => {
      const [c, g] = this.canvas(128, 128);
      const rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      rg.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
      rg.addColorStop(0.55, 'rgba(255, 255, 255, 0.35)');
      rg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, 128, 128);
      return this.texture(c, true, false);
    })();
    this.supply = SIDE_COLORS.map((col, s) => {
      const group = new THREE.Group();
      const body = new THREE.InstancedMesh(this.chipGeo, this.chipMats[s], SUPPLY);
      const top = new THREE.InstancedMesh(this.chipTopGeo, this.chipTopMats[s][0], SUPPLY);
      for (const m of [body, top]) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        m.count = 0;
      }
      const glow = new THREE.Mesh(
        new THREE.CircleGeometry(1.5, 48).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: disc, color: col, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      glow.position.y = 0.004;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.1, 1.16, 72).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6, depthWrite: false }),
      );
      ring.position.y = 0.005;
      group.add(glow, ring, body, top);
      props.add(group);
      return { group, body, top, glow, ring, shown: -1 };
    });
    this.applyLayout('side');
  }

  /** Moves the piles and supplies to the given layout. */
  applyLayout(kind) {
    const L = (this.layout = propLayout(kind));
    this.deck.position.copy(L.deck);
    this.deck.rotation.y = L.yaw + 0.06;
    this.pile.position.copy(L.discard);
    this.pile.rotation.y = L.yaw;
    const n = this.state.sides || 2;
    this.supply.forEach((sp, s) => {
      sp.group.visible = s < n;
      sp.group.position.copy(L.supply(s, n));
    });
    this.props.updateMatrixWorld(true);
    for (const sp of this.supply) sp.shown = -1;
    this.updateSupply();
    this.dirty = true;
  }

  backTexture(opaque) {
    const key = `back:${opaque}`;
    if (this.texCache.has(key)) return this.texCache.get(key);
    const [c, g] = this.canvas(CARD_PX[0], CARD_PX[1]);
    if (opaque) {
      g.fillStyle = '#f4efe2';
      g.fillRect(0, 0, c.width, c.height);
      const [c2, g2] = this.canvas(CARD_PX[0], CARD_PX[1]);
      drawCardBack(g2);
      g.drawImage(c2, 0, 0);
    } else {
      drawCardBack(g);
    }
    const t = this.texture(c);
    this.texCache.set(key, t);
    return t;
  }

  // ---------------------------------------------------------------------------
  // Chips

  buildChipResources() {
    const R = CHIP_R;
    const H = CHIP_H;
    const e = 0.04;
    const pts = [new THREE.Vector2(0.0001, 0)];
    for (let k = 0; k <= 6; k++) {
      const a = -Math.PI / 2 + (k / 6) * (Math.PI / 2);
      pts.push(new THREE.Vector2(R - e + Math.cos(a) * e, e + Math.sin(a) * e));
    }
    for (let k = 0; k <= 6; k++) {
      const a = (k / 6) * (Math.PI / 2);
      pts.push(new THREE.Vector2(R - e + Math.cos(a) * e, H - e + Math.sin(a) * e));
    }
    pts.push(new THREE.Vector2(0.0001, H));
    this.chipGeo = new THREE.LatheGeometry(pts, 56);
    this.chipTopGeo = new THREE.CircleGeometry(R - e * 0.9, 56).rotateX(-Math.PI / 2).translate(0, H + 0.001, 0);
    this.chipMats = SIDE_COLORS.map((c, s) => new THREE.MeshPhysicalMaterial({
      map: this.rimTexture(s), roughness: 0.34, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.22, sheen: 0.3,
    }));
    this.chipTopMats = SIDE_COLORS.map((c, s) => [false, true].map((locked) => new THREE.MeshStandardMaterial({
      map: this.chipTopTexture(s, locked), roughness: 0.42, metalness: 0.05,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    })));
  }

  /** The colour of a chip's edge, with the ivory spots of a real casino chip. */
  rimTexture(side) {
    const W = 256;
    const H = 240;
    const [c, g] = this.canvas(W, H);
    g.fillStyle = SIDE_COLORS[side];
    g.fillRect(0, 0, W, H);
    // The straight edge of the chip is the band between 7/15 and 8/15 of its profile.
    const y0 = H * (1 - 8 / 15) - 3;
    const y1 = H * (1 - 7 / 15) + 3;
    g.fillStyle = 'rgba(255, 247, 232, 0.95)';
    for (let k = 0; k < 8; k++) g.fillRect(((k + 0.25) / 8) * W, y0, W / 18, y1 - y0);
    return this.texture(c, true, false);
  }

  chipTopTexture(side, locked) {
    const key = `chip:${side}:${locked}`;
    if (this.texCache.has(key)) return this.texCache.get(key);
    const s = 256;
    const [c, g] = this.canvas(s, s);
    const col = new THREE.Color(SIDE_COLORS[side]);
    const light = col.clone().lerp(new THREE.Color('#ffffff'), 0.22).getStyle();
    const dark = col.clone().multiplyScalar(0.72).getStyle();
    const rg = g.createRadialGradient(s * 0.42, s * 0.38, 10, s / 2, s / 2, s / 2);
    rg.addColorStop(0, light);
    rg.addColorStop(0.7, col.getStyle());
    rg.addColorStop(1, dark);
    g.fillStyle = rg;
    g.fillRect(0, 0, s, s);
    const ivory = 'rgba(255, 247, 232, 0.92)';
    g.lineCap = 'round';
    g.strokeStyle = ivory;
    g.lineWidth = 16;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      g.beginPath();
      g.arc(s / 2, s / 2, 106, a - 0.13, a + 0.13);
      g.stroke();
    }
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255, 247, 232, 0.5)';
    g.beginPath();
    g.arc(s / 2, s / 2, 80, 0, Math.PI * 2);
    g.stroke();
    const mark = locked ? '#ffd47a' : ivory;
    g.fillStyle = mark;
    g.strokeStyle = mark;
    const cx = s / 2;
    const cy = s / 2;
    // A different emblem for each side, so sides are clear even without colour.
    if (side === 0) {
      g.lineWidth = 13;
      g.beginPath();
      g.arc(cx, cy, 30, 0, Math.PI * 2);
      g.stroke();
    } else if (side === 1) {
      g.beginPath();
      g.moveTo(cx, cy - 40);
      g.lineTo(cx + 34, cy);
      g.lineTo(cx, cy + 40);
      g.lineTo(cx - 34, cy);
      g.closePath();
      g.fill();
    } else {
      g.beginPath();
      g.moveTo(cx, cy - 38);
      g.lineTo(cx + 36, cy + 26);
      g.lineTo(cx - 36, cy + 26);
      g.closePath();
      g.fill();
    }
    if (locked) {
      g.strokeStyle = '#ffd47a';
      g.lineWidth = 9;
      g.beginPath();
      g.arc(cx, cy, 122, 0, Math.PI * 2);
      g.stroke();
    }
    const t = this.texture(c, true, false);
    t.anisotropy = 4;
    this.texCache.set(key, t);
    return t;
  }

  makeChip(side, key, ghost = false) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.chipGeo, ghost
      ? new THREE.MeshPhysicalMaterial({ map: this.rimTexture(side), roughness: 0.3, transparent: true, opacity: 0.62, depthWrite: false })
      : this.chipMats[side]);
    const top = new THREE.Mesh(this.chipTopGeo, ghost
      ? new THREE.MeshStandardMaterial({
        map: this.chipTopTexture(side, false), roughness: 0.42, transparent: true, opacity: 0.7, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      })
      : this.chipTopMats[side][0]);
    body.castShadow = !ghost;
    body.receiveShadow = !ghost;
    top.receiveShadow = !ghost;
    group.add(body, top);
    return { group, body, top, side, key, locked: false, y: BASE_Y, vy: 0, lift: 0, flight: null, hop: -1 };
  }

  setGhostSide(side) {
    if (this.ghost.side === side) return;
    this.ghost.side = side;
    this.ghost.body.material.map = this.rimTexture(side);
    this.ghost.body.material.needsUpdate = true;
    this.ghost.top.material.map = this.chipTopTexture(side, false);
    this.ghost.top.material.needsUpdate = true;
  }

  supplyLocal(j, side, out) {
    const [tx, tz] = TOWERS[j % TOWERS.length];
    const level = Math.floor(j / TOWERS.length);
    return out.set(tx + (hash(j * 5 + side) - 0.5) * 0.05, level * CHIP_H, tz + (hash(j * 9 + side) - 0.5) * 0.05);
  }

  supplyWorld(side, j) {
    const v = this.supplyLocal(clamp(j, 0, SUPPLY - 1), side, new THREE.Vector3());
    const g = this.supply[side].group;
    g.updateWorldMatrix(true, false);
    return g.localToWorld(v);
  }

  onBoard() {
    const out = [0, 0, 0];
    const b = this.state.board;
    for (let i = 0; i < CELLS; i++) {
      const s = SIDE_CHARS.indexOf(b[i]);
      if (s >= 0) out[s]++;
    }
    return out;
  }

  supplyLeft(side, counts = this.onBoard()) {
    return clamp(SUPPLY - counts[side] - this.returning[side], 0, SUPPLY);
  }

  updateSupply() {
    const counts = this.onBoard();
    const n = this.state.sides || 2;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    this.supply.forEach((sp, side) => {
      const left = side < n ? this.supplyLeft(side, counts) : 0;
      if (left === sp.shown) return;
      sp.shown = left;
      for (let j = 0; j < left; j++) {
        this.supplyLocal(j, side, p);
        q.setFromAxisAngle(Y_AXIS, hash(j * 7 + side) * Math.PI * 2);
        m.compose(p, q, one);
        sp.body.setMatrixAt(j, m);
        sp.top.setMatrixAt(j, m);
      }
      sp.body.count = left;
      sp.top.count = left;
      sp.body.instanceMatrix.needsUpdate = true;
      sp.top.instanceMatrix.needsUpdate = true;
    });
    this.dirty = true;
  }

  /** Throws a chip along an arc, turning over as it goes. */
  launch(rec, from, to, done) {
    const dist = from.distanceTo(to);
    rec.group.position.copy(from);
    rec.flight = { t: 0, dur: 0.55 + dist * 0.012, from: from.clone(), to: to.clone(), peak: 1.1 + dist * 0.09, done };
  }

  /** A chip has landed on its space. */
  landed(rec) {
    const at = cellToWorld(rec.key, BASE_Y + CHIP_H);
    this.burst(at, { colors: ['#ffe7a6', SIDE_COLORS[rec.side], '#ffffff'], n: 26, speed: 1.6, up: 2.4 });
    this.addRipple(rec.key, 0xffd27a);
    const sp = this.spaces[rec.key];
    if (sp) sp.kick = -0.035;
    this.dirty = true;
  }

  /** A chip taken off the board flies back to its side's supply. */
  sendHome(rec) {
    const side = rec.side;
    this.returning[side]++;
    const to = this.supplyWorld(side, this.supplyLeft(side));
    const from = rec.group.position.clone();
    this.burst(from.clone().setY(BASE_Y + CHIP_H), { colors: ['#ff6a4d', '#ffb199', '#ffffff'], n: 30, speed: 2, up: 2.8 });
    this.addRipple(rec.key, 0xff6a4d);
    if (rec.locked) {
      rec.locked = false;
      rec.top.material = this.chipTopMats[side][0];
    }
    this.launch(rec, from, to, () => {
      rec.group.removeFromParent();
      this.returning[side] = Math.max(0, this.returning[side] - 1);
      this.updateSupply();
    });
    this.homing.push(rec);
  }

  // ---------------------------------------------------------------------------
  // Effects

  buildParticles() {
    const sprite = (kind) => {
      const [c, g] = this.canvas(64, 64);
      if (kind === 'spark') {
        const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        rg.addColorStop(0, 'rgba(255, 255, 255, 1)');
        rg.addColorStop(0.22, 'rgba(255, 255, 255, 0.75)');
        rg.addColorStop(1, 'rgba(255, 255, 255, 0)');
        g.fillStyle = rg;
        g.fillRect(0, 0, 64, 64);
        g.fillStyle = 'rgba(255, 255, 255, 0.9)';
        for (const [w, h] of [[30, 2], [2, 30]]) {
          g.beginPath();
          g.ellipse(32, 32, w, h, 0, 0, Math.PI * 2);
          g.fill();
        }
      } else {
        g.fillStyle = '#fff';
        g.beginPath();
        g.roundRect(12, 20, 40, 24, 5);
        g.fill();
      }
      return this.texture(c, false, false);
    };
    const make = (max, blending, map) => {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(max * 3);
      const col = new Float32Array(max * 4);
      const size = new Float32Array(max);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('pcolor', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('psize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
      geo.setDrawRange(0, 0);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: map }, uScale: { value: 400 } },
        vertexShader: `
          attribute vec4 pcolor;
          attribute float psize;
          uniform float uScale;
          varying vec4 vColor;
          void main() {
            vColor = pcolor;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = psize * uScale / -mv.z;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform sampler2D uMap;
          varying vec4 vColor;
          void main() {
            vec4 t = texture2D(uMap, gl_PointCoord);
            gl_FragColor = vec4(vColor.rgb * t.rgb, vColor.a * t.a);
          }`,
        transparent: true,
        depthWrite: false,
        blending,
      });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      points.renderOrder = 20;
      this.scene.add(points);
      return { points, geo, pos, col, size, mat, list: [], max };
    };
    this.sparks = make(900, THREE.AdditiveBlending, sprite('spark'));
    this.confetti = make(420, THREE.NormalBlending, sprite('confetti'));
  }

  /** A spray of sparks from a point. */
  burst(at, { n = 24, colors = ['#ffd27a'], speed = 2, up = 2.4, size = 0.26, life = 0.9, grav = -6, drag = 1.6, sys = this.sparks } = {}) {
    const rgb = colors.map((c) => new THREE.Color(c).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace));
    for (let k = 0; k < n; k++) {
      if (sys.list.length >= sys.max) break;
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.65);
      const c = rgb[k % rgb.length];
      const l = life * (0.6 + Math.random() * 0.6);
      sys.list.push({
        x: at.x, y: at.y, z: at.z,
        vx: Math.cos(a) * sp, vy: up * (0.4 + Math.random() * 0.8), vz: Math.sin(a) * sp,
        life: l, max: l, size: size * (0.6 + Math.random() * 0.8), grav, drag, floor: BASE_Y,
        r: c.r, g: c.g, b: c.b, ph: Math.random() * 6.28,
      });
    }
    this.dirty = true;
  }

  /** Confetti over the board for a win. */
  throwConfetti(side) {
    const colors = [SIDE_COLORS[side] || '#ffd27a', '#ffd27a', '#ffffff', SIDE_COLORS[side] || '#ee6a52', '#f6b9a6'];
    const rgb = colors.map((c) => new THREE.Color(c).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace));
    const sys = this.confetti;
    for (let k = 0; k < sys.max && sys.list.length < sys.max; k++) {
      const c = rgb[k % rgb.length];
      const l = 3.2 + Math.random() * 2;
      sys.list.push({
        x: (Math.random() - 0.5) * BOARD_W, y: 5 + Math.random() * 5, z: (Math.random() - 0.5) * BOARD_D,
        vx: (Math.random() - 0.5) * 1.5, vy: -Math.random() * 1.5, vz: (Math.random() - 0.5) * 1.5,
        life: l, max: l, size: 0.22 + Math.random() * 0.14, grav: -2.2, drag: 1.4, floor: BASE_Y + 0.01,
        r: c.r, g: c.g, b: c.b, ph: Math.random() * 6.28, flutter: true,
      });
    }
    this.dirty = true;
  }

  stepParticles(sys, dt, t) {
    const L = sys.list;
    let n = 0;
    for (const p of L) {
      p.life -= dt;
      if (p.life <= 0) continue;
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr;
      p.vy *= dr;
      p.vz *= dr;
      p.vy += p.grav * dt;
      if (p.flutter) {
        p.vx += Math.sin(t / 300 + p.ph) * dt * 1.5;
        p.vz += Math.cos(t / 350 + p.ph) * dt * 1.5;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < p.floor) {
        p.y = p.floor;
        p.vy *= -0.25;
        p.vx *= 0.5;
        p.vz *= 0.5;
      }
      const k = p.life / p.max;
      let a = Math.min(1, k * 2.5);
      a *= p.flutter ? 0.55 + 0.45 * Math.abs(Math.sin(t / 90 + p.ph)) : 0.7 + 0.3 * Math.sin(t / 40 + p.ph);
      sys.pos[n * 3] = p.x;
      sys.pos[n * 3 + 1] = p.y;
      sys.pos[n * 3 + 2] = p.z;
      sys.col[n * 4] = p.r;
      sys.col[n * 4 + 1] = p.g;
      sys.col[n * 4 + 2] = p.b;
      sys.col[n * 4 + 3] = a;
      sys.size[n] = p.size * (p.flutter ? 1 : 0.5 + 0.5 * k);
      L[n++] = p;
    }
    const had = sys.geo.drawRange.count;
    L.length = n;
    sys.geo.setDrawRange(0, n);
    if (n || had) {
      sys.geo.attributes.position.needsUpdate = true;
      sys.geo.attributes.pcolor.needsUpdate = true;
      sys.geo.attributes.psize.needsUpdate = true;
    }
    return n > 0 || had > 0;
  }

  addRipple(cell, color) {
    const mesh = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    cellToWorld(cell, BASE_Y + 0.004, mesh.position);
    mesh.renderOrder = 4;
    this.scene.add(mesh);
    this.ripples.push({ mesh, t: 0 });
  }

  // ---------------------------------------------------------------------------
  // Hand of cards (drawn in its own overlay scene so it stays put while the board moves)

  buildHud() {
    const hud = (this.hud = new THREE.Scene());
    hud.environment = this.envMap;
    hud.environmentIntensity = 0.6;
    this.hudCam = new THREE.PerspectiveCamera(30, 1, 1, 100);
    this.hudCam.position.set(0, 0, 30);
    hud.add(new THREE.HemisphereLight(0xdfe6ff, 0x2a2030, 0.8));
    const l = new THREE.DirectionalLight(0xfff2de, 1.6);
    l.position.set(3, 8, 12);
    hud.add(l);

    const r = CARD_W * (22 / 360);
    const w = CARD_W;
    const h = CARD_H;
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2 + r, -h / 2);
    shape.lineTo(w / 2 - r, -h / 2);
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    shape.lineTo(w / 2, h / 2 - r);
    shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    shape.lineTo(-w / 2 + r, h / 2);
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    shape.lineTo(-w / 2, -h / 2 + r);
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    this.cardGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false, curveSegments: 6 });
    this.cardGeo.translate(0, 0, -0.014);
    this.cardEdge = new THREE.MeshStandardMaterial({ color: 0xece4d2, roughness: 0.55 });
    this.cardFaceGeo = new THREE.PlaneGeometry(w, h);
    this.cardBackMat = new THREE.MeshStandardMaterial({ map: this.backTexture(false), transparent: true, roughness: 0.5, envMapIntensity: 0.3 });
  }

  cardTexture(card, dead) {
    const key = `card:${card}:${dead ? 1 : 0}`;
    if (this.texCache.has(key)) return this.texCache.get(key);
    const [c, g] = this.canvas(CARD_PX[0], CARD_PX[1]);
    drawCard(g, card, { dead });
    const t = this.texture(c, true, false);
    t.anisotropy = 4;
    this.texCache.set(key, t);
    return t;
  }

  makeCard(item) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.cardGeo, this.cardEdge);
    const face = new THREE.Mesh(this.cardFaceGeo, new THREE.MeshStandardMaterial({
      map: this.cardTexture(item.card, item.dead), transparent: true, roughness: 0.6, envMapIntensity: 0.25,
    }));
    face.position.z = 0.002;
    const back = new THREE.Mesh(this.cardFaceGeo, this.cardBackMat);
    back.rotation.y = Math.PI;
    back.position.z = -0.016;
    group.add(body, face, back);
    body.userData.id = item.id;
    face.userData.id = item.id;
    return {
      group, body, face, id: item.id, card: item.card, dead: item.dead,
      target: new THREE.Vector3(), rotZ: 0, rotX: 0, rotY: 0, rz: 0, rx: 0, ry: 0, scaleTarget: 1, delay: 0, shake: 0, leave: null,
    };
  }

  layoutHud() {
    const { w, h } = this.size;
    const cam = this.hudCam;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const visH = 2 * cam.position.z * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    this.hudK = visH / h;
    const cw = Math.round(clamp(Math.min(w / 8.6, h / 8), 50, 96));
    const ch = Math.round((cw * CARD_H) / CARD_W);
    const bottomPad = Math.round(cw * 0.2) + 8;
    this.handLayout = { cw, ch, bottomPad, centerY: h - bottomPad - ch / 2 };
    this.handAreaPx = ch + bottomPad + Math.round(ch * 0.2);
    this.cardScale = (cw * this.hudK) / CARD_W;
    this.handWidthPx = cw + cw * 1.06 * 6;
    document.documentElement.style.setProperty('--hand-h', `${Math.round(this.handAreaPx)}px`);
    document.documentElement.style.setProperty('--hand-w', `${Math.round(this.handWidthPx)}px`);
  }

  toHud(x, y, z = 0, out = new THREE.Vector3()) {
    const { w, h } = this.size;
    return out.set((x - w / 2) * this.hudK, (h / 2 - y) * this.hudK, z);
  }

  handSlot(index, count) {
    const { cw, centerY } = this.handLayout;
    const { w } = this.size;
    let step = cw * 1.06;
    const maxW = w - 20;
    if (cw + step * (count - 1) > maxW) step = (maxW - cw) / Math.max(1, count - 1);
    const mid = (count - 1) / 2;
    const off = index - mid;
    // A gentle fan: the middle cards ride a little higher than the ends.
    return { x: w / 2 + off * step, y: centerY + (off * off - mid * mid) * cw * 0.022, rot: -off * 0.035 };
  }

  layoutCards() {
    if (!this.handLayout) return;
    const hand = this.state.hand;
    const { ch } = this.handLayout;
    hand.forEach((item, k) => {
      const rec = this.cards.get(item.id);
      if (!rec || (this.drag?.started && this.drag.id === item.id)) return;
      const slot = this.handSlot(k, hand.length);
      const sel = this.state.selected === item.id;
      const lift = sel ? ch * 0.24 : this.hoverCard === item.id ? ch * 0.08 : 0;
      this.toHud(slot.x, slot.y - lift, sel ? 1 : k * 0.02, rec.target);
      rec.rotZ = sel ? 0 : slot.rot;
      rec.rotX = 0;
      rec.rotY = 0;
      rec.scaleTarget = this.cardScale * (sel ? 1.07 : 1);
    });
    this.dirty = true;
  }

  /** Screen position and size (px) of a point on the table, for cards moving to or from it. */
  screenPoint(world, width = PILE_W) {
    const { w, h } = this.size;
    this.camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(width / 2);
    const a = world.clone().sub(right).project(this.camera);
    const b = world.clone().add(right).project(this.camera);
    const c = world.clone().project(this.camera);
    return {
      x: clamp((c.x * 0.5 + 0.5) * w, 0, w),
      y: clamp((-c.y * 0.5 + 0.5) * h, 0, h),
      px: Math.max(18, (Math.abs(b.x - a.x) / 2) * w),
    };
  }

  deckScreen() {
    this.deck.updateWorldMatrix(true, false);
    return this.screenPoint(this.deck.localToWorld(new THREE.Vector3(0, Math.max(0.01, this.state.deck * CARD_T), 0)));
  }

  pileScreen(index) {
    const s = pileSlot(index);
    this.pile.updateWorldMatrix(true, false);
    const p = this.screenPoint(this.pile.localToWorld(new THREE.Vector3(s.x, s.y, s.z)));
    p.rot = this.layout.yaw + s.yaw;
    return p;
  }

  /** A card from the hand goes onto the discard pile. */
  sendCardToPile(rec, index) {
    const p = this.pileScreen(index);
    this.toHud(p.x, p.y, 2, rec.target);
    rec.scaleTarget = (p.px * this.hudK) / CARD_W;
    rec.rotZ = p.rot;
    rec.rotX = -0.85;
    rec.rotY = 0;
    rec.leave = { kind: 'pile', t: 0, dur: 0.5 };
    this.pileWait++;
    this.leavingCards.push(rec);
  }

  /** A card that leaves the hand some other way slides out of sight. */
  sinkCard(rec) {
    const { ch } = this.handLayout;
    this.toHud(this.size.w / 2 + (rec.group.position.x / this.hudK) * 0.6, this.size.h + ch, 0, rec.target);
    rec.leave = { kind: 'sink', t: 0, dur: 0.5 };
    this.leavingCards.push(rec);
  }

  /** Someone else's card lands face up on the discard pile. */
  dropOnPile(card, index) {
    if (this.drop) this.finishDrop();
    const s = pileSlot(index);
    this.dropFace.material.map = this.cardTexture(card, false);
    this.dropFace.material.needsUpdate = true;
    this.dropCard.visible = true;
    this.drop = { t: 0, dur: 0.6, from: new THREE.Vector3(s.x * 3, 2.4, -2.8), to: new THREE.Vector3(s.x, s.y + 0.002, s.z), yaw: s.yaw };
    this.pileWait++;
  }

  finishDrop() {
    this.drop = null;
    this.dropCard.visible = false;
    this.pileWait = Math.max(0, this.pileWait - 1);
    if (!this.pileWait) this.updatePile();
    this.pile.updateWorldMatrix(true, false);
    this.burst(this.pile.localToWorld(new THREE.Vector3(0, this.pileTopY || 0.02, 0)), { colors: ['#ffffff', '#ffe7a6'], n: 14, speed: 1.2, up: 1.2, size: 0.18, life: 0.5 });
  }

  updatePile() {
    const { discard, discardCount: count } = this.state;
    const cards = discard.slice(-3);
    const under = Math.max(0, count - cards.length);
    this.pileBody.visible = under > 0;
    this.pileBody.scale.y = Math.max(0.0001, under * CARD_T);
    this.pileEdge.repeat.set(1, Math.max(1, under / 64));
    let top = under * CARD_T;
    this.pileTops.forEach((m, k) => {
      const card = cards[k];
      m.visible = !!card;
      if (!card) return;
      const s = pileSlot(under + k);
      m.position.set(s.x, s.y, s.z);
      m.rotation.y = s.yaw;
      m.material.map = this.cardTexture(card, false);
      m.material.needsUpdate = true;
      top = s.y;
    });
    this.pileTopY = top;
    this.dirty = true;
  }

  updateDeck() {
    const n = this.state.deck;
    this.deckBody.visible = n > 0;
    this.deckBody.scale.y = Math.max(0.0001, n * CARD_T);
    this.deckEdge.repeat.set(1, Math.max(1, n / 64));
    this.dirty = true;
  }

  // ---------------------------------------------------------------------------
  // State

  /**
   * gameId, board (first 100 characters used), lines [{s, c}], hand [{id, card, dead, targets}],
   * selected card id, side (whose colour the ghost chip is), pending {cell, kind} or null,
   * last {cell, kind, key} or null, deck (cards left), discard (the last few cards, oldest
   * first), discardCount, sides, turnSide and winner (-1 for none).
   */
  setState(next) {
    const prev = this.state;
    this.state = { ...prev, ...next };
    const s = this.state;
    const fresh = prev.gameId !== s.gameId;
    this.setBoardLayout(s.layout);
    if (fresh) {
      for (const rec of this.chips.values()) rec.group.removeFromParent();
      for (const rec of this.homing) rec.group.removeFromParent();
      this.chips.clear();
      this.homing = [];
      for (const rec of this.cards.values()) this.disposeCard(rec);
      for (const rec of this.leavingCards) this.disposeCard(rec);
      this.cards.clear();
      this.leavingCards = [];
      for (const r of this.ripples) r.mesh.removeFromParent();
      this.ripples = [];
      for (const b of this.bars) b.group.removeFromParent();
      this.bars = [];
      this.returning = [0, 0, 0];
      this.pileWait = 0;
      if (this.drop) {
        this.drop = null;
        this.dropCard.visible = false;
      }
      this.sparks.list.length = 0;
      this.confetti.list.length = 0;
      this.confettiIn = -1;
      this.lastKey = null;
      this.linesKey = null;
    }
    if (fresh || s.sides !== prev.sides) this.applyLayout(this.layout.kind);

    // Chips taken off the board fly home first, so the supplies count right for new ones.
    for (const [i, rec] of [...this.chips]) {
      if (SIDE_CHARS.indexOf(s.board[i]) === rec.side) continue;
      this.chips.delete(i);
      if (fresh) rec.group.removeFromParent();
      else this.sendHome(rec);
    }
    const counts = this.onBoard();
    const left = [0, 1, 2].map((side) => this.supplyLeft(side, counts));
    const taken = [0, 0, 0];
    const locked = new Set();
    for (const l of s.lines) for (const c of l.c) locked.add(c);
    for (let i = 0; i < CELLS; i++) {
      const side = SIDE_CHARS.indexOf(s.board[i]);
      let rec = this.chips.get(i);
      if (side >= 0 && !rec) {
        rec = this.makeChip(side, i);
        const home = cellToWorld(i, BASE_Y);
        if (fresh) {
          rec.group.position.copy(home);
        } else {
          const from = this.supplyWorld(side, left[side] + taken[side]++);
          this.launch(rec, from, home, () => this.landed(rec));
        }
        this.scene.add(rec.group);
        this.chips.set(i, rec);
      }
      if (rec) {
        const isLocked = locked.has(i);
        if (rec.locked !== isLocked) {
          rec.locked = isLocked;
          rec.top.material = this.chipTopMats[rec.side][isLocked ? 1 : 0];
        }
      }
    }
    this.updateSupply();

    // Lines of five. A new one shows once its last chip has landed.
    const lk = JSON.stringify(s.lines);
    if (lk !== this.linesKey) {
      const before = new Set(this.bars.map((b) => b.key));
      for (const b of this.bars) b.group.removeFromParent();
      this.bars = s.lines.map((l) => this.makeBar(l, !fresh && this.linesKey !== null && !before.has(`${l.s}:${l.c.join(',')}`)));
      this.linesKey = lk;
    }

    // Hand, deck and discard pile
    const ids = new Set(s.hand.map((c) => c.id));
    const gone = [...this.cards.values()].filter((rec) => !ids.has(rec.id));
    const topCard = s.discard[s.discard.length - 1];
    const grew = !fresh && s.discardCount > prev.discardCount && !!topCard;
    let toPile = null;
    if (grew && gone.length) toPile = gone.find((r) => r.id === prev.selected && r.card === topCard) || gone.find((r) => r.card === topCard) || null;
    for (const rec of gone) {
      this.cards.delete(rec.id);
      if (fresh) this.disposeCard(rec);
      else if (rec === toPile) this.sendCardToPile(rec, s.discardCount - 1);
      else this.sinkCard(rec);
    }
    if (grew && !toPile) this.dropOnPile(topCard, s.discardCount - 1);
    if (!this.pileWait) this.updatePile();
    this.updateDeck();

    if (!this.handLayout) this.layoutHud();
    const dealing = fresh || prev.hand.length === 0;
    let from = null;
    let k = 0;
    s.hand.forEach((item) => {
      let rec = this.cards.get(item.id);
      if (!rec) {
        rec = this.makeCard(item);
        // New cards come off the deck face down and turn over on the way to the hand.
        from = from || this.deckScreen();
        this.toHud(from.x, from.y, 4, rec.group.position);
        rec.group.scale.setScalar((from.px * this.hudK) / CARD_W);
        rec.rx = -0.8;
        rec.ry = Math.PI;
        rec.rz = this.layout.yaw;
        rec.group.rotation.set(rec.rx, rec.ry, rec.rz);
        rec.delay = dealing ? 0.12 + k * 0.09 : 0.35;
        rec.group.visible = false;
        k++;
        this.hud.add(rec.group);
        this.cards.set(item.id, rec);
      }
      if (rec.dead !== item.dead) {
        rec.dead = item.dead;
        rec.face.material.map = this.cardTexture(item.card, item.dead);
        rec.face.material.needsUpdate = true;
      }
    });
    if (s.selected && !ids.has(s.selected)) s.selected = null;

    // Most recent move
    const last = s.last;
    if (last && last.cell >= 0) {
      cellToWorld(last.cell, BASE_Y + 0.002, this.lastRing.position);
      this.lastRing.material.color.set(last.kind === 'remove' ? 0xff6a4d : 0xffd27a);
      this.lastRing.visible = true;
    } else {
      this.lastRing.visible = false;
    }
    this.lastKey = last ? last.key : '';

    if (!fresh && s.winner >= 0 && prev.winner !== s.winner) this.confettiIn = 1.1;

    this.setGhostSide(Math.max(0, s.side));
    this.updateHighlights();
    this.layoutCards();
    this.dirty = true;
  }

  disposeCard(rec) {
    rec.group.removeFromParent();
    rec.face.material.dispose();
  }

  makeBar(line, celebrate) {
    const a = cellToWorld(line.c[0], BASE_Y + CHIP_H + 0.09);
    const b = cellToWorld(line.c[line.c.length - 1], BASE_Y + CHIP_H + 0.09);
    const len = a.distanceTo(b) + 0.5;
    const group = new THREE.Group();
    const col = new THREE.Color(SIDE_COLORS[line.s]).lerp(new THREE.Color('#ffd88a'), 0.6);
    const core = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.065, len, 6, 12),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    const glow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.2, len, 6, 16),
      new THREE.MeshBasicMaterial({ color: SIDE_COLORS[line.s], transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    group.add(glow, core);
    group.position.copy(a).add(b).multiplyScalar(0.5);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    group.renderOrder = 4;
    group.visible = !celebrate;
    this.scene.add(group);
    return { group, core, glow, line, key: `${line.s}:${line.c.join(',')}`, pulse: 0, delay: celebrate ? 0.85 : 0 };
  }

  /** A new line lights up: its chips hop one after another and sparks run along it. */
  revealBar(b) {
    b.group.visible = true;
    b.pulse = 1;
    b.line.c.forEach((c, k) => {
      const rec = this.chips.get(c);
      if (rec) rec.hop = k * 0.07;
      this.burst(cellToWorld(c, BASE_Y + CHIP_H + 0.05), { colors: ['#ffe7a6', '#ffd27a', SIDE_COLORS[b.line.s]], n: 16, speed: 1.4, up: 3, life: 1 });
    });
  }

  updateHighlights() {
    const s = this.state;
    const showFor = this.drag?.started ? this.drag.id : s.selected;
    const item = s.hand.find((c) => c.id === showFor);
    const targets = new Set(item ? item.targets : []);
    const kind = item && isRemove(item.card) ? 'remove' : 'place';
    this.activeTargets = targets;
    this.activeKind = kind;
    const pendingCell = s.pending ? s.pending.cell : -1;
    const choosing = !!item;
    for (let i = 0; i < CELLS; i++) {
      const sp = this.spaces[i];
      sp.hl.visible = targets.has(i) && i !== pendingCell;
      sp.hl.material = this.hlMats[kind];
      sp.dim.visible = choosing && !targets.has(i) && i !== pendingCell;
    }
    this.dimTarget = choosing ? 0.5 : 0;
    this.placeGhost();
    this.dirty = true;
  }

  /** Shows the ghost chip (or remove mark) on the chosen space or the space being dragged over. */
  placeGhost() {
    const s = this.state;
    const d = this.drag;
    let cell = -1;
    let kind = 'place';
    if (d?.started && d.cell >= 0 && this.activeTargets.has(d.cell)) {
      cell = d.cell;
      kind = this.activeKind;
    } else if (s.pending) {
      cell = s.pending.cell;
      kind = s.pending.kind;
    }
    this.ghostCell = cell;
    this.ghostKind = kind;
    this.ghost.group.visible = cell >= 0 && kind === 'place';
    this.xMark.visible = cell >= 0 && kind === 'remove';
    for (const [c, rec] of this.chips) rec.lift = c === cell && kind === 'remove' ? 0.32 : 0;
    if (cell >= 0) {
      cellToWorld(cell, 0, this.ghost.group.position);
      cellToWorld(cell, 0, this.xMark.position);
    }
  }

  // ---------------------------------------------------------------------------
  // Camera

  setInsets(top, bottom) {
    this.insets = { top, bottom };
    this.applyViewOffset();
  }

  viewShift() {
    const { h } = this.size;
    const yc = (this.insets.top + h - this.insets.bottom) / 2;
    return h / 2 - yc;
  }

  applyViewOffset() {
    if (!this.size) return;
    const { w, h } = this.size;
    this.camera.setViewOffset(w, h, 0, this.viewShift(), w, h);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /** A scratch camera aimed like the real one would be for a given pose. */
  poseCam(polar, target, d, az = 0) {
    const { w, h } = this.size;
    const cam = this.fitCam || (this.fitCam = new THREE.PerspectiveCamera());
    cam.fov = this.camera.fov;
    cam.aspect = w / h;
    cam.near = 0.1;
    cam.far = 300;
    cam.setViewOffset(w, h, 0, this.viewShift(), w, h);
    cam.updateProjectionMatrix();
    const flat = Math.sin(polar) * d;
    cam.position.set(target.x + Math.sin(az) * flat, target.y + Math.cos(polar) * d, target.z + Math.cos(az) * flat);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    return cam;
  }

  /** Where the board and the things beside it land on screen, and the area of the board's top. */
  boardBounds(polar, target, d, az = 0) {
    const { w, h } = this.size;
    const cam = this.poseCam(polar, target, d, az);
    const ex = BOARD_W / 2 + 0.15;
    const ez = BOARD_D / 2 + 0.15;
    const box = this.layout.box;
    const v = new THREE.Vector3();
    const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, behind: false, area: 0 };
    const top = [];
    const add = (x, y, z, isTop) => {
      v.set(x, y, z).project(cam);
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      b.x0 = Math.min(b.x0, sx);
      b.x1 = Math.max(b.x1, sx);
      b.y0 = Math.min(b.y0, sy);
      b.y1 = Math.max(b.y1, sy);
      if (v.z > 1) b.behind = true;
      if (isTop) top.push([sx, sy]);
    };
    for (const [x, z] of [[-ex, -ez], [ex, -ez], [ex, ez], [-ex, ez]]) {
      add(x, 0.02, z, true);
      add(x, TABLE_Y, z, false);
    }
    for (const [x, z] of [[box.x0, box.z0], [box.x1, box.z0], [box.x1, box.z1], [box.x0, box.z1]]) {
      add(x, TABLE_Y, z, false);
      add(x, TABLE_Y + 0.9, z, false);
    }
    for (let k = 0; k < 4; k++) {
      const [ax, ay] = top[k];
      const [bx, by] = top[(k + 1) % 4];
      b.area += ax * by - bx * ay;
    }
    b.area = Math.abs(b.area) / 2;
    return b;
  }

  /** The space the board may use: below the top bar, above the turn line. */
  fitRegion() {
    const { w, h } = this.size;
    const side = w < 600 ? 6 : 16;
    return { left: side, right: w - side, top: this.insets.top + 4, bottom: h - this.insets.bottom };
  }

  /** The closest camera distance at which everything fits the region. */
  fitDistance(polar, target, az = 0) {
    const r = this.fitRegion();
    const fits = (d) => {
      const b = this.boardBounds(polar, target, d, az);
      return !b.behind && b.x0 >= r.left && b.x1 <= r.right && b.y0 >= r.top && b.y1 <= r.bottom;
    };
    let lo = 4;
    let hi = 140;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  }

  /**
   * The best way to frame the table from `polar` radians off vertical. Perspective makes
   * the near edge wider, so the look-at point slides along the board until the space
   * left above and below is even.
   */
  framing(polar) {
    const r = this.fitRegion();
    const box = this.layout.box;
    const zc = (box.z0 + box.z1) / 2;
    const target = new THREE.Vector3();
    const measure = (z) => {
      target.set(0, 0, z);
      const d = this.fitDistance(polar, target);
      const b = this.boardBounds(polar, target, d);
      return { z, d, b, skew: Math.abs((b.y0 - r.top) - (r.bottom - b.y1)) };
    };
    let pick = null;
    for (let z = zc - 3; z <= zc + 7.01; z += 0.35) {
      const m = measure(z);
      if (!pick || m.skew < pick.skew) pick = m;
    }
    const z0 = pick.z;
    for (let z = z0 - 0.35; z <= z0 + 0.351; z += 0.07) {
      const m = measure(z);
      if (m.skew < pick.skew) pick = m;
    }
    return { polar, d: pick.d, target: new THREE.Vector3(0, 0, pick.z), size: pick.b.area };
  }

  /** A tilted view looks best; a flatter one wins only when it shows the board clearly bigger. */
  bestFraming() {
    let pick = null;
    for (const polar of [0.62, 0.52, 0.43, 0.34]) {
      const f = this.framing(polar);
      if (!pick || f.size > pick.size * 1.1) pick = f;
    }
    return pick;
  }

  /** The piles and supplies go beside the board when there is room, otherwise above it. */
  bestLayout() {
    const keep = this.layout;
    let best = null;
    for (const kind of ['side', 'top']) {
      this.layout = propLayout(kind);
      const f = this.bestFraming();
      if (!best || f.size > best.size * 1.04) best = { ...f, kind };
    }
    this.layout = keep;
    return best;
  }

  viewPose(kind) {
    if (kind === 'top') {
      const target = new THREE.Vector3(0, 0, 0);
      const d = this.fitDistance(0.001, target);
      return { pos: new THREE.Vector3(0, d, 0.01), target };
    }
    const best = this.bestLayout();
    if (best.kind !== this.layout.kind) this.applyLayout(best.kind);
    const { polar, d, target } = best;
    return { pos: new THREE.Vector3(0, Math.cos(polar) * d, target.z + Math.sin(polar) * d), target };
  }

  flyTo(pose, animate = true) {
    if (!animate) {
      this.camera.position.copy(pose.pos);
      this.controls.target.copy(pose.target);
      this.controls.update();
      this.dirty = true;
      return;
    }
    this.fly = { t: 0, fromPos: this.camera.position.clone(), fromTarget: this.controls.target.clone(), toPos: pose.pos, toTarget: pose.target };
  }

  resetView(animate = true) { this.flyTo(this.viewPose('default'), animate); }
  topView() { this.flyTo(this.viewPose('top')); }

  rotateQuarter() {
    // Turn the view a quarter, then step back or in so the turned table still fits.
    const t = this.controls.target.clone();
    const off = this.camera.position.clone().sub(t);
    const polar = Math.acos(clamp(off.y / off.length(), -1, 1));
    const az = Math.atan2(off.x, off.z) + Math.PI / 2;
    t.applyAxisAngle(Y_AXIS, Math.PI / 2);
    t.y = 0;
    const d = this.fitDistance(polar, t, az);
    const flat = Math.sin(polar) * d;
    this.flyTo({ pos: new THREE.Vector3(t.x + Math.sin(az) * flat, Math.cos(polar) * d, t.z + Math.cos(az) * flat), target: t });
  }

  // ---------------------------------------------------------------------------
  // Input

  bindInput() {
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    el.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true });
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e, true));
    el.addEventListener('pointerleave', () => {
      if (this.hoverCard || this.hoverCell >= 0) {
        this.hoverCard = null;
        this.setHoverCell(-1);
        this.layoutCards();
      }
    });
    el.addEventListener('lostpointercapture', (e) => { if (this.drag) this.onUp(e, true); });
  }

  local(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  setNdc(p) {
    this.ndc.set((p.x / this.size.w) * 2 - 1, -(p.y / this.size.h) * 2 + 1);
  }

  pickCard(p) {
    if (!this.cards.size) return null;
    this.setNdc(p);
    this.ray.setFromCamera(this.ndc, this.hudCam);
    const objs = [];
    for (const rec of this.cards.values()) if (rec.group.visible) objs.push(rec.face);
    const hit = this.ray.intersectObjects(objs, false)[0];
    return hit ? hit.object.userData.id : null;
  }

  cellAt(p) {
    this.setNdc(p);
    this.ray.setFromCamera(this.ndc, this.camera);
    const out = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(BASE_Y + CHIP_H / 2)), out)) return -1;
    return worldToCell(out.x, out.z);
  }

  setHoverCell(cell, valid = true) {
    this.hoverCell = cell;
    this.hoverValid = valid;
    if (cell < 0) {
      this.hover.visible = false;
    } else {
      this.spaces[cell].face.add(this.hover);
      this.hover.material.color.set(valid ? 0xfff0c0 : 0xff5a4a);
      this.hover.visible = true;
    }
    this.renderer.domElement.style.cursor = cell >= 0 && valid && !this.drag ? 'pointer' : '';
    this.dirty = true;
  }

  onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const p = this.local(e);
    const id = this.pickCard(p);
    this.down = { x: p.x, y: p.y, t: performance.now() };
    if (id) {
      e.stopImmediatePropagation();
      e.preventDefault();
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.drag = { id, started: false, pointerId: e.pointerId, cell: -1, lx: p.x, ly: p.y, lt: performance.now(), vx: 0, vy: 0 };
    }
  }

  onMove(e) {
    const p = this.local(e);
    const d = this.drag;
    if (!d) {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const over = this.pickCard(p);
      if (over !== this.hoverCard) {
        this.hoverCard = over;
        this.layoutCards();
      }
      const cell = over ? -1 : this.cellAt(p);
      const want = this.activeTargets.has(cell) ? cell : -1;
      if (want !== this.hoverCell) this.setHoverCell(want);
      return;
    }
    if (d.pointerId !== e.pointerId) return;
    // Pointer speed, so the card can sway as it is carried.
    const now = performance.now();
    const ms = Math.max(8, now - d.lt);
    d.vx += ((p.x - d.lx) / ms * 1000 - d.vx) * 0.35;
    d.vy += ((p.y - d.ly) / ms * 1000 - d.vy) * 0.35;
    d.lx = p.x;
    d.ly = p.y;
    d.lt = now;
    if (!d.started) {
      if (Math.hypot(p.x - this.down.x, p.y - this.down.y) < 6) return;
      d.started = true;
      this.hoverCard = null;
      document.body.classList.add('dragging-tile');
      this.updateHighlights();
    }
    this.updateDrag(p);
  }

  updateDrag(p) {
    const d = this.drag;
    const rec = this.cards.get(d.id);
    if (!rec) return;
    const { cw, ch } = this.handLayout;
    const overHand = p.y > this.size.h - this.handAreaPx;
    if (overHand) {
      this.toHud(p.x, p.y, 3, rec.target);
      rec.scaleTarget = this.cardScale * 1.08;
      d.base = 0;
      d.cell = -1;
      this.setHoverCell(-1);
    } else {
      this.toHud(p.x + cw * 0.5, p.y - ch * 0.62, 3, rec.target);
      rec.scaleTarget = this.cardScale * 0.62;
      d.base = -0.12;
      const cell = this.cellAt(p);
      if (cell !== d.cell && cell >= 0 && this.activeTargets.has(cell)) this.spaces[cell].kick = 0.05;
      d.cell = cell;
      if (cell >= 0) this.setHoverCell(cell, this.activeTargets.has(cell));
      else this.setHoverCell(-1);
    }
    this.placeGhost();
    this.dirty = true;
  }

  onUp(e, cancelled = false) {
    const d = this.drag;
    const down = this.down;
    this.down = null;
    if (d && d.pointerId === e.pointerId) {
      this.drag = null;
      document.body.classList.remove('dragging-tile');
      this.setHoverCell(-1);
      const rec = this.cards.get(d.id);
      if (!d.started) {
        if (!cancelled) this.h.onSelect?.(this.state.selected === d.id ? null : d.id);
      } else if (!cancelled && d.cell >= 0) {
        const valid = this.activeTargets.has(d.cell);
        if (valid) {
          this.spaces[d.cell].kick = -0.06;
          this.burst(cellToWorld(d.cell, BASE_Y + 0.25), { colors: ['#ffe7a6', '#ffffff'], n: 18, speed: 1.3, up: 1.6, size: 0.2, life: 0.6 });
        } else if (rec) {
          rec.shake = 1;
        }
        this.h.onDrop?.(d.id, d.cell, valid);
      }
      this.updateHighlights();
      this.layoutCards();
      return;
    }
    if (down && !cancelled) {
      const p = this.local(e);
      if (Math.hypot(p.x - down.x, p.y - down.y) < 6 && performance.now() - down.t < 500) {
        const cell = this.cellAt(p);
        if (cell >= 0) this.h.onCell?.(cell);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Frame loop

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    if (this.size && this.size.w === w && this.size.h === h && !this.paused) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.layoutHud();
    this.applyViewOffset();
    const scale = (h * this.renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.sparks.mat.uniforms.uScale.value = scale;
    this.confetti.mat.uniforms.uScale.value = scale;
    for (const rec of this.cards.values()) rec.group.scale.setScalar(this.cardScale);
    this.layoutCards();
    this.dirty = true;
  }

  stepChip(rec, dt, t) {
    const g = rec.group;
    if (rec.flight) {
      const f = rec.flight;
      f.t = Math.min(1, f.t + dt / f.dur);
      g.position.lerpVectors(f.from, f.to, ease(f.t));
      g.position.y += f.peak * 4 * f.t * (1 - f.t);
      g.rotation.x = Math.PI * 2 * ease(f.t);
      if (f.t >= 1) {
        rec.flight = null;
        g.rotation.x = 0;
        g.position.copy(f.to);
        rec.y = f.to.y;
        rec.vy = 1.7;
        f.done?.();
      }
      return true;
    }
    if (rec.hop >= 0) {
      rec.hop -= dt;
      if (rec.hop < 0) {
        rec.hop = -1;
        rec.vy = 2.6;
      }
    }
    // Chips settle with a little bounce, and lift when picked for removal.
    const target = BASE_Y + rec.lift;
    const acc = (target - rec.y) * 190 - rec.vy * 15;
    rec.vy += acc * dt;
    rec.y += rec.vy * dt;
    if (rec.y < BASE_Y && rec.lift === 0 && rec.vy < 0) {
      rec.y = BASE_Y;
      rec.vy = -rec.vy * 0.3;
    }
    g.position.y = rec.y;
    g.rotation.z = rec.lift ? Math.sin(t / 160) * 0.08 : 0;
    return Math.abs(rec.vy) > 0.002 || Math.abs(rec.y - target) > 0.0005 || rec.lift > 0 || rec.hop >= 0;
  }

  stepCard(rec, dt, t) {
    const g = rec.group;
    if (rec.delay > 0) {
      rec.delay -= dt;
      if (rec.delay > 0) return true;
      g.visible = true;
    }
    const d = this.drag;
    const dragging = d?.started && d.id === rec.id;
    if (dragging) {
      // Lean into the direction of travel, and settle when the pointer rests.
      d.vx *= Math.exp(-6 * dt);
      d.vy *= Math.exp(-6 * dt);
      rec.rotZ = (d.base || 0) - clamp(d.vx * 0.00045, -0.5, 0.5);
      rec.rotX = clamp(d.vy * 0.0003, -0.35, 0.35);
    }
    const a = damp(dragging ? 26 : rec.leave ? 9 : 13, dt);
    const before = g.position.distanceToSquared(rec.target);
    g.position.lerp(rec.target, a);
    rec.rz += (rec.rotZ - rec.rz) * a;
    rec.rx += (rec.rotX - rec.rx) * damp(dragging ? 14 : 9, dt);
    rec.ry += (rec.rotY - rec.ry) * damp(6.5, dt);
    let wobble = 0;
    if (rec.shake > 0) {
      rec.shake = Math.max(0, rec.shake - dt * 2.2);
      wobble = Math.sin(t / 24) * 0.22 * rec.shake;
    }
    g.rotation.set(rec.rx, rec.ry, rec.rz + wobble);
    const sc = g.scale.x + (rec.scaleTarget - g.scale.x) * a;
    g.scale.setScalar(sc);
    return before > 1e-7 || Math.abs(rec.scaleTarget - sc) > 1e-5 || Math.abs(rec.ry - rec.rotY) > 1e-3
      || Math.abs(rec.rx - rec.rotX) > 1e-3 || Math.abs(rec.rz - rec.rotZ) > 1e-4 || rec.shake > 0;
  }

  frame() {
    const t = performance.now();
    const dt = Math.min((t - this.lastT) / 1000, 0.05);
    this.lastT = t;
    if (this.paused) return;
    let moving = false;
    const s = this.state;

    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / 0.9);
      const k = ease(f.t);
      this.camera.position.lerpVectors(f.fromPos, f.toPos, k);
      this.controls.target.lerpVectors(f.fromTarget, f.toTarget, k);
      if (f.t >= 1) this.fly = null;
      moving = true;
    }
    if (this.controls.update(dt)) moving = true;

    for (const rec of this.chips.values()) if (this.stepChip(rec, dt, t)) moving = true;
    if (this.homing.length) {
      for (const rec of this.homing) this.stepChip(rec, dt, t);
      this.homing = this.homing.filter((r) => r.flight);
      moving = true;
    }

    // Board cards rise when they are the space in play, and tilt toward you.
    const off = this.camera.position.clone().sub(this.controls.target);
    const az = Math.atan2(off.x, off.z);
    for (let i = 0; i < CELLS; i++) {
      const sp = this.spaces[i];
      let lift = 0;
      let tilt = 0;
      if (s.board[i] === '.' && !isCorner(i)) {
        if (i === this.ghostCell && this.ghostKind === 'place') {
          lift = 0.24;
          tilt = 0.3;
        } else if (i === this.hoverCell && this.hoverValid && this.activeTargets.has(i)) {
          lift = 0.14;
          tilt = 0.16;
        } else if (this.activeTargets.has(i) && this.activeKind === 'place') {
          lift = 0.03 + Math.sin(t / 260 + i) * 0.012;
        }
      }
      const a = damp(11, dt);
      sp.y += (lift - sp.y) * a;
      sp.rx += (tilt * Math.cos(az) - sp.rx) * a;
      sp.rz += (-tilt * Math.sin(az) - sp.rz) * a;
      sp.kick *= Math.exp(-9 * dt);
      if (Math.abs(sp.kick) < 1e-4) sp.kick = 0;
      const y = SPACE_Y + sp.y + sp.kick;
      if (sp.face.position.y !== y || sp.face.rotation.x !== sp.rx) {
        sp.face.position.y = y;
        sp.face.rotation.set(sp.rx, 0, sp.rz);
        sp.face.castShadow = sp.y > 0.05;
        if (Math.abs(sp.y - lift) > 1e-4 || sp.kick) moving = true;
      }
    }

    // Hand of cards, and cards on their way out of it
    for (const rec of this.cards.values()) if (this.stepCard(rec, dt, t)) moving = true;
    if (this.leavingCards.length) {
      for (const rec of this.leavingCards) {
        this.stepCard(rec, dt, t);
        rec.leave.t += dt;
        if (rec.leave.t >= rec.leave.dur) {
          this.disposeCard(rec);
          if (rec.leave.kind === 'pile') {
            this.pileWait = Math.max(0, this.pileWait - 1);
            if (!this.pileWait) this.updatePile();
            this.pile.updateWorldMatrix(true, false);
            this.burst(this.pile.localToWorld(new THREE.Vector3(0, (this.pileTopY || 0) + 0.02, 0)), { colors: ['#ffffff', '#ffe7a6'], n: 12, speed: 1, up: 1, size: 0.18, life: 0.45 });
          }
        }
      }
      this.leavingCards = this.leavingCards.filter((r) => r.leave.t < r.leave.dur);
      moving = true;
    }

    // A card dropping onto the pile, turning face up as it falls
    if (this.drop) {
      const dr = this.drop;
      dr.t = Math.min(1, dr.t + dt / dr.dur);
      const k = easeOut(dr.t);
      this.dropCard.position.lerpVectors(dr.from, dr.to, k);
      this.dropCard.position.y += Math.sin(dr.t * Math.PI) * 0.6;
      this.dropCard.rotation.set(Math.PI * (1 - k), dr.yaw * k, 0);
      if (dr.t >= 1) this.finishDrop();
      moving = true;
    }

    // Ghost chip and remove mark bob above their space.
    const bob = Math.sin(t / 300) * 0.05;
    if (this.ghost.group.visible) {
      const sp = this.spaces[this.ghostCell];
      this.ghost.group.position.y = SPACE_Y + (sp ? sp.y : 0) + 0.32 + bob;
      this.ghost.group.rotation.y += dt * 0.8;
      moving = true;
    }
    if (this.xMark.visible) {
      this.xMark.position.y = BASE_Y + CHIP_H + 0.62 + bob;
      this.xMark.rotation.y += dt * 1.2;
      moving = true;
    }

    // Pulsing target glows
    if (this.activeTargets.size) {
      const k = 0.72 + Math.sin(t / 260) * 0.28;
      this.hlMats.place.opacity = k;
      this.hlMats.remove.opacity = k;
      moving = true;
    }
    const dimNow = this.dimMat.opacity;
    const dimTo = this.dimTarget || 0;
    if (Math.abs(dimNow - dimTo) > 0.002) {
      this.dimMat.opacity = dimNow + (dimTo - dimNow) * damp(10, dt);
      moving = true;
    }

    if (this.ripples.length) {
      for (const r of this.ripples) {
        r.t += dt;
        const k = r.t / 1.1;
        r.mesh.scale.setScalar(1 + k * 2.4);
        r.mesh.material.opacity = Math.max(0, 0.9 * (1 - k));
        if (k >= 1) {
          r.mesh.removeFromParent();
          r.mesh.material.dispose();
        }
      }
      this.ripples = this.ripples.filter((r) => r.t < 1.1);
      moving = true;
    }

    for (const b of this.bars) {
      if (b.delay > 0) {
        b.delay -= dt;
        if (b.delay <= 0) this.revealBar(b);
        moving = true;
        continue;
      }
      const glow = 0.4 + Math.sin(t / 500) * 0.08;
      if (b.pulse > 0) {
        b.pulse = Math.max(0, b.pulse - dt * 0.5);
        b.glow.scale.set(1 + b.pulse * 2.4, 1, 1 + b.pulse * 2.4);
        b.glow.material.opacity = glow + b.pulse * 0.5;
      } else {
        b.glow.material.opacity = glow;
      }
      moving = true;
    }

    // The supply of whoever is to play glows.
    this.supply.forEach((sp, side) => {
      if (!sp.group.visible) return;
      const on = side === s.turnSide || side === s.winner;
      const glow = on ? 0.5 : 0.14;
      const now = sp.glow.material.opacity;
      if (Math.abs(now - glow) > 0.003) {
        sp.glow.material.opacity = now + (glow - now) * damp(5, dt);
        moving = true;
      }
      sp.ring.material.opacity = on ? 0.95 : 0.45;
    });

    if (this.confettiIn > 0) {
      this.confettiIn -= dt;
      if (this.confettiIn <= 0) this.throwConfetti(s.winner);
      moving = true;
    }
    if (this.stepParticles(this.sparks, dt, t)) moving = true;
    if (this.stepParticles(this.confetti, dt, t)) moving = true;

    if (!moving && !this.dirty) return;
    this.dirty = false;
    const r = this.renderer;
    r.clear();
    r.render(this.scene, this.camera);
    r.clearDepth();
    r.render(this.hud, this.hudCam);
  }

  /** True once every card in the hand has arrived in its place. Used by tests. */
  handSettled() {
    return [...this.cards.values()].every((r) => r.delay <= 0 && r.group.position.distanceTo(r.target) < 0.02 && Math.abs(r.ry - r.rotY) < 0.02)
      && !this.leavingCards.length;
  }

  /** Screen position (px) of a card in the hand, a space on the board, the deck or the pile. Used by tests. */
  screenOf(kind, value) {
    if (kind === 'card') {
      const rec = this.cards.get(value);
      if (!rec) return null;
      const v = rec.group.position.clone().project(this.hudCam);
      return { x: (v.x * 0.5 + 0.5) * this.size.w, y: (-v.y * 0.5 + 0.5) * this.size.h };
    }
    if (kind === 'deck') return this.deckScreen();
    if (kind === 'pile') return this.pileScreen(Math.max(0, this.state.discardCount - 1));
    const v = cellToWorld(value, BASE_Y + CHIP_H / 2).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.size.w, y: (-v.y * 0.5 + 0.5) * this.size.h };
  }
}
