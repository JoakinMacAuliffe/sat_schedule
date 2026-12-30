// Builds site/data/history.json: what each satellite is for, who made it, its launch, story and photo.
//
//   node tools/fetch-history.mjs [--prev https://user.github.io/repo/] [--force]
//
// Run it after fetch-data.mjs. This hardly changes, so it's fetched again only after a week. If any main
// source fails, the previous copy is kept whole.
import fs from 'node:fs/promises';
import net from 'node:net';
import { table, vague, orgNames, codes, shorten, isAbout, photo, STATUS, same, sharesName, nameIndex, siteName, rocketName } from './history.mjs';

net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
const DATA = new URL('../site/data/', import.meta.url);
const UA = 'sat-schedule-snapshot/1.0';
const FORMAT = 2; // raise it when new fields are added
const MAX_AGE_H = 7 * 24;
const GCAT = 'https://planet4589.org/space/gcat/tsv';
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = async (url) => JSON.parse(await fs.readFile(url, 'utf8'));

async function get(url, init = {}, tries = 4) {
  const r = await fetch(url, { ...init, headers: { 'user-agent': UA, ...init.headers }, signal: AbortSignal.timeout(120000) });
  // Wikimedia and Wikidata say how long to wait when it's too much; do that, a few times at most.
  const wait = Number(r.headers.get('retry-after'));
  if (r.status === 429 && tries > 1 && wait <= 90) { await sleep((wait || 20) * 1000 + 1000); return get(url, init, tries - 1); }
  if (!r.ok) throw new Error(`${url.slice(0, 120)} -> HTTP ${r.status}`);
  return r;
}
const gcat = async (path) => table(await (await get(`${GCAT}/${path}.tsv`)).text());
const wiki = async (host, params) => {
  await sleep(6500); // anonymous requests are limited to about ten a minute
  const r = await (await get(`https://${host}/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: 2, ...params })}`)).json();
  if (r.error) throw new Error(`${host}: ${r.error.info}`);
  return r.query || { pages: [] };
};
const sparql = async (query) => (await (await get('https://query.wikidata.org/sparql', { method: 'POST', body: new URLSearchParams({ query }), headers: { accept: 'application/sparql-results+json' } })).json()).results.bindings
  .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.value])));
const groups = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** Pages by the title asked for, following redirects and normalised titles. */
async function pages(host, titles, size, params) {
  const out = new Map();
  for (const g of groups([...new Set(titles)], size)) {
    const q = await wiki(host, { redirects: 1, ...params, titles: g.join('|') });
    const to = new Map([...(q.normalized || []), ...(q.redirects || [])].map((x) => [x.from, x.to]));
    const by = new Map((q.pages || []).filter((p) => !p.missing && !p.invalid).map((p) => [p.title, p]));
    for (const t of g) { let x = t; for (let i = 0; i < 3 && to.has(x); i++) x = to.get(x); if (by.has(x)) out.set(t, by.get(x)); }
  }
  return out;
}

async function build(core, rest, before, config) {
  const [sat1, sat2, pay1, pay2, orgList, launchList, siteList, lvList] = await Promise.all(['cat/satcat', 'cat/satcat100k', 'cat/psatcat', 'cat/psatcat100k', 'tables/orgs', 'launch/launch', 'tables/sites', 'tables/lv'].map(gcat));
  const [items, props, named, labels] = await Promise.all([
    sparql('SELECT ?s ?n ?c ?links ?ar ?ds ?im ?web WHERE { {?s wdt:P377 ?n} UNION {?s wdt:P247 ?c} ?s wikibase:sitelinks ?links. OPTIONAL{?s wdt:P18 ?im} OPTIONAL{?s wdt:P856 ?web} OPTIONAL{?ar schema:about ?s; schema:isPartOf <https://en.wikipedia.org/>} OPTIONAL{?s schema:description ?ds. FILTER(LANG(?ds)="en")} }'),
    sparql('SELECT DISTINCT ?s ?p ?l WHERE { {?s wdt:P377 ?x} UNION {?s wdt:P247 ?x} VALUES (?w ?p) {(wdt:P137 "op") (wdt:P176 "mk") (wdt:P138 "named")} ?s ?w ?v. ?v rdfs:label ?l. FILTER(LANG(?l)="en") }'),
    // Every satellite with an article, for those whose number isn't in Wikidata.
    sparql('SELECT ?s ?ar ?l ?ds ?im WHERE { ?s wdt:P31/wdt:P279* wd:Q26540. ?ar schema:about ?s; schema:isPartOf <https://en.wikipedia.org/>. OPTIONAL{?s rdfs:label|skos:altLabel ?l. FILTER(LANG(?l)="en")} OPTIONAL{?s schema:description ?ds. FILTER(LANG(?ds)="en")} OPTIONAL{?s wdt:P18 ?im} }'),
    // Names and aliases; "mul" is Wikidata's label for all languages.
    sparql('SELECT DISTINCT ?s ?l WHERE { {?s wdt:P377 ?x} UNION {?s wdt:P247 ?x} ?s rdfs:label|skos:altLabel ?l. FILTER(LANG(?l) IN ("en", "mul")) }'),
  ]);
  const labelsOf = new Map(); for (const x of labels) labelsOf.set(x.s, [...(labelsOf.get(x.s) || []), x.l]);
  if (sat1.length < 40000 || pay1.length < 10000 || items.length < 5000) throw new Error('a catalogue looks incomplete');
  // CelesTrak's status is a bonus: without it, the previous one is kept.
  let status = null;
  try {
    status = new Map((await (await get('https://celestrak.org/pub/satcat.csv')).text()).split('\n').slice(1).map((l) => /^.*?,[^,]*,(\d+),[^,]*,([^,]?),/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[2]]));
  } catch (e) { console.warn(`::warning::history: ${e.message}`); }

  const key = (list, k) => new Map(list.map((x) => [x[k], x]));
  const cat = new Map([...sat2, ...sat1].filter((r) => /^\d+$/.test(r.Satcat)).map((r) => [Number(r.Satcat), r]));
  const pay = key([...pay2, ...pay1], 'JCAT'); const orgs = key(orgList, 'Code'); const launches = key(launchList, 'Launch_Tag'); const sites = key(siteList, 'Site'); const lvs = key(lvList, 'LV_Name');
  const byN = new Map(); const byC = new Map(); const put = (m, k, x) => m.set(k, [...(m.get(k) || []), x]);
  for (const x of items) { if (x.n) put(byN, Number(x.n), x); if (x.c) put(byC, x.c.trim(), x); }
  const propOf = (id, p) => [...new Set(props.filter((x) => x.s === id && x.p === p).map((x) => x.l))];

  const titleOf = (x) => decodeURIComponent(x.ar.split('/wiki/')[1]).replaceAll('_', ' ');
  const byName = new Map(); for (const x of named) for (const k of [titleOf(x), x.l || '']) if (same(k).length > 3) byName.set(same(k), x);

  const payloads = nameIndex([...cat.values()].filter((x) => pay.has(x.JCAT)));
  const byAnyName = (s) => {
    const hit = [s.s, s.c, ...(s.alt || '').split(',')].map((x) => payloads.get(same(x))).find(Boolean);
    return hit && (!s.la || Math.abs(Number(s.la.slice(0, 4)) - Number(hit.LDate.slice(0, 4))) <= 1) ? hit : null;
  };

  const out = {}; const want = new Map(); const files = new Map(); const guess = []; const doubt = [];
  for (const s of core) {
    const r = cat.get(s.n) || byAnyName(s); const p = r && pay.get(r.JCAT); const l = r && launches.get(r.Launch_Tag); const e = {};
    const text = (k, v) => { if (Array.isArray(v) ? v.length : v && v !== '-') e[k] = v; };
    if (r) {
      text('cos', r.Piece); text('ld', vague(r.LDate)); text('op', orgNames(r.Owner, orgs)); text('mk', orgNames(r.Manufacturer, orgs)); text('bus', r.Bus.replace(/\?$/, ''));
      if (Number(r.Mass) > 0) e.kg = Number(r.Mass);
      const dim = [r.Length, r.Diameter, r.Span].map(Number); if (dim[0] > 0 && dim[1] > 0) e.dim = dim;
      if (!s.co) text('st', orgNames(r.State, orgs)[0]);
    }
    if (l) {
      text('lv', rocketName(l.LV_Type, lvs.get(l.LV_Type)?.GenericName)); text('site', siteName(l.Launch_Site, sites.get(l.Launch_Site)?.Name));
    }
    if (p) {
      text('for', codes(p.Category)); text('use', codes(p.Class).join('')); text('note', p.Comment);
      if (p.TOp !== '*') text('end', vague(p.TOp)); if (p.TDate !== '*') text('off', vague(p.TDate)); if (p.TF === 'Z') e.zombie = 1; if (p.Result === 'F') e.failed = 1;
    }
    const st = status ? STATUS[status.get(s.n)] : before?.[s.n]?.os; if (st) e.os = st;
    const names = [r?.PLName, r?.Name, p?.Name, s.s, s.c, ...(s.alt || '').split(','), ...(r?.AltNames || '').split(',')].map((x) => (x || '').replace(/[[\]|#<>{}?]/g, '').trim()).filter((x) => x.length > 2 && !/^OBJECT|^Unknown/i.test(x));
    // Several items can share a number (the ISS and its first module): take the best known one.
    const mine = [...(byN.get(s.n) || []), ...(r ? byC.get(r.Piece) || [] : [])].sort((a, b) => b.links - a.links || (b.ar ? 1 : 0) - (a.ar ? 1 : 0));
    let w = mine[0];
    const fits = (x) => sharesName(names, [...(labelsOf.get(x.s) || []), x.ar && titleOf(x)]);
    if (w && !mine.some(fits)) { doubt.push([s, w, names]); w = null; }
    if (w) {
      text('ds', /^(artificial (earth )?)?satellite$/i.test(w.ds) ? '' : w.ds); text('named', propOf(w.s, 'named')); text('wop', propOf(w.s, 'op')); if (!e.mk) text('mk', propOf(w.s, 'mk'));
      if (/^https?:\/\//.test(w.web)) e.web = w.web;
      const im = mine.find((x) => x.s === w.s && x.im)?.im; if (im) files.set(s.n, `File:${decodeURIComponent(im.split('/').pop())}`);
      if (w.ar) want.set(s.n, decodeURIComponent(w.ar.split('/wiki/')[1]).replaceAll('_', ' '));
    }
    if (config[s.n]?.article) want.set(s.n, config[s.n].article);
    if (!want.has(s.n) && (e.ld || s.la)) {
      const hit = names.map((x) => byName.get(same(x))).find(Boolean); if (hit) guess.push([s.n, hit, (e.ld || s.la).slice(0, 4)]);
    }
    out[s.n] = e;
  }

  const texts = await pages('en.wikipedia.org', [...want.values(), ...guess.map((g) => titleOf(g[1]))], 20, { prop: 'extracts|pageimages', exintro: 1, explaintext: 1, exlimit: 20, piprop: 'name', pilicense: 'free', pilimit: 20 });
  // A name can fit the wrong satellite, so the article itself must confirm it.
  const found = [];
  for (const [n, x, year] of guess) {
    if (!isAbout(texts.get(titleOf(x)), year)) continue;
    want.set(n, titleOf(x)); if (x.ds && !/^(artificial )?satellite$/i.test(x.ds)) out[n].ds ??= x.ds; if (x.im && !files.has(n)) files.set(n, `File:${decodeURIComponent(x.im.split('/').pop())}`); found.push(`${n} ${titleOf(x)}`);
  }
  for (const [n, title] of want) {
    const p = texts.get(title); if (!p?.extract) continue;
    out[n].wiki = { t: p.title, x: shorten(p.extract) };
    if (!files.has(n) && p.pageimage) files.set(n, `File:${p.pageimage.replaceAll('_', ' ')}`);
  }
  const info = await pages('commons.wikimedia.org', files.values(), 50, { prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: 500, iiextmetadatafilter: 'Artist|Credit|LicenseShortName|LicenseUrl|ImageDescription', iiextmetadatalanguage: 'en' });
  for (const [n, f] of files) { const ph = photo(info.get(f)); if (ph) out[n].img = ph; }
  console.log(`history: articles found by name only: ${found.join('; ')}`);
  console.log(`history: dropped, no name in common: ${doubt.map(([x, w]) => `${x.n} ${x.s || x.c} / ${labelsOf.get(w.s)?.[0]}`).join('; ')}`);
  // The rest of the catalogue has no radio data, so it only gets the essentials: [purpose, use, operator, launch].
  const names = []; const at = new Map(); const more = {};
  for (const [n] of rest) {
    const r = cat.get(n); const p = r && pay.get(r.JCAT); if (!p) continue;
    const op = orgNames(r.Owner, orgs).join(', '); if (!at.has(op)) { at.set(op, names.length); names.push(op); }
    more[n] = [codes(p.Category).join('/'), codes(p.Class).join(''), at.get(op), vague(r.LDate)];
  }
  return { sats: out, more, names };
}

const { sats: rest } = await readJson(new URL('rest.json', DATA));
const { sats: core } = await readJson(new URL('core.json', DATA));
const olds = [];
if (arg('--prev')) { try { olds.push(await (await get(new URL('data/history.json', arg('--prev')).href)).json()); } catch (e) { console.warn('No live history:', e.message); } }
try { olds.push(await readJson(new URL('history.json', DATA))); } catch { /* first run */ }
const HOUR = 3600e3; const ageOf = (x) => Date.now() - Date.parse(x.fetchedAt);
const old = olds.sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0];
let result = old;
// New satellites don't have to wait a week, but this runs once a day at most.
const fresh = old && core.filter((s) => !old.sats[s.n]).length;
if (old?.format === FORMAT && ageOf(old) < (fresh ? 22 : MAX_AGE_H) * HOUR && !process.argv.includes('--force')) console.log('history: previous copy is recent enough, not fetching');
else {
  try { result = { format: FORMAT, fetchedAt: new Date().toISOString(), ...await build(core, rest, old?.sats, await readJson(new URL('../site/config/satellites.json', import.meta.url))) }; } catch (e) {
    console.warn(`::warning::history: ${e.message}`);
    result = old || { format: 0, fetchedAt: new Date(0).toISOString(), sats: {} };
  }
}
await fs.writeFile(new URL('history.json', DATA), JSON.stringify(result));
const all = Object.values(result.sats); const has = (k) => all.filter((x) => x[k] !== undefined).length;
console.log(result.fetchedAt, { satellites: all.length, purpose: has('for'), operator: has('op'), launch: has('lv'), article: has('wiki'), photo: has('img'), others: Object.keys(result.more || {}).length });
