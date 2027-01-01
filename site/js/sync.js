// Optional sync of the user's setup through a secret gist in their own GitHub account. No DOM.
// Each device remembers what it last synced ("base"), so changes made on two devices are merged
// instead of one overwriting the other.
const API = 'https://api.github.com/gists';
const FILE = 'sat-schedule-sync.json';
const FORMAT = 1;
const KEYS = ['rx', 'ant', 'sw', 'favs', 'presets', 'hours', 'minEl', 'onlyOk', 'onlyFav', 'txSel', 'ovr', 'alerts', 'alertLead', 'alertMin'];
const PLACE = ['loc', 'tz']; // only if the user agrees: a secret gist can be read by anyone with its link

// ---------------------------------------------------------------- merging
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const canon = (x) => (Array.isArray(x) ? x.map(canon) : isMap(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])])) : x);
const text = (x) => JSON.stringify(canon(x));
export const same = (a, b) => text(a) === text(b);

function mergeSet(b = [], l = [], r = []) {
  const gone = new Set(b.filter((x) => !l.includes(x) || !r.includes(x)));
  return [...new Set([...l, ...r])].filter((x) => !gone.has(x));
}
function mergeMap(b = {}, l = {}, r = {}, theirs) {
  const out = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const v = same(l[k], b[k]) ? r[k] : same(r[k], b[k]) ? l[k]
      : isMap(l[k]) && isMap(r[k]) ? mergeMap(b[k], l[k], r[k], theirs) : (theirs ? r[k] ?? l[k] : l[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
/**
 * Three-way merge of setups. A value changed on one side only is taken from that side. If both changed
 * it, this device wins, except the first time it connects (no base), when the shared setup wins.
 * Favourites, groups and saved values are merged item by item. Values this version doesn't know are kept.
 */
export function merge(base, local, remote) {
  const out = { ...remote };
  for (const [k, l] of Object.entries(local)) {
    const b = base?.[k]; const r = remote[k]; const first = b === undefined;
    if (l === undefined || l === null) continue;
    if (r === undefined || r === null) out[k] = l;
    else if (k === 'favs' || k === 'presets' || k === 'alerts') out[k] = mergeSet(b, l, r);
    else if (k === 'txSel' || k === 'ovr') out[k] = mergeMap(b, l, r, first);
    else out[k] = first || same(l, b) ? r : l;
  }
  return out;
}

// ---------------------------------------------------------------- checking what comes in
const str = (x) => typeof x === 'string' && x.length < 500;
const num = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;
const ranges = (x) => Array.isArray(x) && x.every((r) => Array.isArray(r) && r.length === 2 && num(r[0], 0, 1e6) && num(r[1], r[0], 1e6));
const mapOf = (x, ok) => isMap(x) && Object.entries(x).every(([k, v]) => k !== '__proto__' && ok(v));
const CHECK = {
  loc: (x) => isMap(x) && str(x.name) && num(x.lat, -90, 90) && num(x.lon, -180, 180) && num(x.alt, -1000, 20000),
  tz: (x) => { try { return str(x) && !!new Intl.DateTimeFormat('en', { timeZone: x }); } catch { return false; } },
  rx: (x) => isMap(x) && str(x.name) && ['iq', 'audio'].includes(x.kind) && ranges(x.ranges) && Array.isArray(x.rates) && x.rates.every((r) => num(r, 0, 1e4)) && str(x.gain) && ['none', 'bias', 'own'].includes(x.lna),
  ant: (x) => isMap(x) && str(x.type) && ranges(x.ranges),
  sw: (x) => isMap(x) && str(x.id) && str(x.kind) && str(x.name) && (x.modes === undefined || mapOf(x.modes, str)),
  favs: (x) => Array.isArray(x) && x.every((n) => Number.isInteger(n) && n > 0),
  alerts: (x) => Array.isArray(x) && x.every((n) => Number.isInteger(n) && n > 0), alertLead: (x) => num(x, 1, 120), alertMin: (x) => num(x, 0, 89),
  presets: (x) => Array.isArray(x) && x.every(str),
  hours: (x) => num(x, 1, 240), minEl: (x) => num(x, 0, 89), onlyOk: (x) => typeof x === 'boolean', onlyFav: (x) => typeof x === 'boolean',
  txSel: (x) => mapOf(x, str), ovr: (x) => mapOf(x, (o) => mapOf(o, (v) => str(v) || num(v, 0, 1e12))),
};
/** Drops values that are damaged, so a hand-edited gist can't break the page. */
export const clean = (data) => Object.fromEntries(Object.entries(isMap(data) ? data : {}).filter(([k, v]) => k !== '__proto__' && (!CHECK[k] || CHECK[k](v))));

// ---------------------------------------------------------------- GitHub
class SyncError extends Error { constructor(code) { super(code); this.code = code; } }

/**
 * read(): the current setup. apply(patch): store values that arrived. isSetUp(): first run finished?
 * store: {get, set} for the token and sync record, which never leave this device.
 */
export function createSync({ store, read, apply, isSetUp = () => true, onStatus = () => {}, fetch: ask = (...a) => fetch(...a), wait = 3000 }) {
  let rec = store.get(); let timer = null; let running = null; let again = false; let status = 'idle';
  const put = (patch) => { rec = patch ? { ...rec, ...patch } : null; store.set(rec); };
  const tell = (s) => { status = s; onStatus(s); };

  async function call(url, opts = {}) {
    let r;
    try {
      r = await ask(url, { ...opts, cache: 'no-store', signal: AbortSignal.timeout(15000), headers: { authorization: `Bearer ${rec.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
    } catch { throw new SyncError('offline'); }
    if (r.ok) return { body: await r.json(), next: /<([^>]+)>;\s*rel="next"/.exec(r.headers.get('link') || '')?.[1] };
    if (r.status === 401) throw new SyncError('auth');
    if (r.status === 429 || (r.status === 403 && (r.headers.get('retry-after') || r.headers.get('x-ratelimit-remaining') === '0'))) throw new SyncError('limit');
    if (r.status === 403) throw new SyncError('scope');
    if (r.status === 404) throw new SyncError(rec.id ? 'gone' : 'scope');
    throw new SyncError('server');
  }
  const pack = (data) => ({ files: { [FILE]: { content: JSON.stringify({ app: 'sat-schedule', format: FORMAT, data }, null, 1) } } });
  function unpack(gist) {
    let j;
    try { j = JSON.parse(gist.files[FILE].content); } catch { throw new SyncError('damaged'); }
    if (j.format > FORMAT) throw new SyncError('newer');
    return clean(j.data);
  }
  const mine = () => { const s = read(); return Object.fromEntries([...KEYS, ...(rec.place ? PLACE : [])].map((k) => [k, s[k]])); };

  async function find() {
    const hits = [];
    for (let url = `${API}?per_page=100`, i = 0; url && i < 10; i++) {
      const { body, next } = await call(url);
      hits.push(...body.filter((g) => g.files?.[FILE])); url = next?.startsWith(API) ? next : null;
    }
    return hits.sort((a, b) => a.created_at.localeCompare(b.created_at))[0]?.id;
  }

  async function round() {
    if (!rec.id) {
      const id = await find();
      if (id) put({ id });
      else {
        const data = isSetUp() ? clean(mine()) : {};
        const { body: g } = await call(API, { method: 'POST', body: JSON.stringify({ description: 'Pass schedule setup', public: false, ...pack(data) }) });
        put({ id: g.id, url: g.html_url, base: data, seen: g.updated_at });
        return;
      }
    }
    const url = `${API}/${encodeURIComponent(rec.id)}`;
    const { body: g } = await call(url);
    put({ url: g.html_url });
    // GitHub can briefly serve an older copy after a write. Don't mistake it for a change.
    if (rec.seen && g.updated_at < rec.seen) return;
    let base = rec.base; let remote = unpack(g); let held = remote; let version = g.history?.[0]?.version; let seen = g.updated_at;
    const wanted = [...KEYS, ...(rec.place ? PLACE : [])];
    for (let i = 0; ; i++) {
      const local = isSetUp() ? mine() : {};
      const merged = clean(merge(base, local, remote));
      const patch = Object.fromEntries(wanted.filter((k) => merged[k] !== undefined && !same(merged[k], local[k])).map((k) => [k, merged[k]]));
      if (Object.keys(patch).length) apply(patch);
      if (same(merged, held)) { put({ base: merged, seen }); return; }
      const { body: w } = await call(url, { method: 'PATCH', body: JSON.stringify(pack(merged)) });
      held = merged; seen = w.updated_at;
      const before = w.history?.[1]?.version;
      if (!version || !before || before === version || i === 3) { put({ base: merged, seen }); return; }
      // Another device wrote between our read and our write. Fetch what it wrote and merge that too.
      const { body: other } = await call(`${url}/${encodeURIComponent(before)}`);
      base = remote; remote = unpack(other); version = w.history[0].version;
    }
  }

  function run() {
    if (!rec) return Promise.resolve(status);
    if (running) { again = true; return running; }
    clearTimeout(timer); timer = null;
    const locked = (f) => (globalThis.navigator?.locks ? navigator.locks.request('sat-schedule-sync', f) : f());
    running = (async () => {
      tell('busy');
      try {
        await locked(async () => { rec = store.get(); if (rec) await round(); }); // another tab may have synced meanwhile
        if (rec) put({ at: Date.now() });
        tell(rec ? 'ok' : 'idle');
      } catch (e) { if (!e.code) console.error(e); tell(e.code || 'server'); }
      running = null;
      if (again) { again = false; later(); }
      return status;
    })();
    return running;
  }
  function later() { if (!rec || !isSetUp()) return; clearTimeout(timer); timer = setTimeout(run, wait); }

  return {
    run, later,
    /** Send a waiting change now, e.g. when the page is being hidden. */
    flush: () => { if (timer) run(); },
    info: () => ({ on: !!rec, status, at: rec?.at, url: rec?.url, id: rec?.id, place: !!rec?.place }),
    async connect(token, place) {
      put({ token, place });
      const s = await run();
      if (s !== 'ok') { put(null); } // nothing half-connected is kept
      return s;
    },
    async disconnect() { if (running) await running; clearTimeout(timer); timer = null; again = false; put(null); tell('idle'); },
    /** Turning the place off also removes it from the gist's current version. */
    async setPlace(place) {
      if (running) await running;
      if (place) { put({ place }); return run(); }
      const { loc, tz, ...base } = rec.base || {};
      try {
        const url = `${API}/${encodeURIComponent(rec.id)}`; const { body: g } = await call(url); const { loc: a, tz: b, ...data } = unpack(g);
        const { body: w } = await call(url, { method: 'PATCH', body: JSON.stringify(pack(data)) });
        put({ place, base, seen: w.updated_at }); tell('ok');
      } catch (e) { tell(e.code || 'server'); }
      return status;
    },
  };
}
export const SYNCED = [...KEYS, ...PLACE];
