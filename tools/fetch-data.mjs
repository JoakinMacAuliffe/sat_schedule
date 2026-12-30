// Builds site/data/{meta,core,rest}.json from CelesTrak (OMM/JSON) and SatNOGS DB.
//
//   node tools/fetch-data.mjs [--prev https://user.github.io/repo/]
//   node tools/fetch-data.mjs --from <dir>   build from files already downloaded:
//                                            <group>.json, satellites.json, transmitters.json
//                                            (reception history is still asked from SatNOGS Network)
//
// If a source fails, or was fetched too recently, its part is taken from the previous
// snapshot (the live site given with --prev, or else the files already in site/data).
import fs from 'node:fs/promises';
import net from 'node:net';
import { summarise } from './heard.mjs';

// Node's default of 250 ms per address is too short for a server on another continent.
net.setDefaultAutoSelectFamilyAttemptTimeout(5000);

const OUT = new URL('../site/data/', import.meta.url);
const UA = 'sat-schedule-snapshot/1.0';
const CT = 'https://celestrak.org/NORAD/elements/gp.php';
const SN = 'https://db.satnogs.org/api';
const NET = 'https://network.satnogs.org/api';
// Published by CelesTrak every 2 h; SatNOGS changes slowly. Never ask more often than this.
const MIN_AGE_H = { gp: 2, tx: 12, ob: 5 };
// Raise this when the SatNOGS DB part gets new fields, so that an older copy isn't reused.
const FORMAT = 2;
// Satellites in these categories get their latest recordings looked up, one request each. SatNOGS Network
// refuses more than about 30 in a short time, so each run does a few and the next run carries on.
const HEARD_CATS = ['stations', 'weather', 'amateur', 'cubesat'];
const HEARD_PER_RUN = 25;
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
    const e = radio.get(n) || { name: s.name, alt: s.names || '', sid: s.sat_id, st: s.status, tx: [], la: (s.launched || '').slice(0, 10), co: s.countries || '', web: /^https?:\/\//.test(s.website) ? s.website : '' };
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

// --- reception history ---------------------------------------------------
async function fetchHeard(gp, radio, before) {
  const stats = new Map((await getJson(`${NET}/transmitters/?format=json`)).map((x) => [x.uuid, [x.stats.good_count, x.stats.bad_count]]));
  if (stats.size < 1000) throw new Error('SatNOGS Network statistics look incomplete');
  const heard = new Map(before?.heard); const cats = HEARD_CATS.map((c) => CATS.indexOf(c));
  // Longest unchecked first, then the most recorded, so every run carries on where the last one stopped.
  const used = (r) => r.tx.reduce((a, x) => a + (stats.get(x.id)?.[0] || 0), 0); const at = (n) => heard.get(n)?.at || '';
  const todo = [...radio].filter(([n, r]) => gp.get(n)?.cat.some((c) => cats.includes(c)) && r.tx.some((x) => x.on))
    .sort(([a, x], [b, y]) => at(a).localeCompare(at(b)) || used(y) - used(x));
  let done = 0;
  for (const [n, r] of todo.slice(0, HEARD_PER_RUN)) {
    await sleep(1000);
    try {
      heard.set(n, summarise(await getJson(`${NET}/observations/?format=json&status=good&sat_id=${encodeURIComponent(r.sid)}`), new Date().toISOString()));
      done++;
    } catch (e) { console.warn(`::warning::ob: stopped at ${n}: ${e.message}`); break; } // most likely the rate limit: don't push it
  }
  console.log(`ob: looked up ${done} of ${todo.length} satellites, ${todo.filter(([n]) => heard.has(n)).length} known in total`);
  return { stats, heard };
}

function unpack(prev) {
  const gp = new Map(); const radio = new Map(); const ob = { stats: new Map(), heard: new Map() };
  for (const s of prev.core.sats) {
    if (s.gp) gp.set(s.n, { name: s.c, gp: s.gp, cat: s.cat || [] });
    if (s.sid) radio.set(s.n, { name: s.s, alt: s.alt || '', sid: s.sid, st: s.st, tx: s.tx || [], la: s.la || '', co: s.co || '', web: s.web || '' });
    if (s.hd) ob.heard.set(s.n, s.hd);
    for (const x of s.tx || []) if (x.ob) ob.stats.set(x.id, x.ob);
  }
  for (const [n, name, ...g] of prev.rest.sats) gp.set(n, { name, gp: g, cat: [] });
  return { gp, tx: radio, ob };
}

async function part(name, prev, old, fetcher) {
  const src = prev?.meta.sources[name];
  if (FROM && name !== 'ob') {
    const { mtime } = await fs.stat(`${FROM}/${name === 'gp' ? 'active' : 'transmitters'}.json`);
    return { map: await fetcher(), fetchedAt: mtime.toISOString() };
  }
  const current = name !== 'tx' || prev?.meta.format === FORMAT;
  if (src && current && Date.now() - Date.parse(src.fetchedAt) < MIN_AGE_H[name] * 3600e3) {
    console.log(`${name}: previous copy is recent enough, not fetching`);
    return { map: old[name], fetchedAt: src.fetchedAt };
  }
  try {
    return { map: await fetcher(), fetchedAt: new Date().toISOString() };
  } catch (e) {
    console.warn(`::warning::${name}: ${e.message}`);
    if (name === 'ob' && !src) return { map: { stats: new Map(), heard: new Map() }, fetchedAt: null }; // it's an extra
    if (!old) throw new Error(`${name} failed and there is no previous snapshot to fall back on`);
    return { map: old[name], fetchedAt: src.fetchedAt, format: prev.meta.format };
  }
}

const prev = FROM ? null : await loadPrevious(arg('--prev'));
const old = prev && unpack(prev);
const [gp, radio] = await Promise.all([part('gp', prev, old, fetchOrbits), part('tx', prev, old, fetchRadio)]);
const ob = await part('ob', prev, old, () => fetchHeard(gp.map, radio.map, old?.ob));

const core = []; const rest = [];
for (const n of [...new Set([...gp.map.keys(), ...radio.map.keys()])].sort((a, b) => a - b)) {
  const g = gp.map.get(n); const r = radio.map.get(n);
  if (!r && !g.cat.length) { rest.push([n, g.name, ...g.gp]); continue; }
  const s = { n };
  if (g) { s.c = g.name; s.gp = g.gp; if (g.cat.length) s.cat = g.cat; }
  if (r) {
    s.s = r.name; if (r.alt) s.alt = r.alt; s.sid = r.sid; s.st = r.st;
    for (const k of ['la', 'co', 'web']) if (r[k]) s[k] = r[k];
    s.tx = r.tx.map(({ ob: _, ...x }) => { const o = ob.map.stats.get(x.id); return o && o[0] + o[1] ? { ...x, ob: o } : x; });
    if (ob.map.heard.has(n)) s.hd = ob.map.heard.get(n);
  }
  core.push(s);
}
const meta = {
  format: 'format' in radio ? radio.format : FORMAT, // an older copy stays marked as older
  generatedAt: new Date().toISOString(),
  counts: { core: core.length, rest: rest.length },
  sources: {
    gp: { name: 'CelesTrak', url: 'https://celestrak.org/NORAD/elements/', fetchedAt: gp.fetchedAt },
    tx: { name: 'SatNOGS DB', url: 'https://db.satnogs.org/', licence: 'CC BY-SA 4.0', fetchedAt: radio.fetchedAt },
    ...(ob.fetchedAt && { ob: { name: 'SatNOGS Network', url: 'https://network.satnogs.org/', licence: 'CC BY-SA 4.0', fetchedAt: ob.fetchedAt } }),
  },
};
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(new URL('core.json', OUT), JSON.stringify({ cats: CATS, sats: core }));
await fs.writeFile(new URL('rest.json', OUT), JSON.stringify({ sats: rest }));
await fs.writeFile(new URL('meta.json', OUT), JSON.stringify(meta, null, 1));
console.log(meta);
