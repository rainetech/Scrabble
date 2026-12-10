// 3D board, tiles and rack. Renders with three.js and reports tile moves back to the app.
import * as THREE from '../vendor/three.min.js';
import { SIZE, CELLS, CENTER, PREMIUM, tileValue } from './rules.js';

const { OrbitControls, RoundedBoxGeometry, RoomEnvironment } = THREE;

const TILE = 0.9;
const TILE_H = 0.26;
const TILE_R = 0.075;
const REST_Y = TILE_H / 2 + 0.002;
const LIFT_Y = 0.9;
const HALF = SIZE / 2;

export const PALETTE = {
  frame: 0x151c2f,
  gold: 0xd6a84e,
  ivory: 0xf3ead7,
  ink: '#18203a',
  blankInk: '#c9533c',
  cell: ['#27324f', '#202a45'],
  gap: '#0f1526',
  TW: ['#f0c065', '#b07a22'],
  DW: ['#ee8a6c', '#b84a33'],
  TL: ['#9b84f0', '#5a3fbf'],
  DL: ['#48c2b4', '#1f7a70'],
};

const LABELS = {
  TW: ['3×', 'WORD'],
  DW: ['2×', 'WORD'],
  TL: ['3×', 'LETTER'],
  DL: ['2×', 'LETTER'],
};

const cellToWorld = (i, y = REST_Y, out = new THREE.Vector3()) =>
  out.set((i % SIZE) - HALF + 0.5, y, Math.floor(i / SIZE) - HALF + 0.5);

const worldToCell = (x, z) => {
  const c = Math.floor(x + HALF);
  const r = Math.floor(z + HALF);
  if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return -1;
  return r * SIZE + c;
};

const damp = (k, dt) => 1 - Math.exp(-k * dt);

export class Board3D {
  constructor(container, handlers = {}) {
    this.container = container;
    this.h = handlers; // onPlace(id, cell), onReturn(id, index), onReorder(id, index), onSelect(id)
    this.state = { board: '.'.repeat(CELLS), pending: new Map(), rack: [], last: [], interactive: false };
    this.records = new Map(); // key -> tile record
    this.selected = null;
    this.drag = null;
    this.down = null;
    this.insets = { top: 80, bottom: 70 };
    this.faceCache = new Map();
    this.lastT = performance.now();
    this.dirty = true;
    this.fly = null;
    this.bubble = null;
    this.attract = true;
  }

  async init() {
    try {
      await Promise.all([
        document.fonts.load('700 160px Fraunces'),
        document.fonts.load('700 48px "DM Sans"'),
      ]);
    } catch { /* fonts are a nicety */ }

    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    r.autoClear = false;
    r.setClearColor(0x000000, 0);
    r.domElement.className = 'board-canvas';
    this.container.appendChild(r.domElement);

    const pmrem = new THREE.PMREMGenerator(r);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    this.buildMainScene();
    this.buildHud();
    this.buildBubble();
    this.bindInput();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
    this.resetView(false);
    this.setAttract(true);

    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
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
      enableDamping: true,
      dampingFactor: 0.08,
      minDistance: 7,
      maxDistance: 70,
      maxPolarAngle: 1.32,
      screenSpacePanning: false,
      rotateSpeed: 0.7,
      panSpeed: 0.9,
      zoomSpeed: 0.9,
    });
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('change', () => {
      const t = this.controls.target;
      t.x = THREE.MathUtils.clamp(t.x, -8, 8);
      t.z = THREE.MathUtils.clamp(t.z, -8, 8);
      t.y = 0;
      this.dirty = true;
    });
    this.controls.addEventListener('start', () => { this.fly = null; });

    scene.add(new THREE.HemisphereLight(0xc8d6ff, 0x20162a, 0.55));

    const key = new THREE.DirectionalLight(0xfff0da, 2.3);
    key.position.set(7, 16, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 50 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 3;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x8fb0ff, 0.6);
    rim.position.set(-10, 7, -8);
    scene.add(rim);

    // Ground catches the board's shadow; the page background shows through.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.ShadowMaterial({ opacity: 0.38 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.62;
    ground.receiveShadow = true;
    scene.add(ground);

    // Board body: lacquered slab with a brass inlay.
    const frame = new THREE.Mesh(
      new RoundedBoxGeometry(SIZE + 0.9, 0.6, SIZE + 0.9, 6, 0.26),
      new THREE.MeshPhysicalMaterial({
        color: PALETTE.frame, roughness: 0.32, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.15,
      }),
    );
    frame.position.y = -0.3;
    frame.castShadow = true;
    frame.receiveShadow = true;
    scene.add(frame);

    const gold = new THREE.MeshStandardMaterial({ color: PALETTE.gold, metalness: 1, roughness: 0.28 });
    const trimW = 0.07;
    const trimOff = HALF + 0.12;
    for (const [w, d, x, z] of [
      [SIZE + 0.31, trimW, 0, -trimOff], [SIZE + 0.31, trimW, 0, trimOff],
      [trimW, SIZE + 0.31, -trimOff, 0], [trimW, SIZE + 0.31, trimOff, 0],
    ]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), gold);
      bar.position.set(x, 0.005, z);
      bar.receiveShadow = true;
      scene.add(bar);
    }

    const { color, bump, glow } = this.drawBoardTextures();
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(SIZE, SIZE),
      new THREE.MeshStandardMaterial({
        map: color, bumpMap: bump, bumpScale: 2.2, roughness: 0.62, metalness: 0.05,
        emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0.22,
      }),
    );
    surface.rotation.x = -Math.PI / 2;
    surface.position.y = 0.002;
    surface.receiveShadow = true;
    scene.add(surface);

    // Drop target highlight.
    this.hover = new THREE.Mesh(
      new THREE.PlaneGeometry(0.98, 0.98),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.hover.rotation.x = -Math.PI / 2;
    this.hover.position.y = 0.01;
    this.hover.visible = false;
    scene.add(this.hover);

    // Shared tile resources.
    this.tileGeo = new RoundedBoxGeometry(TILE, TILE_H, TILE, 4, TILE_R);
    this.faceGeo = new THREE.PlaneGeometry(TILE - 0.1, TILE - 0.1);
    const base = { color: PALETTE.ivory, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.22, sheen: 0.3 };
    this.mats = {
      tile: new THREE.MeshPhysicalMaterial(base),
      pending: new THREE.MeshPhysicalMaterial({ ...base, emissive: 0xffb43c, emissiveIntensity: 0.22 }),
      recent: new THREE.MeshPhysicalMaterial({ ...base, emissive: 0x5fe0cf, emissiveIntensity: 0.0 }),
      selected: new THREE.MeshPhysicalMaterial({ ...base, emissive: 0xffc861, emissiveIntensity: 0.35 }),
    };
    this.recentGlow = 0;
  }

  drawBoardTextures() {
    const px = 128;
    const n = SIZE * px;
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = c.height = n;
      return [c, c.getContext('2d')];
    };
    const [cc, g] = mk();
    const [bc, b] = mk();
    const [ec, e] = mk();

    g.fillStyle = PALETTE.gap;
    g.fillRect(0, 0, n, n);
    b.fillStyle = '#000';
    b.fillRect(0, 0, n, n);
    e.fillStyle = '#000';
    e.fillRect(0, 0, n, n);

    const pad = 5;
    const rr = 14;
    const round = (ctx, x, y, w, h, r) => {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
    };

    for (let i = 0; i < CELLS; i++) {
      const x = (i % SIZE) * px + pad;
      const y = Math.floor(i / SIZE) * px + pad;
      const w = px - pad * 2;
      const kind = PREMIUM[i];
      const cols = kind ? PALETTE[kind] : PALETTE.cell;
      const grad = g.createLinearGradient(x, y, x + w, y + w);
      grad.addColorStop(0, cols[0]);
      grad.addColorStop(1, cols[1]);
      g.fillStyle = grad;
      round(g, x, y, w, w, rr);
      g.fill();
      // inner sheen
      const sheen = g.createLinearGradient(x, y, x, y + w);
      sheen.addColorStop(0, 'rgba(255,255,255,0.10)');
      sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
      g.fillStyle = sheen;
      round(g, x, y, w, w, rr);
      g.fill();

      b.fillStyle = '#fff';
      round(b, x + 2, y + 2, w - 4, w - 4, rr);
      b.fill();

      if (kind) {
        e.fillStyle = cols[1];
        round(e, x, y, w, w, rr);
        e.fill();
        const [big, small] = LABELS[kind];
        g.fillStyle = 'rgba(255,255,255,0.95)';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = '700 46px Fraunces, Georgia, serif';
        g.fillText(big, x + w / 2, y + w / 2 - 12);
        g.font = '700 17px "DM Sans", system-ui, sans-serif';
        g.globalAlpha = 0.85;
        g.fillText(small.split('').join(String.fromCharCode(8202)), x + w / 2, y + w / 2 + 26);
        g.globalAlpha = 1;
      }
      if (i === CENTER) {
        const cx = x + w / 2;
        const cy = y + w / 2;
        const star = (ctx, fill) => {
          ctx.beginPath();
          for (let k = 0; k < 16; k++) {
            const ang = (k * Math.PI) / 8 - Math.PI / 2;
            const rad = k % 2 === 0 ? (k % 4 === 0 ? 46 : 26) : 11;
            ctx.lineTo(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad);
          }
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
        };
        star(g, '#e9bd62');
        star(e, '#b9872c');
      }
    }

    const tex = (c, srgb) => {
      const t = new THREE.CanvasTexture(c);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      return t;
    };
    return { color: tex(cc, true), bump: tex(bc, false), glow: tex(ec, true) };
  }

  faceTexture(ch) {
    const key = ch || '?';
    if (this.faceCache.has(key)) return this.faceCache.get(key);
    const s = 256;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d');
    const isBlank = ch === '?' || (ch >= 'a' && ch <= 'z');
    if (ch && ch !== '?') {
      const letter = ch.toUpperCase();
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `700 ${letter === 'W' || letter === 'M' ? 150 : 168}px Fraunces, Georgia, serif`;
      // engraved look: light lip below, ink on top
      g.fillStyle = 'rgba(255,255,255,0.75)';
      g.fillText(letter, s / 2 - 6, s / 2 + 12);
      g.fillStyle = isBlank ? PALETTE.blankInk : PALETTE.ink;
      g.fillText(letter, s / 2 - 6, s / 2 + 8);
      if (!isBlank) {
        g.font = '700 50px "DM Sans", system-ui, sans-serif';
        g.textAlign = 'right';
        g.textBaseline = 'alphabetic';
        g.fillStyle = PALETTE.ink;
        g.globalAlpha = 0.8;
        g.fillText(String(tileValue(letter)), s - 22, s - 20);
      }
    } else {
      // Unassigned blank: a faint ring so it reads as a tile you can use.
      g.strokeStyle = 'rgba(24,32,58,0.18)';
      g.lineWidth = 6;
      g.beginPath();
      g.arc(s / 2, s / 2, 54, 0, Math.PI * 2);
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.faceCache.set(key, t);
    return t;
  }

  makeTile(ch, key) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.tileGeo, this.mats.tile);
    body.castShadow = true;
    body.receiveShadow = true;
    const face = new THREE.Mesh(
      this.faceGeo,
      new THREE.MeshStandardMaterial({
        map: this.faceTexture(ch), transparent: true, roughness: 0.8, envMapIntensity: 0.2,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
    );
    face.rotation.x = -Math.PI / 2;
    face.position.y = TILE_H / 2 + 0.003;
    group.add(body, face);
    body.userData.key = key;
    face.userData.key = key;
    group.userData.key = key;
    return { group, body, face, ch, key, target: new THREE.Vector3(), rotTarget: new THREE.Euler(), scaleTarget: 1, shake: 0 };
  }

  setFace(rec, ch) {
    if (rec.ch === ch) return;
    rec.ch = ch;
    rec.face.material.map = this.faceTexture(ch);
    rec.face.material.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Rack (drawn in its own overlay scene so it stays put while the board moves)

  buildHud() {
    const hud = (this.hud = new THREE.Scene());
    hud.environment = this.envMap;
    hud.environmentIntensity = 0.6;
    this.hudCam = new THREE.PerspectiveCamera(30, 1, 1, 100);
    this.hudCam.position.set(0, 0, 30);
    hud.add(new THREE.HemisphereLight(0xdfe6ff, 0x2a2030, 0.7));
    const l = new THREE.DirectionalLight(0xfff2de, 2.0);
    l.position.set(3, 8, 12);
    hud.add(l);

    this.stand = new THREE.Group();
    const standBody = new THREE.Mesh(
      new RoundedBoxGeometry(1, 1, 1, 4, 0.12),
      new THREE.MeshPhysicalMaterial({ color: PALETTE.frame, roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.2 }),
    );
    const lip = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: PALETTE.gold, metalness: 1, roughness: 0.3 }),
    );
    this.stand.add(standBody, lip);
    this.standBody = standBody;
    this.standLip = lip;
    hud.add(this.stand);
  }

  layoutHud() {
    const { w, h } = this.size;
    const cam = this.hudCam;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const visH = 2 * cam.position.z * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    this.hudK = visH / h; // world units per pixel
    const tilePx = Math.round(THREE.MathUtils.clamp(Math.min(w / 9.2, h / 9), 40, 74));
    const gapPx = Math.round(tilePx * 0.12);
    const rackPx = tilePx * 7 + gapPx * 6;
    const bottomPad = Math.round(tilePx * 0.42) + 6;
    const centerY = h - bottomPad - tilePx / 2;
    this.rackLayout = { tilePx, gapPx, rackPx, centerY, top: centerY - tilePx * 0.95, bottomPad };
    this.rackAreaPx = h - this.rackLayout.top;

    const k = this.hudK;
    const sc = (tilePx * k) / TILE;
    this.hudScale = sc;
    const yW = (h / 2 - centerY) * k;
    this.standBody.scale.set((rackPx + tilePx * 0.7) * k, tilePx * 0.32 * k, tilePx * 0.7 * k);
    this.standBody.position.set(0, yW - tilePx * 0.55 * k, -tilePx * 0.25 * k);
    this.standLip.scale.set((rackPx + tilePx * 0.55) * k, tilePx * 0.04 * k, tilePx * 0.04 * k);
    this.standLip.position.set(0, yW - tilePx * 0.39 * k, tilePx * 0.12 * k);
    document.documentElement.style.setProperty('--rack-h', `${Math.round(this.rackAreaPx)}px`);
    document.documentElement.style.setProperty('--tile-px', `${tilePx}px`);
  }

  rackSlotWorld(index, count, out = new THREE.Vector3()) {
    const { tilePx, gapPx, centerY } = this.rackLayout;
    const { w, h } = this.size;
    const total = count * tilePx + Math.max(0, count - 1) * gapPx;
    const x = w / 2 - total / 2 + tilePx / 2 + index * (tilePx + gapPx);
    return out.set((x - w / 2) * this.hudK, (h / 2 - centerY) * this.hudK, 0);
  }

  rackIndexAt(px, count) {
    const { tilePx, gapPx } = this.rackLayout;
    const total = count * tilePx + Math.max(0, count - 1) * gapPx;
    const left = this.size.w / 2 - total / 2;
    return THREE.MathUtils.clamp(Math.floor((px - left + gapPx / 2) / (tilePx + gapPx)), 0, Math.max(0, count - 1));
  }

  // ---------------------------------------------------------------------------
  // State

  /**
   * board: 225 char string, pending: Map(cell -> {id, ch}), rack: [{id, letter}],
   * last: cells of the most recent move, interactive: whether tiles can be moved.
   */
  setState(next) {
    const prevBoard = this.state.board;
    this.state = { ...this.state, ...next };
    const s = this.state;
    const seen = new Set();

    // Tiles that were pending on a cell hand their position to the board tile that replaces them.
    const pendingAt = new Map();
    for (const rec of this.records.values()) if (rec.where === 'pending') pendingAt.set(rec.cell, rec);

    // Board tiles
    for (let i = 0; i < CELLS; i++) {
      const ch = s.board[i];
      if (ch === '.') continue;
      const key = `b${i}`;
      seen.add(key);
      let rec = this.records.get(key);
      if (!rec) {
        rec = this.makeTile(ch, key);
        rec.where = 'board';
        rec.cell = i;
        cellToWorld(i, REST_Y, rec.target);
        const fresh = prevBoard && prevBoard[i] === '.';
        const order = s.last.indexOf(i);
        rec.group.position.copy(rec.target);
        const handoff = pendingAt.get(i);
        if (handoff && !s.pending.has(i)) {
          rec.group.position.copy(handoff.group.position);
        } else if (fresh) {
          rec.group.position.y += 3 + Math.max(0, order) * 0.6;
          rec.group.rotation.set(0.4, 0.3, -0.2);
        }
        this.scene.add(rec.group);
        this.records.set(key, rec);
      } else {
        this.setFace(rec, ch);
      }
      rec.body.material = s.last.includes(i) ? this.mats.recent : this.mats.tile;
      rec.rotTarget.set(0, 0, 0);
    }
    if (s.last.length && s.lastKey !== this._lastKey) {
      this._lastKey = s.lastKey;
      this.recentGlow = 1;
    }

    // Pending tiles (this turn, on the board)
    for (const [cell, p] of s.pending) {
      const key = p.id;
      seen.add(key);
      let rec = this.records.get(key);
      if (rec && rec.where !== 'pending') {
        this.disposeRecord(rec);
        rec = null;
      }
      if (!rec) {
        rec = this.makeTile(p.ch, key);
        rec.where = 'pending';
        cellToWorld(cell, LIFT_Y, rec.group.position);
        this.scene.add(rec.group);
        this.records.set(key, rec);
      }
      const start = this.dropMain?.get(key);
      if (start) rec.group.position.copy(start);
      this.setFace(rec, p.ch);
      rec.cell = cell;
      cellToWorld(cell, REST_Y + 0.03, rec.target);
      rec.rotTarget.set(0, 0, 0);
      rec.body.material = this.mats.pending;
      rec.group.visible = !(this.drag && this.drag.id === key && this.drag.started);
    }

    // Rack tiles (not on the board)
    const inRack = s.rack.filter((t) => ![...s.pending.values()].some((p) => p.id === t.id));
    inRack.forEach((t, k) => {
      const key = t.id;
      seen.add(key);
      let rec = this.records.get(key);
      if (rec && rec.where !== 'rack') {
        this.disposeRecord(rec);
        rec = null;
      }
      if (!rec) {
        rec = this.makeTile(t.letter, key);
        rec.where = 'rack';
        this.rackSlotWorld(k, inRack.length, rec.group.position);
        rec.group.position.y -= 1.5 * this.hudScale;
        rec.group.scale.setScalar(this.hudScale * 0.6);
        rec.group.rotation.set(Math.PI / 2 - 0.32, 0, 0);
        this.hud.add(rec.group);
        this.records.set(key, rec);
      }
      const start = this.dropHud?.get(key);
      if (start) {
        rec.group.position.copy(start);
        rec.group.scale.setScalar(this.hudScale * 1.08);
      }
      this.setFace(rec, t.letter);
      rec.slot = k;
      rec.group.visible = !(this.drag && this.drag.id === key && this.drag.started);
    });
    this.rackCount = inRack.length;
    this.rackOrder = inRack.map((t) => t.id);
    if (this.selected && !inRack.some((t) => t.id === this.selected)) this.selected = null;
    this.layoutRackTargets();

    for (const [key, rec] of [...this.records]) {
      if (!seen.has(key)) this.disposeRecord(rec);
    }
    this.dropMain = null;
    this.dropHud = null;
    this.dirty = true;
  }

  visibleRackIds() {
    const d = this.drag;
    return (this.rackOrder || []).filter((id) => !(d && d.started && d.id === id));
  }

  layoutRackTargets(gapIndex = -1) {
    let k = 0;
    const ids = this.visibleRackIds();
    const count = ids.length + (gapIndex >= 0 ? 1 : 0);
    for (const id of ids) {
      const rec = this.records.get(id);
      if (!rec) continue;
      if (k === gapIndex) k++;
      this.rackSlotWorld(k, count, rec.target);
      const sel = this.selected === id;
      if (sel) rec.target.y += this.rackLayout.tilePx * 0.28 * this.hudK;
      rec.scaleTarget = this.hudScale * (sel ? 1.06 : 1);
      rec.rotTarget.set(Math.PI / 2 - (sel ? 0.12 : 0.32), 0, 0);
      rec.body.material = sel ? this.mats.selected : this.mats.tile;
      k++;
    }
    this.dirty = true;
  }

  disposeRecord(rec) {
    rec.group.removeFromParent();
    rec.face.material.dispose();
    this.records.delete(rec.key);
  }

  shake(ids) {
    for (const id of ids) {
      const rec = this.records.get(id);
      if (rec) rec.shake = 1;
    }
    this.dirty = true;
  }

  // ---------------------------------------------------------------------------
  // Camera

  setInsets(top, bottom) {
    this.insets = { top, bottom };
    this.applyViewOffset();
  }

  applyViewOffset() {
    if (!this.size) return;
    const { w, h } = this.size;
    const bottom = this.attract ? 0 : this.insets.bottom + (this.rackAreaPx || 0);
    const top = this.attract ? 0 : this.insets.top;
    const yc = (top + h - bottom) / 2;
    this.camera.setViewOffset(w, h, 0, h / 2 - yc, w, h);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  fitDistance() {
    const { w, h } = this.size;
    const usableH = Math.max(200, h - (this.attract ? 0 : this.insets.top + this.insets.bottom + (this.rackAreaPx || 0)));
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * (w / h));
    const need = SIZE / 2 + 1.1;
    const dV = need / Math.tan(vFov / 2) * (h / usableH) * 0.84;
    const dH = need / Math.tan(hFov / 2) * 1.08;
    return THREE.MathUtils.clamp(Math.max(dV, dH), 12, 64);
  }

  viewPose(kind) {
    const d = this.fitDistance();
    if (kind === 'top') return { pos: new THREE.Vector3(0, d * 1.02, 0.01), target: new THREE.Vector3(0, 0, 0) };
    const polar = 0.68;
    return {
      pos: new THREE.Vector3(0, Math.cos(polar) * d, Math.sin(polar) * d),
      target: new THREE.Vector3(0, 0, 0.3),
    };
  }

  flyTo(pose, animate = true) {
    if (!animate) {
      this.camera.position.copy(pose.pos);
      this.controls.target.copy(pose.target);
      this.controls.update();
      this.dirty = true;
      return;
    }
    this.fly = {
      t: 0,
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: pose.pos,
      toTarget: pose.target,
    };
  }

  resetView(animate = true) { this.flyTo(this.viewPose('default'), animate); }
  topView() { this.flyTo(this.viewPose('top')); }

  rotateQuarter() {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    this.flyTo({ pos: t.clone().add(off), target: t.clone() });
  }

  /** Hides the canvas and stops drawing, while another game's scene has the stage. */
  setVisible(on) {
    this.paused = !on;
    this.renderer.domElement.style.display = on ? '' : 'none';
    if (!on) this.bubbleEl.hidden = true;
    this.dirty = true;
  }

  setAttract(on) {
    this.attract = on;
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 0.5;
    this.controls.enabled = !on;
    this.stand.visible = !on;
    this.applyViewOffset();
    if (on) {
      const d = this.fitDistance() * 1.32;
      this.flyTo({ pos: new THREE.Vector3(d * 0.55, d * 0.62, d * 0.55), target: new THREE.Vector3(0, -0.5, 0) }, false);
    } else {
      this.resetView(true);
    }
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
    el.addEventListener('lostpointercapture', (e) => { if (this.drag) this.onUp(e, true); });
  }

  local(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  setNdc(p) {
    this.ndc.set((p.x / this.size.w) * 2 - 1, -(p.y / this.size.h) * 2 + 1);
  }

  pickHud(p) {
    this.setNdc(p);
    this.ray.setFromCamera(this.ndc, this.hudCam);
    const objs = [];
    for (const rec of this.records.values()) if (rec.where === 'rack') objs.push(rec.body);
    const hit = this.ray.intersectObjects(objs, false)[0];
    return hit ? hit.object.userData.key : null;
  }

  pickPending(p) {
    this.setNdc(p);
    this.ray.setFromCamera(this.ndc, this.camera);
    const objs = [];
    for (const rec of this.records.values()) if (rec.where === 'pending') objs.push(rec.body, rec.face);
    const hit = this.ray.intersectObjects(objs, false)[0];
    return hit ? hit.object.userData.key : null;
  }

  planePoint(p, y) {
    this.setNdc(p);
    this.ray.setFromCamera(this.ndc, this.camera);
    const out = new THREE.Vector3();
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), out) ? out : null;
  }

  onDown(e) {
    if (this.attract || !this.state.interactive) return;
    if (e.button !== undefined && e.button !== 0) return;
    const p = this.local(e);
    let id = this.pickHud(p);
    let from = 'rack';
    if (!id) {
      id = this.pickPending(p);
      from = 'pending';
    }
    this.down = { x: p.x, y: p.y, t: performance.now(), id, from, pointerId: e.pointerId };
    if (id) {
      e.stopImmediatePropagation();
      e.preventDefault();
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.drag = { id, from, started: false, pointerId: e.pointerId };
    }
  }

  onMove(e) {
    const p = this.local(e);
    const d = this.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.started) {
      if (Math.hypot(p.x - this.down.x, p.y - this.down.y) < 6) return;
      this.startDrag(d);
    }
    this.updateDrag(p);
  }

  startDrag(d) {
    d.started = true;
    const rec = this.records.get(d.id);
    if (!rec) return;
    rec.group.visible = false;
    d.ch = rec.ch;
    this.selected = null;
    d.ghost = this.makeTile(rec.ch, `ghost`);
    d.ghost.group.position.copy(rec.group.position);
    d.fresh = rec.where !== 'pending';
    d.freshHud = rec.where !== 'rack';
    this.scene.add(d.ghost.group);
    d.hudGhost = this.makeTile(rec.ch, `hudghost`);
    d.hudGhost.group.scale.setScalar(this.hudScale * 1.08);
    d.hudGhost.group.rotation.set(Math.PI / 2 - 0.12, 0, 0);
    if (rec.where === 'rack') d.hudGhost.group.position.copy(rec.group.position);
    this.hud.add(d.hudGhost.group);
    document.body.classList.add('dragging-tile');
    this.layoutRackTargets();
  }

  updateDrag(p) {
    const d = this.drag;
    if (!d.ghost) return;
    const overRack = p.y > this.size.h - this.rackAreaPx;
    d.overRack = overRack;
    d.ghost.group.visible = !overRack;
    d.hudGhost.group.visible = overRack;
    if (overRack) {
      this.hover.visible = false;
      d.cell = -1;
      const x = (p.x - this.size.w / 2) * this.hudK;
      const y = (this.size.h / 2 - p.y) * this.hudK;
      d.hudGhost.target.set(x, y, 2);
      d.hudGhost.rotTarget.set(Math.PI / 2 - 0.12, 0, 0);
      d.hudGhost.scaleTarget = this.hudScale * 1.08;
      d.gap = this.rackIndexAt(p.x, this.visibleRackIds().length + 1);
      if (d.freshHud) { d.hudGhost.group.position.copy(d.hudGhost.target); d.freshHud = false; }
      this.layoutRackTargets(d.gap);
    } else {
      if (d.gap !== undefined) { d.gap = undefined; this.layoutRackTargets(); }
      const pt = this.planePoint(p, LIFT_Y);
      if (!pt) return;
      d.ghost.target.copy(pt);
      if (d.fresh) { d.ghost.group.position.copy(pt); d.fresh = false; }
      const prev = d.ghost.group.position;
      d.ghost.rotTarget.set(THREE.MathUtils.clamp((pt.z - prev.z) * 0.6, -0.5, 0.5), 0, THREE.MathUtils.clamp(-(pt.x - prev.x) * 0.6, -0.5, 0.5));
      const ground = this.planePoint(p, REST_Y) || pt;
      const cell = worldToCell(ground.x, ground.z);
      d.cell = cell;
      if (cell >= 0) {
        const free = this.cellFree(cell, d.id);
        cellToWorld(cell, 0.012, this.hover.position);
        this.hover.material.color.set(free ? 0xffd27a : 0xff5a4a);
        this.hover.visible = true;
      } else {
        this.hover.visible = false;
      }
    }
    this.dirty = true;
  }

  cellFree(cell, exceptId) {
    if (this.state.board[cell] !== '.') return false;
    const p = this.state.pending.get(cell);
    return !p || p.id === exceptId;
  }

  onUp(e, cancelled = false) {
    const d = this.drag;
    const down = this.down;
    this.down = null;
    if (d && d.pointerId === e.pointerId) {
      this.drag = null;
      document.body.classList.remove('dragging-tile');
      this.hover.visible = false;
      if (!d.started) {
        // A tap on a tile.
        if (d.from === 'rack') {
          this.selected = this.selected === d.id ? null : d.id;
          this.layoutRackTargets();
          this.h.onSelect?.(this.selected);
        } else {
          this.h.onReturn?.(d.id, -1);
        }
        return;
      }
      const ghostPos = d.ghost.group.position.clone();
      const hudPos = d.hudGhost.group.position.clone();
      d.ghost.group.removeFromParent();
      d.hudGhost.group.removeFromParent();
      const rec = this.records.get(d.id);
      if (rec) rec.group.visible = true;
      if (cancelled) { this.layoutRackTargets(); return; }
      if (d.overRack) {
        this.dropHud = new Map([[d.id, hudPos]]);
        if (d.from === 'rack') this.h.onReorder?.(d.id, d.gap ?? 0);
        else this.h.onReturn?.(d.id, d.gap ?? -1);
      } else if (d.cell >= 0 && this.cellFree(d.cell, d.id)) {
        this.dropMain = new Map([[d.id, ghostPos]]);
        this.h.onPlace?.(d.id, d.cell);
      } else if (d.from === 'pending') {
        this.h.onReturn?.(d.id, -1);
      }
      this.layoutRackTargets();
      return;
    }
    // Tap on the board (no drag) places the selected rack tile.
    if (down && !cancelled && !this.attract && this.state.interactive) {
      const p = this.local(e);
      const moved = Math.hypot(p.x - down.x, p.y - down.y);
      if (moved < 6 && performance.now() - down.t < 500 && this.selected) {
        const pt = this.planePoint(p, REST_Y);
        const cell = pt ? worldToCell(pt.x, pt.z) : -1;
        if (cell >= 0 && this.cellFree(cell, null)) {
          const id = this.selected;
          this.selected = null;
          this.h.onPlace?.(id, cell);
        }
      }
    }
  }

  clearSelection() {
    this.selected = null;
    this.layoutRackTargets();
  }

  // ---------------------------------------------------------------------------
  // Score bubble that follows the tiles being placed

  buildBubble() {
    const b = document.createElement('div');
    b.className = 'score-bubble';
    b.hidden = true;
    this.container.appendChild(b);
    this.bubbleEl = b;
  }

  setBubble(text, tone = 'ok') {
    this.bubble = text ? { text, tone } : null;
    const el = this.bubbleEl;
    if (!text) { el.hidden = true; return; }
    el.hidden = false;
    el.textContent = text;
    el.dataset.tone = tone;
    this.dirty = true;
  }

  positionBubble() {
    if (!this.bubble || this.state.pending.size === 0) { this.bubbleEl.hidden = true; return; }
    let best = null;
    for (const cell of this.state.pending.keys()) {
      if (best === null || cell % SIZE > best % SIZE || (cell % SIZE === best % SIZE && cell < best)) best = cell;
    }
    const v = cellToWorld(best, TILE_H + 0.05);
    v.x += 0.42;
    v.z -= 0.42;
    v.project(this.camera);
    const x = (v.x * 0.5 + 0.5) * this.size.w;
    const y = (-v.y * 0.5 + 0.5) * this.size.h;
    this.bubbleEl.hidden = false;
    this.bubbleEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-20%, -100%)`;
  }

  // ---------------------------------------------------------------------------
  // Frame loop

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.layoutHud();
    this.applyViewOffset();
    if (this.rackOrder) {
      for (const id of this.rackOrder) {
        const rec = this.records.get(id);
        if (rec) rec.group.scale.setScalar(this.hudScale);
      }
      this.layoutRackTargets();
    }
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
    if (this.attract) moving = true;

    const step = (rec, k = 16) => {
      const g = rec.group;
      const a = damp(k, dt);
      const before = g.position.distanceToSquared(rec.target);
      g.position.lerp(rec.target, a);
      g.rotation.x += (rec.rotTarget.x - g.rotation.x) * a;
      g.rotation.y += (rec.rotTarget.y - g.rotation.y) * a;
      g.rotation.z += (rec.rotTarget.z - g.rotation.z) * a;
      const s = g.scale.x + (rec.scaleTarget - g.scale.x) * a;
      g.scale.setScalar(s);
      if (rec.shake > 0) {
        rec.shake = Math.max(0, rec.shake - dt * 2.2);
        g.position.x += Math.sin(rec.shake * 40) * 0.05 * rec.shake * (rec.where === 'rack' ? this.hudScale : 1);
        moving = true;
      }
      if (before > 1e-7 || Math.abs(rec.scaleTarget - s) > 1e-4) moving = true;
    };

    for (const rec of this.records.values()) {
      if (rec.where !== 'rack') rec.scaleTarget = 1;
      step(rec, rec.where === 'board' ? 9 : 16);
    }
    if (this.drag?.ghost) {
      step(this.drag.ghost, 24);
      step(this.drag.hudGhost, 26);
      moving = true;
    }
    if (this.recentGlow > 0) {
      this.recentGlow = Math.max(0, this.recentGlow - dt * 0.35);
      this.mats.recent.emissiveIntensity = 0.12 + 0.28 * this.recentGlow;
      moving = true;
    }
    const pulse = 0.18 + Math.sin(performance.now() / 380) * 0.06;
    if (this.state.pending.size) {
      this.mats.pending.emissiveIntensity = pulse;
      moving = true;
    }

    if (!moving && !this.dirty) return;
    this.dirty = false;
    const r = this.renderer;
    r.clear();
    r.render(this.scene, this.camera);
    if (!this.attract) {
      r.clearDepth();
      r.render(this.hud, this.hudCam);
    }
    this.positionBubble();
  }

  /** Screen position (px) of a rack slot or board cell. Used by tests and the tutorial. */
  screenOf(kind, value) {
    if (kind === 'rack') {
      const rec = this.records.get(value);
      if (!rec) return null;
      const v = rec.group.position.clone().project(this.hudCam);
      return { x: (v.x * 0.5 + 0.5) * this.size.w, y: (-v.y * 0.5 + 0.5) * this.size.h };
    }
    const v = cellToWorld(value, REST_Y).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.size.w, y: (-v.y * 0.5 + 0.5) * this.size.h };
  }
}
