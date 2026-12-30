// Builds site/data/{meta,core,rest}.json from CelesTrak (OMM/JSON) and SatNOGS DB.
//
//   node tools/fetch-data.mjs [--prev https://user.github.io/repo/]
//   node tools/fetch-data.mjs --from <dir>   build from files already downloaded:
//                                            <group>.json, satellites.json, transmitters.json
//
// If a source fails, or was fetched too recently, its part is taken from the previous
// snapshot (the live site given with --prev, or else the files already in site/data).
import fs from 'node:fs/promises';

const OUT = new URL('../site/data/', import.meta.url);
const UA = 'sat-schedule-snapshot/1.0';
const CT = 'https://celestrak.org/NORAD/elements/gp.php';
const SN = 'https://db.satnogs.org/api';
// Published by CelesTrak every 2 h; SatNOGS changes slowly. Never ask more often than this.
const MIN_AGE_H = { gp: 2, tx: 12 };
// CelesTrak groups used as categories. 'active' and 'satnogs' supply the orbits.
export const CATS = ['stations', 'weather', 'amateur', 'cubesat', 'resource', 'science', 'education', 'engineering', 'geodetic', 'gnss', 'geo'];
const GP_KEYS = ['EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const FROM = arg('--from');

async function getLocal(name) {
  try { return JSON.parse(await fs.readFile(`${FROM}/${name}.json`, 'utf8')); } catch (e) {
    if (!CATS.includes(name)) throw e;
    console.warn(`${name}: no local file, category left empty`);
    return [];
  }
}

const group = (g) => (FROM ? getLocal(g) : getJson(`${CT}?GROUP=${g}&FORMAT=json`));
const satnogs = (n) => (FROM ? getLocal(n) : getJson(`${SN}/${n}/?format=json`));

async function getJson(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  const text = await r.text();
  try { return JSON.parse(text); } catch { throw new Error(`${url} -> not JSON: ${text.slice(0, 120)}`); }
}

async function loadPrevious(base) {
  const read = async (get) => {
    const [meta, core, rest] = await Promise.all(['meta', 'core', 'rest'].map((n) => get(`${n}.json`)));
    return { meta, core, rest };
  };
  const all = [];
  if (base) {
    try { all.push(await read((n) => getJson(new URL(`data/${n}`, base).href))); } catch (e) { console.warn('No previous live snapshot:', e.message); }
  }
  try { all.push(await read(async (n) => JSON.parse(await fs.readFile(new URL(n, OUT), 'utf8')))); } catch { /* first run */ }
  return all.sort((a, b) => b.meta.generatedAt.localeCompare(a.meta.generatedAt))[0] || null;
}

// --- orbits -------------------------------------------------------------
async function fetchOrbits() {
  const gp = new Map();
  const add = (o) => gp.set(o.NORAD_CAT_ID, { name: o.OBJECT_NAME, gp: GP_KEYS.map((k) => o[k]), cat: [] });
  // One request at a time; the first failure aborts all remaining CelesTrak requests.
  const active = await group('active');
  if (!Array.isArray(active) || active.length < 5000) throw new Error('CelesTrak active group looks incomplete');
  active.forEach(add);
  for (const g of ['satnogs', ...CATS]) {
    if (!FROM) await sleep(1000);
    const rows = await group(g);
    for (const o of rows) {
      if (!gp.has(o.NORAD_CAT_ID)) add(o);
      const i = CATS.indexOf(g);
      if (i >= 0) gp.get(o.NORAD_CAT_ID).cat.push(i);
    }
  }
  return gp;
}

// --- radio --------------------------------------------------------------
async function fetchRadio() {
  const sats = await satnogs('satellites');
  if (!FROM) await sleep(1000);
  const txs = await satnogs('transmitters');
  if (sats.length < 500 || txs.length < 1000) throw new Error('SatNOGS response looks incomplete');
  const byId = new Map();
  const radio = new Map();
  for (const s of sats) {
    const n = s.norad_follow_id || s.norad_cat_id;
    if (!n || s.status === 're-entered' || s.status === 'launch failed') continue;
    const e = radio.get(n) || { name: s.name, alt: s.names || '', sid: s.sat_id, st: s.status, tx: [] };
    radio.set(n, e);
    byId.set(s.sat_id, e);
  }
  for (const t of txs) {
    const e = byId.get(t.sat_id);
    if (!e || !t.downlink_low) continue;
    const o = { id: t.uuid, d: t.description, f: t.downlink_low, m: t.mode || '', on: t.status === 'active' ? 1 : 0, ty: t.type, sv: t.service, up: (t.updated || '').slice(0, 10) };
    if (t.downlink_high && t.downlink_high > t.downlink_low) o.hi = t.downlink_high;
    if (t.downlink_drifted && t.downlink_drifted !== t.downlink_low) o.dr = t.downlink_drifted;
    if (t.baud > 0) o.b = t.baud;
    if (t.uplink_low) o.ul = t.uplink_low;
    if (t.uplink_high && t.uplink_high > t.uplink_low) o.uh = t.uplink_high;
    if (t.invert) o.inv = 1;
    if (t.unconfirmed) o.un = 1;
    e.tx.push(o);
  }
  return radio;
}

function unpack(prev) {
  const gp = new Map(); const radio = new Map();
  for (const s of prev.core.sats) {
    if (s.gp) gp.set(s.n, { name: s.c, gp: s.gp, cat: s.cat || [] });
    if (s.sid) radio.set(s.n, { name: s.s, alt: s.alt || '', sid: s.sid, st: s.st, tx: s.tx || [] });
  }
  for (const [n, name, ...g] of prev.rest.sats) gp.set(n, { name, gp: g, cat: [] });
  return { gp, radio };
}

async function part(name, prev, old, fetcher) {
  const src = prev?.meta.sources[name];
  if (FROM) {
    const { mtime } = await fs.stat(`${FROM}/${name === 'gp' ? 'active' : 'transmitters'}.json`);
    return { map: await fetcher(), fetchedAt: mtime.toISOString() };
  }
  if (src && Date.now() - Date.parse(src.fetchedAt) < MIN_AGE_H[name] * 3600e3) {
    console.log(`${name}: previous copy is recent enough, not fetching`);
    return { map: old[name === 'gp' ? 'gp' : 'radio'], fetchedAt: src.fetchedAt };
  }
  try {
    return { map: await fetcher(), fetchedAt: new Date().toISOString() };
  } catch (e) {
    console.warn(`::warning::${name}: ${e.message}`);
    if (!old) throw new Error(`${name} failed and there is no previous snapshot to fall back on`);
    return { map: old[name === 'gp' ? 'gp' : 'radio'], fetchedAt: src.fetchedAt };
  }
}

const prev = FROM ? null : await loadPrevious(arg('--prev'));
const old = prev && unpack(prev);
const [gp, radio] = await Promise.all([part('gp', prev, old, fetchOrbits), part('tx', prev, old, fetchRadio)]);

const core = []; const rest = [];
for (const n of [...new Set([...gp.map.keys(), ...radio.map.keys()])].sort((a, b) => a - b)) {
  const g = gp.map.get(n); const r = radio.map.get(n);
  if (!r && !g.cat.length) { rest.push([n, g.name, ...g.gp]); continue; }
  const s = { n };
  if (g) { s.c = g.name; s.gp = g.gp; if (g.cat.length) s.cat = g.cat; }
  if (r) { s.s = r.name; if (r.alt) s.alt = r.alt; s.sid = r.sid; s.st = r.st; s.tx = r.tx; }
  core.push(s);
}
const meta = {
  generatedAt: new Date().toISOString(),
  counts: { core: core.length, rest: rest.length },
  sources: {
    gp: { name: 'CelesTrak', url: 'https://celestrak.org/NORAD/elements/', fetchedAt: gp.fetchedAt },
    tx: { name: 'SatNOGS DB', url: 'https://db.satnogs.org/', licence: 'CC BY-SA 4.0', fetchedAt: radio.fetchedAt },
  },
};
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(new URL('core.json', OUT), JSON.stringify({ cats: CATS, sats: core }));
await fs.writeFile(new URL('rest.json', OUT), JSON.stringify({ sats: rest }));
await fs.writeFile(new URL('meta.json', OUT), JSON.stringify(meta, null, 1));
console.log(meta);
