// Loads the published snapshot, keeps the last good copy for offline use.
import { state, save } from './store.js';

const CACHE = 'sat-data';
export const db = { meta: null, history: null, cats: [], sats: [], byId: new Map(), restLoaded: false, offline: false };

async function openCache() { try { return await caches.open(CACHE); } catch { return null; } }
const url = (n) => new URL(`data/${n}.json`, document.baseURI).href;

/** Returns {data, fresh}. Tries the network first when asked to, otherwise the stored copy. */
async function load(name, preferNet) {
  const c = await openCache();
  const cached = async () => { const r = await c?.match(url(name)); return r ? r.json() : null; };
  if (!preferNet) { const j = await cached(); if (j) return { data: j, fresh: false }; }
  try {
    const r = await fetch(url(name), { cache: 'no-cache', signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const copy = r.clone(); const data = await r.json();
    await c?.put(url(name), copy);
    return { data, fresh: true };
  } catch (e) {
    const j = await cached();
    if (j) return { data: j, fresh: false };
    throw e;
  }
}

function add(s) { if (!db.byId.has(s.n)) db.sats.push(s); db.byId.set(s.n, s); }

export async function loadCore() {
  const c = await openCache();
  const before = await (await c?.match(url('meta')))?.json().catch(() => null);
  const { data: meta, fresh } = await load('meta', true);
  db.offline = !fresh;
  const changed = !before || before.generatedAt !== meta.generatedAt;
  const { data: core } = await load('core', fresh && changed);
  db.meta = meta; db.cats = core.cats; db.sats = []; db.byId.clear(); db.restLoaded = false; db.changed = changed && fresh;
  core.sats.forEach(add);
  for (const [n, f] of Object.entries(state.fresh)) {
    const s = db.byId.get(Number(n));
    if (s?.gp && f.gp[0] > s.gp[0]) s.gp = f.gp;
  }
}

/** The other ~15,000 objects, without known radio data. Fetched after the main list. */
export async function loadRest() {
  if (db.restLoaded) return;
  const { data } = await load('rest', db.changed);
  for (const [n, c, ...gp] of data.sats) if (!db.byId.has(n)) add({ n, c, gp });
  db.restLoaded = true;
}

/** Purpose, makers, launch, story and photo of each satellite. Fetched when first needed, then kept for offline use. */
let history = null;
export const loadHistory = () => {
  history ||= load('history', db.changed).then(({ data }) => { db.history = data; }).catch((e) => { history = null; throw e; });
  return history;
};

const KEYS = ['EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];
export const FRESH_MAX = 10;
/** Newer orbits for favourites straight from CelesTrak: at most once per 2 h each, stops at the first error. */
export async function refreshFavourites() {
  const due = state.favs.filter((n) => Date.now() - (state.fresh[n]?.at || 0) > 2 * 3600e3).slice(0, FRESH_MAX);
  let done = 0; let error = null;
  for (const n of due) {
    try {
      const r = await fetch(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${n}&FORMAT=json`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const o = (await r.json())[0];
      const gp = KEYS.map((k) => o[k]); const s = db.byId.get(n);
      if (s && (!s.gp || gp[0] > s.gp[0])) s.gp = gp;
      save({ fresh: { ...state.fresh, [n]: { gp, at: Date.now() } } });
      done++;
    } catch (e) { error = e.message; break; }
  }
  return { due: due.length, done, error };
}
