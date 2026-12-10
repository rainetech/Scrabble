// Quintet in 3D: the card board, chips, lines of five and the hand of cards.
// Renders with its own canvas on the shared stage and reports moves back to the page.
import * as THREE from '../../vendor/three.min.js';
import { N, CELLS, LAYOUT, SIDE_CHARS, isCorner, isWild, isRemove, rankLabel } from './rules.js';
import { SIDE_COLORS } from './look.js';
import { CARD_PX, drawCard, drawSuit, starPath, spaced, inkPair } from './cards.js';

const { OrbitControls, RoundedBoxGeometry, RoomEnvironment } = THREE;

const CHIP_R = 0.37;
const CHIP_H = 0.13;
const BASE_Y = 0.006;
const CARD_W = 0.7;
const CARD_H = 0.98;

// The size of one space in world units. The board takes whichever shape fills the screen
// best: the shorter side of a space is always 1 (room for a chip), the longer side is up
// to MAX_STRETCH, so the board is wide on a laptop and tall on a phone.
const MAX_STRETCH = 1.6;
const cell = { w: 1, d: 1 };
const halfW = () => (N * cell.w) / 2;
const halfD = () => (N * cell.d) / 2;

const cellToWorld = (i, y = 0, out = new THREE.Vector3()) =>
  out.set(((i % N) + 0.5) * cell.w - halfW(), y, (Math.floor(i / N) + 0.5) * cell.d - halfD());

const worldToCell = (x, z) => {
  const c = Math.floor((x + halfW()) / cell.w);
  const r = Math.floor((z + halfD()) / cell.d);
  if (r < 0 || r >= N || c < 0 || c >= N) return -1;
  return r * N + c;
};

const damp = (k, dt) => 1 - Math.exp(-k * dt);
const clamp = THREE.MathUtils.clamp;
export class QuintetScene {
  constructor(container, handlers = {}) {
    this.container = container;
    this.h = handlers; // onSelect(id | null), onDrop(id, cell, valid), onCell(cell)
    this.state = { gameId: null, board: '.'.repeat(CELLS), lines: [], hand: [], selected: null, side: -1, pending: null, last: null };
    this.chips = new Map(); // cell -> chip record
    this.leaving = [];
    this.cards = new Map(); // card id -> card record
    this.bars = [];
    this.texCache = new Map();
    this.insets = { top: 80, bottom: 260 };
    this.lastT = performance.now();
    this.dirty = true;
    this.fly = null;
    this.drag = null;
    this.down = null;
    this.hoverCard = null;
    this.hoverCell = -1;
    this.activeTargets = new Set();
    this.activeKind = 'place';
    this.ripple = null;
    this.paused = false;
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
    scene.environmentIntensity = 0.55;

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.08, minDistance: 5, maxDistance: 50,
      maxPolarAngle: 1.32, screenSpacePanning: false, rotateSpeed: 0.7, panSpeed: 0.9, zoomSpeed: 0.9,
    });
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('change', () => {
      const t = this.controls.target;
      t.x = clamp(t.x, -halfW() - 1, halfW() + 1);
      t.z = clamp(t.z, -halfD() - 1, halfD() + 1);
      t.y = 0;
      this.dirty = true;
    });
    this.controls.addEventListener('start', () => { this.fly = null; });

    scene.add(new THREE.HemisphereLight(0xc8d6ff, 0x20162a, 0.55));
    const key = (this.keyLight = new THREE.DirectionalLight(0xfff0da, 2.3));
    key.position.set(6, 13, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x8fb0ff, 0.6);
    rim.position.set(-9, 6, -7);
    scene.add(rim);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), new THREE.ShadowMaterial({ opacity: 0.38 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.62;
    ground.receiveShadow = true;
    scene.add(ground);

    this.dimMat = new THREE.MeshBasicMaterial({ color: 0x070b16, transparent: true, opacity: 0, depthWrite: false });
    this.buildBoard();

    // Ring under the most recent move, and a ripple when a move arrives.
    const ringGeo = new THREE.RingGeometry(0.43, 0.485, 56);
    this.lastRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.lastRing.rotation.x = -Math.PI / 2;
    this.lastRing.visible = false;
    scene.add(this.lastRing);
    this.rippleMesh = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.47, 56), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.rippleMesh.rotation.x = -Math.PI / 2;
    this.rippleMesh.visible = false;
    scene.add(this.rippleMesh);

    this.buildChipResources();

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

  /**
   * The board itself: frame, gold trim, printed spaces, and the glow and dim overlays for
   * each space. Built for the current space size, and rebuilt when the shape changes.
   */
  buildBoard() {
    const group = (this.boardGroup = new THREE.Group());
    const W = N * cell.w;
    const D = N * cell.d;

    const frame = new THREE.Mesh(
      new RoundedBoxGeometry(W + 0.9, 0.6, D + 0.9, 6, 0.26),
      new THREE.MeshPhysicalMaterial({ color: 0x141b30, roughness: 0.32, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.15 }),
    );
    frame.position.y = -0.3;
    frame.castShadow = true;
    frame.receiveShadow = true;
    group.add(frame);

    const gold = new THREE.MeshStandardMaterial({ color: 0xd6a84e, metalness: 1, roughness: 0.28 });
    const ox = W / 2 + 0.12;
    const oz = D / 2 + 0.12;
    for (const [w, d, x, z] of [[W + 0.31, 0.07, 0, -oz], [W + 0.31, 0.07, 0, oz], [0.07, D + 0.31, -ox, 0], [0.07, D + 0.31, ox, 0]]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), gold);
      bar.position.set(x, 0.005, z);
      group.add(bar);
    }

    const { color, bump, glow } = this.drawBoardTextures();
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({
        map: color, bumpMap: bump, bumpScale: 2, roughness: 0.6, metalness: 0.04,
        emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0.35,
      }),
    );
    surface.rotation.x = -Math.PI / 2;
    surface.position.y = 0.002;
    surface.receiveShadow = true;
    group.add(surface);

    // When a card is chosen, the spaces it cannot use dim and the ones it can use glow.
    const hlTex = this.glowTexture();
    const hlMat = (c, o) => new THREE.MeshBasicMaterial({ map: hlTex, color: c, transparent: true, opacity: o, depthWrite: false });
    this.hlMats = { place: hlMat(0xffb52e, 1), remove: hlMat(0xff5a3c, 1) };
    const hlGeo = new THREE.PlaneGeometry(cell.w + 0.02, cell.d + 0.02);
    const dimGeo = new THREE.PlaneGeometry(cell.w, cell.d);
    this.hl = [];
    this.dim = [];
    for (let i = 0; i < CELLS; i++) {
      const m = new THREE.Mesh(hlGeo, this.hlMats.place);
      m.rotation.x = -Math.PI / 2;
      cellToWorld(i, 0.012, m.position);
      m.visible = false;
      m.renderOrder = 2;
      group.add(m);
      this.hl.push(m);
      const d = new THREE.Mesh(dimGeo, this.dimMat);
      d.rotation.x = -Math.PI / 2;
      cellToWorld(i, 0.008, d.position);
      d.visible = false;
      d.renderOrder = 1;
      group.add(d);
      this.dim.push(d);
    }
    this.hover = new THREE.Mesh(hlGeo, new THREE.MeshBasicMaterial({ map: hlTex, color: 0xfff0c0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.hover.rotation.x = -Math.PI / 2;
    this.hover.visible = false;
    this.hover.renderOrder = 3;
    group.add(this.hover);
    this.hoverCell = -1;
    this.scene.add(group);

    // The shadow covers the whole board, whatever its shape.
    const m = Math.max(W, D) / 2 + 3;
    Object.assign(this.keyLight.shadow.camera, { left: -m, right: m, top: m, bottom: -m });
    this.keyLight.shadow.camera.updateProjectionMatrix();
  }

  disposeBoard() {
    const group = this.boardGroup;
    if (!group) return;
    group.removeFromParent();
    const done = new Set();
    const free = (x) => {
      if (!x || done.has(x)) return;
      done.add(x);
      x.dispose();
    };
    group.traverse((o) => {
      free(o.geometry);
      if (o.material && o.material !== this.dimMat) {
        free(o.material.map);
        free(o.material.bumpMap);
        free(o.material.emissiveMap);
        free(o.material);
      }
    });
    free(this.hlMats.place);
    free(this.hlMats.remove);
    this.boardGroup = null;
  }

  /** Gives the spaces a new size and moves everything on the board to match. */
  setBoardShape(w, d) {
    if (this.boardGroup && Math.abs(cell.w - w) < 1e-3 && Math.abs(cell.d - d) < 1e-3) return;
    cell.w = w;
    cell.d = d;
    this.disposeBoard();
    this.buildBoard();
    for (const [i, rec] of this.chips) cellToWorld(i, rec.group.position.y, rec.group.position);
    for (const rec of this.leaving) rec.group.removeFromParent();
    this.leaving = [];
    for (const b of this.bars) b.group.removeFromParent();
    this.bars = this.state.lines.map((l) => this.makeBar(l, false));
    if (this.state.last && this.state.last.cell >= 0) cellToWorld(this.state.last.cell, 0.012, this.lastRing.position);
    this.updateHighlights();
    this.dirty = true;
  }

  drawBoardTextures() {
    // Colour at full detail; the bump and glow maps only need half.
    const unit = 190; // texture pixels per world unit
    const pw = Math.round(unit * cell.w);
    const ph = Math.round(unit * cell.d);
    const W = N * pw;
    const H = N * ph;
    const mk = (k) => {
      const c = document.createElement('canvas');
      c.width = Math.round(W * k);
      c.height = Math.round(H * k);
      const ctx = c.getContext('2d');
      ctx.scale(k, k);
      return [c, ctx];
    };
    const [cc, g] = mk(1);
    const [bc, b] = mk(0.5);
    const [ec, e] = mk(0.5);
    g.fillStyle = '#0d1324';
    g.fillRect(0, 0, W, H);
    b.fillStyle = '#000';
    b.fillRect(0, 0, W, H);
    e.fillStyle = '#000';
    e.fillRect(0, 0, W, H);
    const pad = 8;
    const round = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };

    for (let i = 0; i < CELLS; i++) {
      const x = (i % N) * pw + pad;
      const y = Math.floor(i / N) * ph + pad;
      const w = pw - pad * 2;
      const h = ph - pad * 2;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const k = Math.min(w, h) / 184; // the art was drawn for a 184 pixel square space
      if (isCorner(i)) {
        const sy = cy - h * 0.07;
        const grad = g.createRadialGradient(cx, sy, 10 * k, cx, cy, Math.max(w, h) * 0.75);
        grad.addColorStop(0, '#2c3b68');
        grad.addColorStop(1, '#111830');
        g.fillStyle = grad;
        round(g, x, y, w, h, 20 * k);
        g.fill();
        g.strokeStyle = 'rgba(230, 184, 92, 0.7)';
        g.lineWidth = 3;
        round(g, x + 10 * k, y + 10 * k, w - 20 * k, h - 20 * k, 14 * k);
        g.stroke();
        g.save();
        g.strokeStyle = 'rgba(230, 184, 92, 0.35)';
        g.lineWidth = 2;
        for (let a = 0; a < 32; a++) {
          const t = (a / 32) * Math.PI * 2;
          g.beginPath();
          g.moveTo(cx + Math.cos(t) * 40 * k, sy + Math.sin(t) * 40 * k);
          g.lineTo(cx + Math.cos(t) * 70 * k, sy + Math.sin(t) * 70 * k);
          g.stroke();
        }
        g.restore();
        const sg = g.createLinearGradient(cx, sy - 54 * k, cx, sy + 54 * k);
        sg.addColorStop(0, '#ffe7a8');
        sg.addColorStop(1, '#c98f2e');
        starPath(g, cx, sy, 54 * k, 20 * k);
        g.fillStyle = sg;
        g.fill();
        starPath(e, cx, sy, 54 * k, 20 * k);
        e.fillStyle = '#a8761f';
        e.fill();
        g.fillStyle = '#e6b85c';
        g.font = `700 ${21 * k}px "DM Sans", system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        spaced(g, 'FREE', cx, cy + h * 0.35, 7 * k);
        b.fillStyle = '#777';
        round(b, x + 2, y + 2, w - 4, h - 4, 20 * k);
        b.fill();
        continue;
      }
      const card = LAYOUT[i];
      const ink = inkPair(card);
      const grad = g.createLinearGradient(x, y, x + w * 0.4, y + h);
      grad.addColorStop(0, '#fffbf3');
      grad.addColorStop(1, '#ece1c8');
      g.fillStyle = grad;
      round(g, x, y, w, h, 20 * k);
      g.fill();
      const fr = g.createLinearGradient(x, y, x, y + h);
      fr.addColorStop(0, 'rgba(226, 182, 96, 0.85)');
      fr.addColorStop(1, 'rgba(160, 112, 40, 0.85)');
      g.strokeStyle = fr;
      g.lineWidth = 3;
      round(g, x + 9 * k, y + 9 * k, w - 18 * k, h - 18 * k, 13 * k);
      g.stroke();
      // Tiny gold diamonds in the corners
      g.fillStyle = 'rgba(196, 150, 66, 0.8)';
      const dm = 20 * k;
      for (const [dx, dy] of [[dm, dm], [w - dm, dm], [dm, h - dm], [w - dm, h - dm]]) {
        g.save();
        g.translate(x + dx, y + dy);
        g.rotate(Math.PI / 4);
        g.fillRect(-4 * k, -4 * k, 8 * k, 8 * k);
        g.restore();
      }
      const label = rankLabel(card);
      g.fillStyle = ink[1];
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `800 ${(label.length > 1 ? 68 : 80) * k}px Fraunces, Georgia, serif`;
      if (w / h > 1.2) {
        // A wide space: rank and suit side by side.
        const gap = Math.min(w * 0.17, h * 0.3);
        g.fillText(label, cx - gap, cy + 3 * k);
        drawSuit(g, card[1], cx + gap, cy, 64 * k, ink);
      } else {
        // A square or tall space: rank above suit.
        const span = Math.min(h, w * 1.35);
        g.fillText(label, cx, cy - span * 0.15);
        drawSuit(g, card[1], cx, cy + span * 0.21, 64 * k, ink);
      }
      b.fillStyle = '#fff';
      round(b, x + 2, y + 2, w - 4, h - 4, 20 * k);
      b.fill();
    }
    const tex = (c, srgb) => {
      const t = new THREE.CanvasTexture(c);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      return t;
    };
    return { color: tex(cc, true), bump: tex(bc, false), glow: tex(ec, true) };
  }

  glowTexture() {
    // Same stroke width on every side of a space, whatever its shape.
    const k = 256 / Math.min(cell.w, cell.d);
    const sw = Math.round(k * cell.w);
    const sh = Math.round(k * cell.d);
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    const g = c.getContext('2d');
    g.shadowColor = '#fff';
    g.shadowBlur = 22;
    g.strokeStyle = '#fff';
    g.lineWidth = 16;
    g.beginPath();
    g.roundRect(22, 22, sw - 44, sh - 44, 30);
    g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,0.10)';
    g.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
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
    this.chipTopGeo = new THREE.CircleGeometry(R - e * 0.9, 56);
    this.chipMats = SIDE_COLORS.map((c) => new THREE.MeshPhysicalMaterial({
      color: c, roughness: 0.34, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.22, sheen: 0.3,
    }));
  }

  chipTopTexture(side, locked) {
    const key = `chip:${side}:${locked}`;
    if (this.texCache.has(key)) return this.texCache.get(key);
    const s = 256;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d');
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
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this.texCache.set(key, t);
    return t;
  }

  makeChip(side, key, ghost = false) {
    const group = new THREE.Group();
    const bodyMat = ghost
      ? new THREE.MeshPhysicalMaterial({ color: SIDE_COLORS[side], roughness: 0.3, transparent: true, opacity: 0.62, depthWrite: false })
      : this.chipMats[side];
    const body = new THREE.Mesh(this.chipGeo, bodyMat);
    const top = new THREE.Mesh(this.chipTopGeo, new THREE.MeshStandardMaterial({
      map: this.chipTopTexture(side, false), roughness: 0.42, metalness: 0.05,
      transparent: ghost, opacity: ghost ? 0.7 : 1, depthWrite: !ghost,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    top.rotation.x = -Math.PI / 2;
    top.position.y = CHIP_H + 0.001;
    body.castShadow = !ghost;
    body.receiveShadow = !ghost;
    group.add(body, top);
    return { group, body, top, side, key, locked: false, y: BASE_Y, vy: 0, lift: 0, spin: 0, leaving: 0 };
  }

  setGhostSide(side) {
    if (this.ghost.side === side) return;
    this.ghost.side = side;
    this.ghost.body.material.color.set(SIDE_COLORS[side]);
    this.ghost.top.material.map = this.chipTopTexture(side, false);
    this.ghost.top.material.needsUpdate = true;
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

    const r = CARD_W * (30 / 360);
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
    this.cardGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.018, bevelEnabled: false, curveSegments: 6 });
    this.cardGeo.translate(0, 0, -0.018);
    this.cardEdge = new THREE.MeshStandardMaterial({ color: 0xe4d8bd, roughness: 0.55 });
    this.cardFaceGeo = new THREE.PlaneGeometry(w, h);
  }

  cardTexture(card, dead) {
    const key = `card:${card}:${dead ? 1 : 0}`;
    if (this.texCache.has(key)) return this.texCache.get(key);
    const [W, H] = CARD_PX;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    drawCard(c.getContext('2d'), card, { dead });
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this.texCache.set(key, t);
    return t;
  }

  makeCard(item) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.cardGeo, this.cardEdge);
    const face = new THREE.Mesh(this.cardFaceGeo, new THREE.MeshStandardMaterial({
      map: this.cardTexture(item.card, item.dead), transparent: true, roughness: 0.62, envMapIntensity: 0.25,
    }));
    face.position.z = 0.002;
    group.add(body, face);
    body.userData.id = item.id;
    face.userData.id = item.id;
    return { group, body, face, id: item.id, card: item.card, dead: item.dead, target: new THREE.Vector3(), rotZ: 0, scaleTarget: 1 };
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
      if (!rec || this.drag?.started && this.drag.id === item.id) return;
      const slot = this.handSlot(k, hand.length);
      const sel = this.state.selected === item.id;
      const lift = sel ? ch * 0.24 : this.hoverCard === item.id ? ch * 0.08 : 0;
      this.toHud(slot.x, slot.y - lift, sel ? 1 : k * 0.02, rec.target);
      rec.rotZ = sel ? 0 : slot.rot;
      rec.scaleTarget = this.cardScale * (sel ? 1.07 : 1);
    });
    this.dirty = true;
  }

  // ---------------------------------------------------------------------------
  // State

  /**
   * gameId, board (first 100 characters used), lines [{s, c}], hand [{id, card, dead, targets}],
   * selected card id, side (whose colour the ghost chip is), pending {cell, kind} or null,
   * last {cell, kind, key} or null.
   */
  setState(next) {
    const prev = this.state;
    this.state = { ...prev, ...next };
    const s = this.state;
    const fresh = prev.gameId !== s.gameId;
    if (fresh) {
      for (const rec of this.chips.values()) rec.group.removeFromParent();
      this.chips.clear();
      for (const rec of this.cards.values()) this.disposeCard(rec);
      this.cards.clear();
      this.ripple = null;
      this.lastKey = null;
      this.linesKey = null;
    }

    // Chips
    const locked = new Set();
    for (const l of s.lines) for (const c of l.c) locked.add(c);
    for (let i = 0; i < CELLS; i++) {
      const side = SIDE_CHARS.indexOf(s.board[i]);
      let rec = this.chips.get(i);
      if (rec && rec.side !== side) {
        rec.leaving = 0.0001;
        this.leaving.push(rec);
        this.chips.delete(i);
        rec = null;
      }
      if (side >= 0 && !rec) {
        rec = this.makeChip(side, i);
        cellToWorld(i, BASE_Y, rec.group.position);
        if (!fresh) {
          rec.y = 2.6;
          rec.vy = 0;
          rec.spin = 1;
        }
        rec.group.position.y = rec.y;
        this.scene.add(rec.group);
        this.chips.set(i, rec);
      }
      if (rec) {
        const isLocked = locked.has(i);
        if (rec.locked !== isLocked) {
          rec.locked = isLocked;
          rec.top.material.map = this.chipTopTexture(rec.side, isLocked);
          rec.top.material.needsUpdate = true;
        }
      }
    }

    // Lines of five
    const lk = JSON.stringify(s.lines);
    if (lk !== this.linesKey) {
      const before = new Set(this.bars.map((b) => b.key));
      for (const b of this.bars) b.group.removeFromParent();
      this.bars = s.lines.map((l) => this.makeBar(l, !fresh && this.linesKey !== null && !before.has(`${l.s}:${l.c.join(',')}`)));
      this.linesKey = lk;
    }

    // Hand
    const ids = new Set(s.hand.map((c) => c.id));
    for (const [id, rec] of [...this.cards]) {
      if (!ids.has(id)) {
        this.disposeCard(rec);
        this.cards.delete(id);
      }
    }
    if (!this.handLayout) this.layoutHud();
    const drawn = !fresh && prev.hand.length > 0; // new cards slide in from the side, a fresh hand rises from below
    s.hand.forEach((item, k) => {
      let rec = this.cards.get(item.id);
      if (!rec) {
        rec = this.makeCard(item);
        const slot = this.handSlot(k, s.hand.length);
        this.toHud(drawn ? this.size.w + this.handLayout.cw : slot.x, drawn ? slot.y - 40 : this.size.h + this.handLayout.ch, 0, rec.group.position);
        rec.group.scale.setScalar(this.cardScale);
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
      cellToWorld(last.cell, 0.012, this.lastRing.position);
      this.lastRing.material.color.set(last.kind === 'remove' ? 0xff6a4d : 0xffd27a);
      this.lastRing.visible = true;
      if (!fresh && this.lastKey !== null && last.key !== this.lastKey) {
        this.ripple = { t: 0, cell: last.cell, color: last.kind === 'remove' ? 0xff6a4d : 0xffd27a };
      }
    } else {
      this.lastRing.visible = false;
    }
    this.lastKey = last ? last.key : '';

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
    const a = cellToWorld(line.c[0], CHIP_H + 0.09);
    const b = cellToWorld(line.c[line.c.length - 1], CHIP_H + 0.09);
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
    this.scene.add(group);
    return { group, core, glow, key: `${line.s}:${line.c.join(',')}`, pulse: celebrate ? 1 : 0 };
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
      const m = this.hl[i];
      m.visible = targets.has(i) && i !== pendingCell;
      m.material = this.hlMats[kind];
      this.dim[i].visible = choosing && !targets.has(i) && i !== pendingCell;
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
    cam.far = 200;
    cam.setViewOffset(w, h, 0, this.viewShift(), w, h);
    cam.updateProjectionMatrix();
    const flat = Math.sin(polar) * d;
    cam.position.set(target.x + Math.sin(az) * flat, target.y + Math.cos(polar) * d, target.z + Math.cos(az) * flat);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    return cam;
  }

  /** Where the board's frame lands on screen for a pose: its bounds and the area of its top. */
  boardBounds(polar, target, d, az = 0) {
    const { w, h } = this.size;
    const cam = this.poseCam(polar, target, d, az);
    const ex = halfW() + 0.45;
    const ez = halfD() + 0.45;
    const v = new THREE.Vector3();
    const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, behind: false, area: 0 };
    const top = [];
    for (const [x, z] of [[-ex, -ez], [ex, -ez], [ex, ez], [-ex, ez]]) {
      for (const y of [0.02, -0.6]) {
        v.set(x, y, z).project(cam);
        const sx = (v.x * 0.5 + 0.5) * w;
        const sy = (-v.y * 0.5 + 0.5) * h;
        b.x0 = Math.min(b.x0, sx);
        b.x1 = Math.max(b.x1, sx);
        b.y0 = Math.min(b.y0, sy);
        b.y1 = Math.max(b.y1, sy);
        if (v.z > 1) b.behind = true;
        if (y > 0) top.push([sx, sy]);
      }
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

  /** The closest camera distance at which the whole board fits the region. */
  fitDistance(polar, target, az = 0) {
    const r = this.fitRegion();
    const fits = (d) => {
      const b = this.boardBounds(polar, target, d, az);
      return !b.behind && b.x0 >= r.left && b.x1 <= r.right && b.y0 >= r.top && b.y1 <= r.bottom;
    };
    let lo = 4;
    let hi = 120;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  }

  /**
   * The best way to frame the board from `polar` radians off vertical. Perspective makes
   * the near edge wider, so the look-at point slides along the board until the space
   * left above and below it is even. Where height is what limits the board, that is also
   * the closest fit; where width does, it simply centres the board.
   */
  framing(polar) {
    const r = this.fitRegion();
    const target = new THREE.Vector3();
    const measure = (z) => {
      target.set(0, 0, z);
      const d = this.fitDistance(polar, target);
      const b = this.boardBounds(polar, target, d);
      return { z, d, b, skew: Math.abs((b.y0 - r.top) - (r.bottom - b.y1)) };
    };
    let pick = null;
    const reach = halfD() * 0.8;
    for (let z = -reach * 0.5; z <= reach + 0.01; z += 0.25) {
      const m = measure(z);
      if (!pick || m.skew < pick.skew) pick = m;
    }
    const z0 = pick.z;
    for (let z = z0 - 0.25; z <= z0 + 0.251; z += 0.05) {
      const m = measure(z);
      if (m.skew < pick.skew) pick = m;
    }
    return { polar, d: pick.d, target: new THREE.Vector3(0, 0, pick.z), size: pick.b.area };
  }

  /** A tilted view looks best; a flatter one wins only when it shows the board clearly bigger. */
  bestFraming() {
    let pick = null;
    for (const polar of [0.6, 0.5, 0.42, 0.34]) {
      const f = this.framing(polar);
      if (!pick || f.size > pick.size * 1.1) pick = f;
    }
    return pick;
  }

  /** Tries each board shape from square to fully stretched and keeps the one shown largest. */
  bestShape() {
    const keep = { ...cell };
    let best = null;
    for (const a of [1, 0.9, 1.12, 0.8, 1.25, 0.7, 1.4, 1 / MAX_STRETCH, MAX_STRETCH]) {
      cell.w = Math.max(1, a);
      cell.d = Math.max(1, 1 / a);
      const f = this.bestFraming();
      if (!best || f.size > best.size * 1.03) best = { ...f, cellW: cell.w, cellD: cell.d };
    }
    cell.w = keep.w;
    cell.d = keep.d;
    return best;
  }

  viewPose(kind) {
    if (kind === 'top') {
      const target = new THREE.Vector3(0, 0, 0);
      const d = this.fitDistance(0.001, target);
      return { pos: new THREE.Vector3(0, d, 0.01), target };
    }
    const best = this.bestShape();
    this.setBoardShape(best.cellW, best.cellD);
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
    // Turn the view a quarter, then step back or in so the turned board still fits.
    const t = this.controls.target.clone();
    const off = this.camera.position.clone().sub(t);
    const polar = Math.acos(clamp(off.y / off.length(), -1, 1));
    const az = Math.atan2(off.x, off.z) + Math.PI / 2;
    t.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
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
    for (const rec of this.cards.values()) objs.push(rec.face);
    const hit = this.ray.intersectObjects(objs, false)[0];
    return hit ? hit.object.userData.id : null;
  }

  cellAt(p) {
    this.setNdc(p);
    this.ray.setFromCamera(this.ndc, this.camera);
    const out = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -CHIP_H / 2), out)) return -1;
    return worldToCell(out.x, out.z);
  }

  setHoverCell(cell, valid = true) {
    this.hoverCell = cell;
    if (cell < 0) {
      this.hover.visible = false;
    } else {
      cellToWorld(cell, 0.014, this.hover.position);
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
      this.drag = { id, started: false, pointerId: e.pointerId, cell: -1 };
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
      rec.rotZ = 0;
      d.cell = -1;
      this.setHoverCell(-1);
    } else {
      this.toHud(p.x + cw * 0.5, p.y - ch * 0.62, 3, rec.target);
      rec.scaleTarget = this.cardScale * 0.62;
      rec.rotZ = -0.12;
      const cell = this.cellAt(p);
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
      if (!d.started) {
        if (!cancelled) this.h.onSelect?.(this.state.selected === d.id ? null : d.id);
      } else if (!cancelled && d.cell >= 0) {
        this.h.onDrop?.(d.id, d.cell, this.activeTargets.has(d.cell));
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
    for (const rec of this.cards.values()) rec.group.scale.setScalar(this.cardScale);
    this.layoutCards();
    this.dirty = true;
  }

  frame() {
    const t = performance.now();
    const dt = Math.min((t - this.lastT) / 1000, 0.05);
    this.lastT = t;
    if (this.paused) return;
    let moving = false;

    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / 0.9);
      const k = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      this.camera.position.lerpVectors(f.fromPos, f.toPos, k);
      this.controls.target.lerpVectors(f.fromTarget, f.toTarget, k);
      if (f.t >= 1) this.fly = null;
      moving = true;
    }
    if (this.controls.update(dt)) moving = true;

    // Chips drop in with a little bounce, and lift when picked for removal.
    for (const rec of this.chips.values()) {
      const target = BASE_Y + rec.lift;
      const acc = (target - rec.y) * 190 - rec.vy * 15;
      rec.vy += acc * dt;
      rec.y += rec.vy * dt;
      if (rec.y < BASE_Y && rec.lift === 0 && rec.vy < 0) {
        rec.y = BASE_Y;
        rec.vy = -rec.vy * 0.25;
      }
      rec.group.position.y = rec.y;
      if (rec.spin > 0) {
        rec.spin = Math.max(0, rec.spin - dt * 1.6);
        rec.group.rotation.y = rec.spin * rec.spin * 6;
      }
      rec.group.rotation.z = rec.lift ? Math.sin(t / 160) * 0.08 : 0;
      if (Math.abs(rec.vy) > 0.002 || Math.abs(rec.y - target) > 0.0005 || rec.spin > 0 || rec.lift) moving = true;
    }
    for (const rec of this.leaving) {
      rec.leaving += dt;
      const k = Math.min(1, rec.leaving / 0.45);
      rec.group.position.y = BASE_Y + k * 1.4;
      rec.group.scale.setScalar(Math.max(0.001, 1 - k));
      rec.group.rotation.y += dt * 8;
      if (k >= 1) rec.group.removeFromParent();
      moving = true;
    }
    this.leaving = this.leaving.filter((r) => r.leaving < 0.45);

    // Hand of cards
    for (const rec of this.cards.values()) {
      const g = rec.group;
      const a = damp(rec === this.cards.get(this.drag?.id) ? 26 : 15, dt);
      const before = g.position.distanceToSquared(rec.target);
      g.position.lerp(rec.target, a);
      g.rotation.z += (rec.rotZ - g.rotation.z) * a;
      const s = g.scale.x + (rec.scaleTarget - g.scale.x) * a;
      g.scale.setScalar(s);
      if (before > 1e-7 || Math.abs(rec.scaleTarget - s) > 1e-5) moving = true;
    }

    // Ghost chip and remove mark bob above their space.
    const bob = Math.sin(t / 300) * 0.05;
    if (this.ghost.group.visible) {
      this.ghost.group.position.y = 0.3 + bob;
      this.ghost.group.rotation.y += dt * 0.8;
      moving = true;
    }
    if (this.xMark.visible) {
      this.xMark.position.y = CHIP_H + 0.62 + bob;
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

    if (this.ripple) {
      const r = this.ripple;
      r.t += dt;
      const k = r.t / 1.3;
      cellToWorld(r.cell, 0.02, this.rippleMesh.position);
      this.rippleMesh.scale.setScalar(1 + k * 2.2);
      this.rippleMesh.material.color.set(r.color);
      this.rippleMesh.material.opacity = Math.max(0, 0.9 * (1 - k));
      this.rippleMesh.visible = true;
      if (k >= 1) {
        this.ripple = null;
        this.rippleMesh.visible = false;
      }
      moving = true;
    }

    for (const b of this.bars) {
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

    if (!moving && !this.dirty) return;
    this.dirty = false;
    const r = this.renderer;
    r.clear();
    r.render(this.scene, this.camera);
    r.clearDepth();
    r.render(this.hud, this.hudCam);
  }

  /** Screen position (px) of a card in the hand or a space on the board. Used by tests. */
  screenOf(kind, value) {
    if (kind === 'card') {
      const rec = this.cards.get(value);
      if (!rec) return null;
      const v = rec.group.position.clone().project(this.hudCam);
      return { x: (v.x * 0.5 + 0.5) * this.size.w, y: (-v.y * 0.5 + 0.5) * this.size.h };
    }
    const v = cellToWorld(value, CHIP_H / 2).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.size.w, y: (-v.y * 0.5 + 0.5) * this.size.h };
  }
}

