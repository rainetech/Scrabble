// Game storage. FirebaseStore syncs games live between players; LocalStore keeps them in this
// browser (used until Firebase is configured, and for pass-and-play on one device).
import { normalizeAny as normalizeGame } from './games.js';
import { firebaseConfig, DB_ROOT } from './config.js';

const FIREBASE_VERSION = '13.4.0';
const clone = (o) => JSON.parse(JSON.stringify(o));

export async function createStore() {
  const params = new URLSearchParams(location.search);
  const emulator = params.get('emulator');
  // ?local forces single-device pass-and-play, even when Firebase is set up.
  if (!params.has('local') && (firebaseConfig.databaseURL || emulator)) {
    const s = new FirebaseStore();
    await s.init(emulator);
    return s;
  }
  return new LocalStore();
}

class FirebaseStore {
  kind = 'firebase';

  async init(emulator) {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
    const [appMod, dbMod] = await Promise.all([
      import(`${base}/firebase-app.js`),
      import(`${base}/firebase-database.js`),
    ]);
    const cfg = emulator
      ? { projectId: 'demo-tessera', databaseURL: `http://${emulator}?ns=demo-tessera` }
      : firebaseConfig;
    this.app = appMod.initializeApp(cfg);
    this.db = dbMod.getDatabase(this.app);
    if (emulator) {
      const [host, port] = emulator.split(':');
      dbMod.connectDatabaseEmulator(this.db, host, Number(port));
    }
    this.m = dbMod;
  }

  path(id) {
    return id ? `${DB_ROOT}/games/${id}` : `${DB_ROOT}/games`;
  }

  watchConnection(cb) {
    const { ref, onValue } = this.m;
    return onValue(ref(this.db, '.info/connected'), (snap) => cb(!!snap.val()));
  }

  watchLobby(cb) {
    const { ref, query, orderByChild, limitToLast, onValue } = this.m;
    const q = query(ref(this.db, this.path()), orderByChild('updatedAt'), limitToLast(40));
    return onValue(
      q,
      (snap) => {
        const list = [];
        snap.forEach((child) => { list.push(normalizeGame(child.val())); });
        cb(list.reverse());
      },
      (err) => cb(null, err),
    );
  }

  watchGame(id, cb) {
    const { ref, onValue } = this.m;
    return onValue(
      ref(this.db, this.path(id)),
      (snap) => cb(snap.exists() ? normalizeGame(snap.val()) : null),
      (err) => cb(null, err),
    );
  }

  async create(game) {
    const { ref, set } = this.m;
    await set(ref(this.db, this.path(game.id)), clone(game));
  }

  /** Runs fn(game) atomically against the latest copy. fn may throw to cancel. */
  async update(id, fn) {
    const { ref, runTransaction } = this.m;
    let error = null;
    let result;
    const res = await runTransaction(
      ref(this.db, this.path(id)),
      (current) => {
        error = null;
        if (current === null) return null; // not loaded yet; Firebase retries with the real value
        const g = normalizeGame(clone(current));
        try {
          result = fn(g);
        } catch (e) {
          error = e;
          return undefined; // abort
        }
        return clone(g);
      },
      { applyLocally: false },
    );
    if (error) throw error;
    if (!res.committed || !res.snapshot.exists()) throw new Error('That game no longer exists.');
    return { game: normalizeGame(res.snapshot.val()), result };
  }

  async remove(id) {
    const { ref, remove } = this.m;
    await remove(ref(this.db, this.path(id)));
  }
}

const LOCAL_KEY = 'tessera.local.games.v1';

class LocalStore {
  kind = 'local';

  constructor() {
    this.listeners = new Set();
    window.addEventListener('storage', (e) => {
      if (e.key === LOCAL_KEY) this.emit();
    });
  }

  read() {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
    } catch {
      return {};
    }
  }

  write(map) {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(map));
    this.emit();
  }

  emit() {
    queueMicrotask(() => this.listeners.forEach((fn) => fn()));
  }

  listen(fn) {
    this.listeners.add(fn);
    queueMicrotask(fn);
    return () => this.listeners.delete(fn);
  }

  watchConnection(cb) {
    cb(true);
    return () => {};
  }

  watchLobby(cb) {
    return this.listen(() => {
      const list = Object.values(this.read()).map((g) => normalizeGame(g));
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      cb(list.slice(0, 40));
    });
  }

  watchGame(id, cb) {
    return this.listen(() => {
      const g = this.read()[id];
      cb(g ? normalizeGame(clone(g)) : null);
    });
  }

  async create(game) {
    const map = this.read();
    map[game.id] = clone(game);
    this.write(map);
  }

  async update(id, fn) {
    const map = this.read();
    if (!map[id]) throw new Error('That game no longer exists.');
    const g = normalizeGame(clone(map[id]));
    const result = fn(g);
    map[id] = clone(g);
    this.write(map);
    return { game: g, result };
  }

  async remove(id) {
    const map = this.read();
    delete map[id];
    this.write(map);
  }
}
