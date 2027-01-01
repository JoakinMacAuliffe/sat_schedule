import { loadText, t } from './i18n.js';
import { state, save, reset, reread, onSave, syncStore } from './store.js';
import { createSync, SYNCED } from './sync.js';
import { syncForm, syncText } from './sync-form.js';
import { db, loadCore, loadRest, loadHistory, refreshFavourites, FRESH_MAX } from './data.js';
import { nameLocation, cfg, loadConfig, editors, ready, PRESETS } from './setup.js';
import { toSatrec, observer, look, track, epochMs, sunElevation, light, doppler } from './orbit.js';
import { settings, canReceive, centre, rangesCover } from './radio.js';
import { nameOf, otherNames, matchText, warningOf, eventAt, orderTx, pickTx } from './overrides.js';
import { antennaAdvice } from './advice.js';
import { kindName, lastHeard, expectBox } from './info.js';
import { storyBox, summary, useOf } from './story.js';
import { alertButton, alertForm } from './alerts.js';
import { entryOf } from './facts.js';
import { skyPlot, dopplerPlot } from './plots.js';
import { licence, GCAT, h, fill, time, inUtc, utcTime, utcDate, utcRange, day, stamp, span, ago, num, mhz, width, rateText, deg, compass, field, select, check } from './ui.js';

const main = document.getElementById('main'); const nav = document.getElementById('nav');
let result = { passes: [], always: [], failed: [], at: 0, key: '' };
let busy = false; let shown = 60; let tick = null; let step = 0; let generation = 0;

// ---------------------------------------------------------------- pass search
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const waiting = new Map(); let jobs = 0;
worker.onmessage = ({ data }) => {
  const w = waiting.get(data.id);
  if (!w) return;
  if (data.progress !== undefined) { w.progress?.(data.progress); return; }
  waiting.delete(data.id); w.ok(data);
};
worker.onerror = (e) => { console.error('Worker failed', e.message); waiting.forEach((w) => w.fail(new Error('worker'))); waiting.clear(); };
const search = (sats, hours, minEl, progress) => new Promise((ok, fail) => {
  const id = ++jobs; const t0 = Date.now(); waiting.set(id, { ok, fail, progress });
  worker.postMessage({ id, sats: sats.filter((s) => s.gp).map((s) => ({ n: s.n, gp: s.gp })), loc: state.loc, t0, t1: t0 + hours * 3600e3, minEl });
});

const env = () => ({ rx: state.rx, ant: state.ant, sw: state.sw, dec: cfg.decoders });
const receivable = (s) => (s.tx || []).some((x) => x.on && canReceive(x, state.rx, state.ant));
function tracked() {
  const cats = state.onlyFav ? [] : state.presets.map((p) => db.cats.indexOf(p));
  const set = new Set(state.favs);
  for (const s of db.sats) if (s.cat?.some((c) => cats.includes(c)) && s.tx?.some((x) => x.on)) set.add(s.n);
  return [...set].map((n) => db.byId.get(n)).filter((s) => s && (!state.onlyOk || state.favs.includes(s.n) || receivable(s)));
}
async function compute(force) {
  if (!db.meta) return; // still loading; start() calls this again
  const list = tracked();
  const key = JSON.stringify([list.map((s) => [s.n, s.gp?.[0]]), state.loc, state.hours, state.minEl]);
  if (!force && key === result.key && Date.now() - result.at < 30 * 60e3) return;
  const mine = ++generation;
  busy = true; const bar = document.getElementById('progress'); bar.hidden = false;
  try {
    const r = await search(list, state.hours, state.minEl, (p) => { bar.value = p; });
    if (mine !== generation) return; // a newer search has replaced this one
    result = { ...r, at: Date.now(), key };
  } finally { if (mine === generation) { busy = false; bar.hidden = true; } }
  if (document.activeElement?.id === 'find') redrawList(); // don't take the search box away while typing
  else if (route()[0] !== 'settings' && route()[0] !== 'sats') render(true);
}

// ---------------------------------------------------------------- shared pieces
const now = () => Date.now();
const live = (p) => p.aos <= now() && p.los > now();
const upcoming = () => result.passes.filter((p) => p.los > now());
const overlaps = (p) => result.passes.filter((q) => q !== p && !(q.n === p.n && q.aos === p.aos) && q.aos < p.los && q.los > p.aos);
const lightOf = (p) => light(sunElevation(state.loc, p.tca));
const until = (ms) => h('span', { 'data-until': ms }, span(ms - now()));
const clockText = { local: () => time(now(), true), utc: () => `${inUtc() ? '' : utcDate(now())}${utcTime(now(), true)}` };
const clocks = () => h('p', { class: 'clocks' }, (inUtc() ? ['utc'] : ['local', 'utc']).map((k) => h('span', {}, t(`p.${k}`), ' ', h('b', { 'data-clock': k }, clockText[k]()))));
const timeHeads = () => (inUtc() ? [t('p.utc')] : [t('p.local'), t('p.utc')]);
const timeCells = (ms) => [h('td', {}, time(ms, true)), !inUtc() && h('td', {}, utcTime(ms, true))];
const utcLine = (p) => { const x = utcRange(p.aos, p.los); return x && h('span', { class: 'p-utc' }, x); };
const href = (p) => `#/pass/${p.n}/${p.always ? 'now' : p.aos}`;
const dirs = (p) => `${compass(p.azAos)} → ${compass(p.azTca)} → ${compass(p.azLos)}`;
const recOf = (s) => toSatrec(s.n, s.gp);
const star = (s) => { const on = state.favs.includes(s.n); const b = h('button', { type: 'button', class: 'star', 'aria-pressed': on, 'aria-label': t(on ? 'fav.remove' : 'fav.add', { name: nameOf(s) }), onclick: () => {
  save({ favs: state.favs.includes(s.n) ? state.favs.filter((x) => x !== s.n) : [...state.favs, s.n] });
  b.replaceWith(star(s)); if (state.setup) compute().catch(console.error);
} }, on ? '★' : '☆'); return b; };
function vars(o) { // format raw numbers in a message according to their name
  const out = { ...o };
  if (o.hz) out.hz = mhz(o.hz);
  if (o.need) out.need = rateText(o.need);
  if (o.sym) out.sym = num(o.sym); if (o.baud) out.baud = num(o.baud); if (o.dev) out.dev = num(o.dev);
  if (o.lo) out.lo = mhz(o.lo); if (typeof o.hi === 'number') out.hi = mhz(o.hi);
  if (o.rate) out.rate = num(o.rate, 1);
  return out;
}
const bearing = (x) => `${compass(x)} (${deg(x)})`;
const adviceText = (l) => t(l.k, { ...vars(l), ...Object.fromEntries(['a', 'b', 'c', 'az'].filter((k) => l[k] !== undefined).map((k) => [k, bearing(l[k])])), el: l.el !== undefined ? num(l.el) : '' });
const warning = (w) => h('li', { class: `warn lv-${w.level}` }, h('b', {}, t(`level.${w.level}`)), ' ', t(w.k, vars(w)));

const chosenTx = (s, p) => pickTx(s, env(), p.tca, state.txSel[s.n]);
const link = (url, text) => h('a', { href: url, rel: 'noopener' }, text);
const known = (s) => { const w = warningOf(s); return w && h('ul', { class: 'warns' }, h('li', { class: 'warn lv-warn' }, h('b', {}, t('level.warn')), ` ${w.text} `, h('span', { class: 'hint' }, t('warn.dated', { date: w.date }), ' ', link(w.source, t('source'))))); };
const knownShort = (s) => { const w = warningOf(s); return w && h('span', { class: 'p-warn' }, `${t('level.warn')} ${w.text}`); };
/** Something made from the satellite's history, which may still have to load. */
function withHistory(s, tag, make) {
  const el = h(tag, {}); const draw = () => fill(el, make(entryOf(db.history, s.n), db.history?.fetchedAt));
  draw(); if (!db.history) loadHistory().then(draw).catch(() => {});
  return el;
}
function plan(s, p, pts) {
  const tx = chosenTx(s, p);
  if (!tx) return null;
  const key = `${s.n}:${tx.id}`;
  const maxRate = Math.max(0, ...pts.map((x) => Math.abs(x.rr || 0)));
  return { tx, key, ...settings({ sat: s, tx, ...env(), maxRate, ovr: state.ovr[key] }) };
}
const ptsOf = (s, p, n = 60) => track(recOf(s), observer(state.loc), p.aos, p.los, n);

function dataLine() {
  const m = db.meta; const g = Date.parse(m.sources.gp.fetchedAt); const x = Date.parse(m.sources.tx.fetchedAt);
  const old = now() - g > 4 * 86400e3;
  return h('footer', { class: `data${old ? ' old' : ''}` },
    h('p', {}, t('data.orbits'), ' ', h('a', { href: m.sources.gp.url }, 'CelesTrak'), `, ${ago(g)}. `, t('data.radio'), ' ', h('a', { href: m.sources.tx.url }, 'SatNOGS DB'), ' (', licence('CC BY-SA 4.0'), `), ${ago(x)}.`),
    ['auth', 'scope', 'gone', 'damaged', 'newer'].includes(sync.info().status) && h('p', { class: 'hint bad' }, syncText(sync.info()), ' ', h('a', { href: '#/settings' }, t('nav.settings'))),
    db.offline && h('p', {}, t('data.offline')), old && h('p', {}, t('data.old')));
}

// ---------------------------------------------------------------- passes
function hero(p) {
  const s = db.byId.get(p.n); const pts = ptsOf(s, p); const pl = plan(s, p, pts); const on = live(p);
  const sky = skyPlot(pts, p, { live: true });
  const bad = pl?.warn.filter((w) => w.level === 'bad') || [];
  tick = () => sky.setNow?.(live(p) ? look(recOf(s), observer(state.loc), now()) : null);
  return h('section', { class: `hero${on ? ' live' : ''}`, 'aria-labelledby': 'next' },
    h('div', { class: 'hero-text' },
      h('p', { class: 'over' }, t(on ? 'next.live' : 'next.label')),
      h('h1', { id: 'next' }, h('a', { href: href(p) }, nameOf(s))),
      h('p', { class: 'count' }, h('span', { class: 'count-l' }, t(on ? 'next.ends' : 'next.starts')), ' ', until(on ? p.los : p.aos)),
      h('dl', { class: 'three' }, [['start', p.aos, 0, p.azAos], ['peak', p.tca, p.maxEl, p.azTca], ['end', p.los, 0, p.azLos]].map(([k, ms, el, az]) => h('div', {}, h('dt', {}, t(`p.${k}`)), h('dd', {}, h('b', {}, time(ms)), h('span', {}, k === 'peak' ? `${deg(el)} ${compass(az)}` : compass(az)))))),
      !inUtc() && h('p', { class: 'sub' }, utcRange(p.aos, p.los)),
      h('p', { class: 'sub' }, `${day(p.aos)}, ${t(`light.${lightOf(p)}`)}`),
      pl ? h('p', { class: 'sub strong' }, `${mhz(pl.freq.v)}, ${pl.mode.v || t('unknown')}`, h('br'), kindName(pl.tx)) : h('p', { class: 'sub' }, t('tx.none')),
      known(s),
      bad.length ? h('ul', { class: 'warns' }, bad.map(warning)) : null,
      h('a', { class: 'btn', href: href(p) }, t('next.open'))),
    h('div', { class: 'hero-sky' }, sky));
}

function passRow(p) {
  const s = db.byId.get(p.n); const o = overlaps(p); const l = lightOf(p); const tx = chosenTx(s, p);
  const ok = tx && canReceive(tx, state.rx, state.ant) && tx.on;
  return h('li', {}, h('a', { class: `pass${live(p) ? ' live' : ''}`, href: href(p) },
    h('span', { class: 'p-time' }, h('b', {}, time(p.aos)), h('span', {}, time(p.los))),
    h('span', { class: 'p-main' }, h('strong', {}, nameOf(s)), utcLine(p),
      tx && h('span', { class: 'p-kind' }, kindName(tx)),
      h('span', {}, `${dirs(p)}, ${t(`light.${l}`).toLowerCase()}`),
      h('span', {}, live(p) ? [t('next.ends'), ' ', until(p.los)] : [t('next.starts'), ' ', until(p.aos)]),
      o.length > 0 && h('span', { class: 'p-over' }, t(o.length > 1 ? 'p.overlapsMore' : 'p.overlaps', { name: nameOf(db.byId.get(o[0].n)), n: o.length - 1 })),
      knownShort(s),
      !ok && h('span', { class: 'p-no' }, t(tx ? (tx.on ? 'p.cant' : 'p.inactive') : 'tx.none'))),
    h('span', { class: 'p-el' }, h('b', {}, deg(p.maxEl)), h('span', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: { width: `${(p.maxEl / 90) * 100}%` } })))));
}

function filters() {
  const go = (patch) => { save(patch); shown = 60; compute().catch(console.error); };
  const el = h('input', { type: 'number', min: 0, max: 89, value: state.minEl, onchange: () => { const v = Math.min(89, Math.max(0, Number(el.value) || 0)); el.value = v; go({ minEl: v }); } });
  return h('div', { class: 'filters' },
    field(t('f.window'), select([6, 12, 24, 48, 72, 120, 168, 240].map((x) => [x, x < 48 ? t('f.hours', { n: x }) : t('f.days', { n: x / 24 })]), state.hours, (v) => go({ hours: Number(v) }))),
    field(t('f.minEl'), el),
    check(t('f.onlyFav'), state.onlyFav, (onlyFav) => { go({ onlyFav }); render(true); }),
    !state.onlyFav && check(t('f.onlyOk'), state.onlyOk, (onlyOk) => go({ onlyOk })));
}

const pq = { text: '' }; let redrawList = null;
const wanted = (n) => { const s = db.byId.get(n); return !pq.text || (s && matchText(s, pq.text) > 0); };

/** The passes under the search box: all of them, or those of the satellites that match. */
function passList() {
  const text = pq.text; const all = upcoming(); const up = all.filter((p) => wanted(p.n)); const out = [];
  if (!all.length && !text) {
    const none = !tracked().length;
    out.push(h('div', { class: 'empty' }, busy || !result.at ? t('list.working') : [h('p', {}, t(none ? (state.onlyFav ? 'list.noFavs' : state.onlyOk && state.presets.length ? 'list.noneOk' : 'list.noSats') : 'list.none')), h('a', { class: 'btn', href: '#/sats' }, t('list.pick'))]));
  }
  let last = ''; let ul = null;
  for (const p of up.slice(0, shown)) {
    const d = day(p.aos);
    if (d !== last) { last = d; ul = h('ul', { class: 'passes' }); out.push(h('h3', { class: 'day' }, d), ul); }
    ul.append(passRow(p));
  }
  if (up.length > shown) out.push(h('button', { class: 'btn ghost wide', type: 'button', onclick: () => { shown += 100; redrawList(); } }, t('list.more', { n: up.length - shown })));
  const al = result.always.filter((a) => a.el >= state.minEl && wanted(a.n));
  if (al.length) {
    out.push(h('h2', {}, t('always.title')), h('p', { class: 'hint' }, t('always.hint')), h('ul', { class: 'passes' }, al.map((a) => h('li', {}, h('a', { class: 'pass', href: `#/pass/${a.n}/now` },
      h('span', { class: 'p-main' }, h('strong', {}, nameOf(db.byId.get(a.n))), h('span', {}, t('always.at', { az: bearing(a.az) })), knownShort(db.byId.get(a.n))), h('span', { class: 'p-el' }, h('b', {}, deg(a.el))))))));
  }
  if (!text) return out;
  // Satellites that match but have no pass listed: not followed, or hidden by the filters above.
  const here = new Set([...up, ...al].map((x) => x.n));
  const others = db.sats.map((s) => [matchText(s, text), s]).filter(([m, s]) => m && !here.has(s.n)).sort((a, b) => b[0] - a[0] || (b[1].tx?.length || 0) - (a[1].tx?.length || 0)).map((x) => x[1]);
  const status = busy || !result.at ? t('list.working') : up.length || al.length ? t(up.length === 1 ? 'find.one' : 'find.count', { n: num(up.length) }) : t('find.none', { q: text });
  return [h('p', { class: 'hint', role: 'status' }, status), out,
    others.length > 0 && [h('h3', { class: 'day' }, t('find.others')), h('p', { class: 'hint' }, t('find.othersHint')), h('ul', { class: 'sats' }, others.slice(0, 5).map(satRow)), others.length > 5 && h('p', { class: 'hint' }, t('sats.more', { n: num(others.length - 5) }))]];
}

function passesView() {
  const up = upcoming(); const list = h('div', {});
  redrawList = () => fill(list, passList()); redrawList();
  const inp = h('input', { type: 'search', id: 'find', value: pq.text, placeholder: t('sats.placeholder'), oninput: () => {
    pq.text = inp.value.trim(); shown = 60; redrawList();
    if (pq.text && !db.restLoaded) loadRest().then(() => redrawList()).catch(() => {});
  } });
  return [clocks(), up.length > 0 && hero(up[0]),
    h('h2', { class: up.length ? '' : 'first' }, t('list.title')), filters(), field(t('find.label'), inp), list,
    result.failed.length > 0 && h('p', { class: 'hint' }, t('list.failed', { names: result.failed.map((n) => nameOf(db.byId.get(n))).join(', ') })), dataLine()];
}

// ---------------------------------------------------------------- one pass
const EDIT = { freq: [1e6, 'MHz'], bw: [1e3, 'kHz'], rate: [1e6, 'MS/s'], arm: [0.01, 'cm'] };
function row(key, label, auto, show, over, ovrKey) {
  // auto: {v, basis}; over: has a saved value
  const cell = h('div', { class: 'set' });
  const put = (v) => {
    const o = { ...(state.ovr[ovrKey] || {}) };
    if (v === undefined) delete o[key]; else o[key] = v;
    save({ ovr: { ...state.ovr, [ovrKey]: o } }); render(true);
  };
  const edit = () => {
    const [f, unit] = EDIT[key] || [];
    const i = h('input', { type: 'text', inputmode: f ? 'decimal' : 'text', 'aria-label': unit ? `${label} (${unit})` : label, value: auto.v === null || auto.v === undefined ? '' : f ? Number((auto.v / f).toFixed(6)) : auto.text || auto.v });
    const err = h('span', { class: 'hint bad' });
    cell.replaceChildren(h('form', { class: 'edit', onsubmit: (e) => {
      e.preventDefault(); const x = i.value.trim();
      if (!x) { put(undefined); return; }
      if (!f) { put(x); return; }
      const v = Number(x.replace(',', '.')) * f;
      if (v > 0) put(v); else err.textContent = t('set.badNumber');
    } }, h('span', { class: 'lab' }, unit ? `${label} (${unit})` : label), i, h('div', { class: 'row' }, h('button', { class: 'btn' }, t('save')), h('button', { type: 'button', class: 'btn ghost', onclick: () => render(true) }, t('cancel'))), err));
    i.focus(); i.select();
  };
  cell.append(h('div', { class: 'set-l' }, h('span', { class: 'lab' }, label),
    h('span', { class: `val${auto.v === null || auto.v === undefined ? ' unknown' : ''}` }, auto.v === null || auto.v === undefined ? t('unknown') : show(auto.v)),
    auto.basis && h('span', { class: 'hint' }, t(auto.basis.k, vars(auto.basis)))),
  h('div', { class: 'set-b' }, over && h('button', { type: 'button', class: 'link', onclick: () => put(undefined) }, t('set.reset')), h('button', { type: 'button', class: 'link', 'aria-label': t('set.editName', { name: label }), onclick: edit }, t('set.edit'))));
  return cell;
}

function passView([n, at]) {
  const s = db.byId.get(Number(n));
  const back = h('a', { class: 'back', href: '#/' }, t('back'));
  if (!s) return [back, h('p', { class: 'empty' }, t('sat.missing'))];
  let p;
  if (at === 'now') {
    const l = s.gp && look(recOf(s), observer(state.loc), now());
    if (l) p = { n: s.n, always: true, aos: now(), tca: now(), los: now() + 600e3, azAos: l.az, azTca: l.az, azLos: l.az, maxEl: l.el };
  } else p = [...result.passes, ...(satPasses.n === s.n ? satPasses.list : [])].filter((x) => x.n === s.n).sort((a, b) => Math.abs(a.aos - at) - Math.abs(b.aos - at)).find((x) => Math.abs(x.aos - at) < 20 * 60e3);
  if (!p) return [back, h('p', { class: 'empty' }, t(busy ? 'list.working' : 'pass.gone'))];

  const pts = ptsOf(s, p, 80); const pl = plan(s, p, pts); const obs = observer(state.loc); const rec = recOf(s);
  const type = state.ant.type; const adv = antennaAdvice(type, pl ? pl.freq.v : 137e6, pts, p);
  const sky = p.always ? null : skyPlot(pts, p, { live: true, arms: pl && adv.arms });
  const age = (now() - epochMs(s.gp)) / 86400e3;
  tick = () => sky?.setNow(live(p) ? look(rec, obs, now()) : null);
  const out = [back, clocks(), h('header', { class: 'title' }, h('h1', {}, nameOf(s)), star(s)),
    h('p', { class: 'sub' }, h('a', { href: `#/sat/${s.n}` }, t('sat.number', { n: s.n })), otherNames(s).map((x) => `, ${x}`)), withHistory(s, 'p', (x, at) => summary(s, x, at)), known(s), !p.always && alertButton(s, sync)];
  if (p.always) out.push(h('p', {}, t('always.at', { az: bearing(p.azAos) }), `, ${t('p.elevation')} ${deg(p.maxEl)}`));
  else {
    const o = overlaps(p);
    out.push(h('section', { class: `hero slim${live(p) ? ' live' : ''}` },
      h('div', { class: 'hero-text' },
        h('p', { class: 'count' }, h('span', { class: 'count-l' }, t(p.los < now() ? 'next.over' : live(p) ? 'next.ends' : 'next.starts')), ' ', p.los > now() ? until(live(p) ? p.los : p.aos) : ''),
        h('p', { class: 'sub' }, `${day(p.aos)}, ${t(`light.${lightOf(p)}`)}`),
        h('table', { class: 'tab' }, h('thead', {}, h('tr', {}, ['', t(inUtc() ? 'p.utc' : 'p.local'), t('p.azimuth'), t('p.elevation')].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, [['start', p.aos, p.azAos, p.openStart ? null : 0], ['peak', p.tca, p.azTca, p.maxEl], ['end', p.los, p.azLos, 0]].map(([k, ms, az, el]) => h('tr', {}, h('th', { scope: 'row' }, t(`p.${k}`)), h('td', {}, time(ms, true), !inUtc() && h('span', { class: 'tab-utc' }, `${utcTime(ms, true)} ${t('p.utc')}`)), h('td', {}, `${deg(az)} ${compass(az)}`), h('td', {}, el === null ? '' : deg(el)))))),
        h('p', { class: 'sub' }, t('p.lasts', { d: span(p.los - p.aos) }), ', ', state.tz.replaceAll('_', ' '))),
      h('div', { class: 'hero-sky' }, sky, h('p', { class: 'hint' }, t(adv.arms && pl ? 'sky.noteArms' : 'sky.note')))));
    if (o.length) out.push(h('h2', {}, t('p.overlapTitle')), h('ul', { class: 'plain' }, o.map((q) => h('li', {}, h('a', { href: href(q) }, nameOf(db.byId.get(q.n))), `, ${time(q.aos)}–${time(q.los)}, ${deg(q.maxEl)}`))));
  }
  if (pl) out.push(expectBox(s, pl.tx, { light: lightOf(p), more: true }));
  out.push(h('h2', {}, t('set.title')));
  if (!pl) out.push(h('p', { class: 'empty' }, t('tx.noneLong')));
  else {
    const o = state.ovr[pl.key] || {};
    const event = eventAt(s, p.tca);
    const opts = orderTx(s, env(), p.tca).map((x) => [x.id, `${mhz(centre(x))} ${x.m || '?'}: ${x.d}${x.on ? '' : ` (${t('tx.off')})`}`]);
    out.push(field(t('tx.pick'), select(opts, pl.tx.id, (id) => { save({ txSel: { ...state.txSel, [s.n]: id } }); render(true); }), t('tx.updated', { date: pl.tx.up || '?' })),
      event && h('p', { class: 'note' }, t('event.on', { name: event.name, a: event.start, b: event.end }), ' ', event.source && link(event.source, t('source'))),
      h('ul', { class: 'warns' }, pl.warn.map(warning)),
      h('div', { class: 'sets' },
        row('freq', t('set.freq'), pl.freq, mhz, pl.freq.over, pl.key),
        row('mode', t('set.mode'), pl.mode, (v) => v, pl.mode.over, pl.key),
        row('bw', t('set.bw'), pl.bw, width, pl.bw.over, pl.key),
        row('rate', t('set.rate'), pl.rate, rateText, pl.rate.over, pl.key),
        row('pipe', t(state.sw.kind === 'receiver' ? 'set.demod' : 'set.pipe'), pl.pipe, (v) => v, pl.pipe.over, pl.key),
        row('gain', t('set.gain'), pl.gain, (v) => v, pl.gain.over, pl.key)),
      h('p', { class: 'note' }, t(`lna.${state.rx.lna}.note`), ' ', state.rx.lna === 'bias' ? t('lna.dc') : ''));
    if (pl.tx.ul) out.push(h('p', { class: 'note' }, t('tx.uplink', { f: pl.tx.uh ? `${mhz(pl.tx.ul)} – ${mhz(pl.tx.uh)}` : mhz(pl.tx.ul) }), pl.tx.inv ? ` ${t('tx.invert')}` : ''));

    if (!p.always) {
      const near = pts.reduce((a, b) => (Math.abs(b.t - p.tca) < Math.abs(a.t - p.tca) ? b : a));
      const cols = [pts[0], near, pts.at(-1)]; const sh = (x) => doppler(pl.freq.v, x.rr);
      const rows = Array.from({ length: 11 }, (_, i) => pts[Math.round((i * (pts.length - 1)) / 10)]);
      out.push(h('h2', {}, t('dop.title')), h('p', { class: 'hint' }, t('dop.about', { max: width(pl.maxDop) })),
        h('dl', { class: 'three' }, cols.map((x, i) => h('div', {}, h('dt', {}, t(`p.${['start', 'peak', 'end'][i]}`)), h('dd', {}, h('b', {}, `${sh(x) > 0 ? '+' : ''}${num(sh(x) / 1000, 2)} kHz`), h('span', {}, mhz(Math.round((pl.freq.v + sh(x)) / 10) * 10)))))),
        dopplerPlot(pts, pl.freq.v),
        h('details', {}, h('summary', {}, t('dop.table')), h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': t('dop.table') }, h('table', { class: 'tab tune' }, h('thead', {}, h('tr', {}, [...timeHeads(), t('dop.tune'), t('dop.shift'), t('p.azimuth'), t('p.elevation')].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, rows.map((x) => h('tr', {}, timeCells(x.t), h('td', {}, mhz(Math.round((pl.freq.v + sh(x)) / 10) * 10).replace(' MHz', '')), h('td', {}, num(sh(x) / 1000, 2)), h('td', {}, deg(x.az)), h('td', {}, deg(Math.max(0, x.el))))))))));
    }
    out.push(h('h2', {}, t('adv.title', { type: t(`ant.${type}`) })));
    const rows = [];
    if (adv.arm) rows.push(row('arm', t(type === 'whip' ? 'adv.whipLen' : 'adv.arm'), { v: o.arm ?? adv.arm, basis: { k: o.arm ? 'basis.user' : 'adv.armBasis' } }, (v) => (v >= 1 ? `${num(v, 3)} m` : `${num(v * 100, 1)} cm`), o.arm !== undefined, pl.key));
    if (adv.orient) { const text = adviceText(adv.orient); rows.push(row('orient', t('adv.orient'), { v: o.orient ?? text, basis: { k: o.orient ? 'basis.user' : 'adv.orientBasis' } }, (v) => v, o.orient !== undefined, pl.key)); }
    if (rows.length) out.push(h('div', { class: 'sets' }, rows));
    out.push(h('ul', { class: 'advice' }, adv.lines.map((l) => h('li', {}, adviceText(l)))));
  }
  out.push(h('footer', { class: `data${age > 7 ? ' old' : ''}` }, h('p', {}, t('data.epoch', { age: ago(epochMs(s.gp)) }), age > 7 ? ` ${t('data.epochOld')}` : ''),
    s.sid && h('p', {}, h('a', { href: `https://db.satnogs.org/satellite/${encodeURIComponent(s.sid)}` }, t('sat.db'))),
    pl && ['satdump', 'gr-satellites'].includes(state.sw.id) && h('p', {}, t('data.decoders', { name: state.sw.name, v: cfg.decoders[state.sw.id.replace('-', '')].commit }))));
  return out;
}

// ---------------------------------------------------------------- satellites
const q = { text: '', band: '', mode: '', cat: '', only: true, fav: false, n: 40 };
const modeGroup = (m) => (m || '').split(' ')[0];
function matches() {
  const cat = db.cats.indexOf(q.cat); const band = cfg.antennas.bands.find((b) => b.id === q.band);
  return db.sats.filter((s) => {
    if (q.fav && !state.favs.includes(s.n)) return false;
    if (q.only && !s.tx?.some((x) => x.on)) return false;
    if (cat >= 0 && !s.cat?.includes(cat)) return false;
    if ((band || q.mode) && !s.tx?.some((x) => (!q.only || x.on) && (!band || rangesCover([band.r], centre(x))) && (!q.mode || modeGroup(x.m) === q.mode))) return false;
    return true;
  }).map((s) => [matchText(s, q.text), s]).filter((x) => x[0]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}
function satRow(s) {
  const best = s.tx?.length ? orderTx(s, env(), now()) : [];
  const act = best.filter((x) => x.on); const use = useOf(s, entryOf(db.history, s.n));
  return h('li', { class: 'sat' }, star(s), h('a', { href: `#/sat/${s.n}` }, h('strong', {}, nameOf(s)), h('span', {}, [s.n, ...otherNames(s)].join(', ')), use && h('span', { class: 'p-use' }, use),
    h('span', {}, act.length ? `${act.slice(0, 2).map((x) => `${mhz(centre(x))} ${x.m}`).join(', ')}${act.length > 2 ? ` ${t('sats.more', { n: act.length - 2 })}` : ''}` : t(best.length ? 'sats.offOnly' : 'tx.none')),
    act.length > 0 && h('span', { class: 'p-kind' }, kindName(act[0])), knownShort(s), !s.gp && h('span', { class: 'p-no' }, t('sat.noOrbit'))));
}
function satsView() {
  const list = h('ul', { class: 'sats' }); const count = h('p', { class: 'hint', role: 'status' }); const more = h('div', {}); let restFailed = false;
  const draw = () => {
    const m = matches();
    count.textContent = t(db.restLoaded ? 'sats.count' : restFailed ? 'sats.restFail' : 'sats.countLoading', { n: num(m.length), all: num(db.sats.length) });
    list.replaceChildren(...m.slice(0, q.n).map(satRow));
    more.replaceChildren(...(m.length > q.n ? [h('button', { type: 'button', class: 'btn ghost wide', onclick: () => { q.n += 60; draw(); } }, t('list.more', { n: num(m.length - q.n) }))] : []));
  };
  const set = (patch) => { Object.assign(q, patch, { n: 40 }); draw(); };
  const modes = {};
  for (const s of db.sats) for (const x of s.tx || []) if (x.m) modes[modeGroup(x.m)] = (modes[modeGroup(x.m)] || 0) + 1;
  const cats = db.cats.filter((_, i) => db.sats.some((s) => s.cat?.includes(i)));
  const inp = h('input', { type: 'search', value: q.text, placeholder: t('sats.placeholder'), 'aria-label': t('sats.search'), oninput: () => set({ text: inp.value }) });
  if (!db.history) loadHistory().then(() => { if (list.isConnected) draw(); }).catch(() => {});
  if (!db.restLoaded) loadRest().then(() => { if (list.isConnected) draw(); }).catch(() => { restFailed = true; draw(); });
  draw();
  return [h('h1', {}, t('sats.title')),
    h('section', { class: 'presets' }, h('h2', {}, t('sats.presets')), h('div', { class: 'chips' }, PRESETS.map((c) => check(t(`cat.${c}`), state.presets.includes(c), (on) => { save({ presets: on ? [...state.presets, c] : state.presets.filter((x) => x !== c) }); compute().catch(console.error); }))), h('p', { class: 'hint' }, t('sats.presetHint'))),
    h('h2', {}, t('sats.catalog')), inp,
    h('div', { class: 'grid3' },
      field(t('sats.band'), select([['', t('any')], ...cfg.antennas.bands.map((b) => [b.id, t(`band.${b.id}`)])], q.band, (band) => set({ band }))),
      field(t('sats.mode'), select([['', t('any')], ...Object.keys(modes).sort((a, b) => modes[b] - modes[a]).map((m) => [m, m])], q.mode, (mode) => set({ mode }))),
      field(t('sats.cat'), select([['', t('any')], ...cats.map((c) => [c, t(`cat.${c}`)])], q.cat, (cat) => set({ cat })))),
    h('div', { class: 'chips' }, check(t('sats.only'), q.only, (only) => set({ only })), check(t('sats.fav'), q.fav, (fav) => set({ fav }))),
    count, list, more, dataLine()];
}

const satPasses = { n: null, list: [], always: null, key: '' };
function satView([n]) {
  const s = db.byId.get(Number(n)); const back = h('a', { class: 'back', href: '#/sats' }, t('back'));
  if (!s) {
    if (!db.restLoaded) { loadRest().then(() => render(true)).catch(() => {}); return [back, h('p', { class: 'empty' }, t('list.working'))]; }
    return [back, h('p', { class: 'empty' }, t('sat.missing'))];
  }
  const box = h('div', {}, h('p', { class: 'hint' }, t('list.working')));
  const show = () => {
    const l = satPasses.list.filter((p) => p.los > now());
    box.replaceChildren(satPasses.always ? h('p', {}, h('a', { href: `#/pass/${s.n}/now` }, t('always.at', { az: bearing(satPasses.always.az) }))) : l.length ? h('ul', { class: 'passes' }, l.map((p) => h('li', {}, h('a', { class: 'pass', href: href(p) }, h('span', { class: 'p-time' }, h('b', {}, time(p.aos)), h('span', {}, time(p.los))), h('span', { class: 'p-main' }, h('strong', {}, day(p.aos)), utcLine(p), h('span', {}, `${dirs(p)}, ${t(`light.${lightOf(p)}`).toLowerCase()}`)), h('span', { class: 'p-el' }, h('b', {}, deg(p.maxEl))))))) : h('p', { class: 'hint' }, t('list.none')));
  };
  if (s.gp) search([s], state.hours, state.minEl).then((r) => { Object.assign(satPasses, { n: s.n, list: r.passes, always: r.always[0] || null }); show(); }).catch(() => box.replaceChildren(h('p', {}, t('err.calc'))));
  else box.replaceChildren(h('p', { class: 'hint' }, t('sat.noOrbit')));
  const txs = s.tx?.length ? orderTx(s, env(), now()) : [];
  return [back, h('header', { class: 'title' }, h('h1', {}, nameOf(s)), star(s)),
    h('p', { class: 'sub' }, [...new Set([t('sat.number', { n: s.n }), ...otherNames(s), ...(s.alt || '').split(', ')])].filter((x) => x && x !== nameOf(s)).join(', ')), known(s),
    s.gp && alertButton(s, sync), withHistory(s, 'div', (x, at) => storyBox(s, x, at)), txs.length > 0 && expectBox(s, txs[0]),
    h('h2', {}, t('sat.passes')), box,
    h('h2', {}, t('sat.tx')), txs.length ? [h('p', { class: 'hint' }, t('warn.active')), h('ul', { class: 'txs' }, txs.map((x) => h('li', { class: x.on ? '' : 'off' }, h('b', {}, x.hi ? `${mhz(x.f)} – ${mhz(x.hi)}` : mhz(centre(x))), h('span', {}, [x.m || t('unknown'), x.b && t('tx.baud', { b: num(x.b) }), t(x.on ? 'tx.on' : 'tx.off')].filter(Boolean).join(', ')), h('span', { class: 'p-kind' }, kindName(x)), h('span', {}, x.d), x.on && lastHeard(s, x) && h('span', { class: 'hint' }, lastHeard(s, x)), h('span', { class: 'hint' }, t('tx.updated', { date: x.up || '?' })))))] : h('p', { class: 'hint' }, t('tx.noneLong')),
    h('footer', { class: 'data' }, s.gp && h('p', {}, t('data.epoch', { age: ago(epochMs(s.gp)) })), s.sid && h('p', {}, h('a', { href: `https://db.satnogs.org/satellite/${encodeURIComponent(s.sid)}` }, t('sat.db'))))];
}

// ---------------------------------------------------------------- sync
let stale = false; let form = null; let alerts = null;
const typing = () => !!document.activeElement?.closest('main input, main select, main form');
const sync = createSync({
  store: syncStore, read: () => reread(), isSetUp: () => state.setup,
  apply: (patch) => { save(patch, true); stale = true; },
  onStatus: () => { form?.refresh?.(); alerts?.refresh(); if (stale) refreshAfterSync(); },
});
onSave((keys) => { if (keys.some((k) => SYNCED.includes(k) || k === 'setup')) sync.later(); });
/** Shows values that arrived by sync, but never while the user is filling something in. */
function refreshAfterSync() {
  if (!state.setup) { if (sync.info().status !== 'busy') { stale = false; if (allReady()) finishSetup(); else { step = 0; render(); } } return; }
  if (typing()) return;
  stale = false;
  const go = () => { render(true); compute().catch(console.error); };
  if (state.favs.some((n) => !db.byId.has(n))) loadRest().catch(console.error).then(go); else go();
}
addEventListener('storage', (e) => { if (e.key === 'sat-schedule.v1' && e.newValue) { reread(); stale = true; if (state.setup) refreshAfterSync(); } });
addEventListener('online', () => sync.later());
document.addEventListener('visibilitychange', () => { if (document.hidden) sync.flush(); else if (state.setup) sync.run(); });

// ---------------------------------------------------------------- settings and setup
const STEPS = ['loc', 'rx', 'ant', 'sw', 'sats'];
function setTheme(theme) {
  save({ theme }); document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]').content = theme === 'red' ? '#000000' : '#10171f';
  document.getElementById('night').setAttribute('aria-pressed', theme === 'red');
}
function settingsView() {
  const changed = () => { head(); compute().catch(console.error); };
  const msg = h('p', { class: 'msg', role: 'status' });
  const m = db.meta;
  const refresh = h('button', { type: 'button', class: 'btn ghost', onclick: async () => {
    refresh.disabled = true; msg.textContent = t('data.refreshing');
    const r = await refreshFavourites();
    msg.textContent = r.error ? t('data.refreshFail', { e: r.error, n: r.done }) : r.due ? t('data.refreshed', { n: r.done }) : t('data.refreshRecent');
    refresh.disabled = false; if (r.done) changed();
  } }, t('data.refresh'));
  const n = Object.values(state.ovr).filter((o) => Object.keys(o).length).length;
  return [h('h1', {}, t('settings.title')), h('p', { class: 'hint' }, t('settings.saved')),
    STEPS.slice(0, 4).map((k) => h('section', { class: 'panel' }, h('h2', {}, t(`step.${k}`)), editors[k](changed))),
    h('section', { class: 'panel' }, h('h2', {}, t('sync.title')), form = syncForm(sync)),
    h('section', { class: 'panel' }, h('h2', {}, t('alert.heading')), alerts = alertForm(sync, (x) => (db.byId.get(x) ? nameOf(db.byId.get(x)) : `#${x}`))),
    h('section', { class: 'panel' }, h('h2', {}, t('data.title')),
      h('table', { class: 'tab' }, h('tbody', {}, [['data.orbitsRow', 'gp'], ['data.radioRow', 'tx'], ['data.heardRow', 'ob']].filter(([, id]) => m.sources[id]).map(([k, id]) => h('tr', {}, h('th', { scope: 'row' }, t(k)), h('td', {}, h('a', { href: m.sources[id].url }, m.sources[id].name)), h('td', {}, `${stamp(Date.parse(m.sources[id].fetchedAt))}, ${ago(Date.parse(m.sources[id].fetchedAt))}`))))),
      h('p', { class: 'hint' }, t('data.refreshHint', { n: FRESH_MAX })), refresh, msg),
    h('section', { class: 'panel' }, h('h2', {}, t('settings.mine')), h('p', { class: 'hint' }, t('settings.overrides', { n })),
      n > 0 && h('button', { type: 'button', class: 'btn ghost', onclick: () => { if (confirm(t('settings.clearAsk'))) { save({ ovr: {}, txSel: {} }); render(true); } } }, t('settings.clear')),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { if (confirm(t('settings.resetAsk'))) { reset(); location.hash = ''; location.reload(); } } }, t('settings.reset'))),
    h('section', { class: 'panel' }, h('h2', {}, t('privacy.title')), h('p', { class: 'hint' }, t('privacy.text')), h('p', { class: 'hint' }, t('credits')), h('p', { class: 'hint' }, t('credits.licences'), ' ', [link(GCAT, 'GCAT'), link('https://satnogs.org/', 'SatNOGS'), link('https://en.wikipedia.org/', 'Wikipedia'), link('https://www.wikidata.org/', 'Wikidata'), link('https://open-meteo.com/', 'Open-Meteo'), licence('CC BY-SA 4.0'), licence('CC BY 4.0')].flatMap((x, i) => (i ? [', ', x] : [x])), '.'))];
}
const allReady = () => STEPS.every((k) => ready[k]());
function finishSetup() {
  save({ setup: true }); location.hash = state.presets.length || state.favs.length ? '#/' : '#/sats'; render(); compute().catch(console.error);
}
function setupView() {
  const last = () => step === STEPS.length - 1 || (sync.info().on && allReady()); // the rest arrived by sync
  const k = STEPS[step];
  const next = h('button', { type: 'button', class: 'btn', onclick: () => {
    if (last()) finishSetup(); else { step++; render(); }
  } });
  const need = h('p', { class: 'hint' });
  const upd = () => { next.textContent = t(last() ? 'setup.done' : 'setup.next'); next.disabled = !ready[k](); need.textContent = ready[k]() ? '' : t(`need.${k}`); head(); };
  const synced = sync.info().on;
  const ed = editors[k](upd); upd();
  return [step === 0 && h('p', { class: 'intro' }, t('setup.intro')),
    h('p', { class: 'over' }, t('setup.step', { a: step + 1, b: STEPS.length })), h('h1', {}, t(`step.${k}`)), h('p', { class: 'hint' }, t(`step.${k}.about`)), ed, need,
    step === 0 && (synced ? h('p', { class: 'hint' }, t(state.rx ? 'sync.arrived' : 'sync.empty')) : h('details', {}, h('summary', {}, t('sync.already')), form = syncForm(sync))),
    h('div', { class: 'row end' }, step > 0 && h('button', { type: 'button', class: 'btn ghost', onclick: () => { step--; render(); } }, t('back')), next)];
}

// ---------------------------------------------------------------- frame
const route = () => { const [r, ...a] = location.hash.replace(/^#\/?/, '').split('/'); return [r || 'home', a]; };
function head() { document.getElementById('where').textContent = state.loc ? state.loc.name : ''; }
function render(keep) {
  if (!db.meta) return; // still loading
  tick = null; head();
  const [r, a] = route(); const y = scrollY;
  nav.hidden = !state.setup;
  let body;
  try { body = !state.setup ? setupView() : r === 'pass' ? passView(a) : r === 'sats' ? satsView() : r === 'sat' ? satView(a) : r === 'settings' ? settingsView() : passesView(); } catch (e) { console.error(e); body = [h('p', { class: 'empty' }, t('err.view'))]; }
  main.replaceChildren(...body.flat(Infinity).filter(Boolean));
  for (const x of nav.querySelectorAll('a')) { const on = x.dataset.r === (r === 'sat' ? 'sats' : r === 'pass' ? 'home' : r); if (on) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); }
  scrollTo(0, keep === true ? y : 0);
  tick?.();
}
let current = ''; let lastSync = 0;
setInterval(() => {
  document.querySelectorAll('[data-clock]').forEach((e) => { e.textContent = clockText[e.dataset.clock](); });
  document.querySelectorAll('[data-until]').forEach((e) => { e.textContent = span(Number(e.dataset.until) - now()); });
  tick?.();
  if (!state.setup || busy) return;
  if (stale) refreshAfterSync();
  if (sync.info().on && !document.hidden && now() - lastSync > 5 * 60e3) { lastSync = now(); sync.run(); }
  // Redraw the home page when a pass starts or ends.
  const u = upcoming()[0]; const c = u ? `${u.n}${u.aos}${live(u)}` : '';
  if (c !== current) { current = c; if (route()[0] === 'home' && !main.contains(document.activeElement?.closest('input,select'))) render(true); }
  if (now() - result.at > 30 * 60e3 && !document.hidden) compute().catch(console.error);
}, 1000);

async function start() {
  await loadText();
  document.title = t('app.title');
  document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = t(e.dataset.t); });
  document.querySelectorAll('[data-t-label]').forEach((e) => e.setAttribute('aria-label', t(e.dataset.tLabel)));
  setTheme(state.theme);
  document.getElementById('night').onclick = () => setTheme(state.theme === 'red' ? 'dark' : 'red');
  try { await Promise.all([loadConfig(), loadCore()]); } catch (e) {
    console.error(e); main.replaceChildren(h('div', { class: 'empty' }, h('p', {}, t('err.data')), h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, t('err.retry')))); return;
  }
  addEventListener('hashchange', () => { render(); if (state.setup && route()[0] === 'home') compute().catch(console.error); });
  if (state.setup && state.favs.some((n) => !db.byId.has(n))) await loadRest().catch(console.error);
  render();
  if (state.setup) compute().catch(console.error);
  nameLocation().then((ok) => { if (ok) head(); }).catch(() => {});
  // Fetch the rest of the catalogue once idle so it's there offline too.
  setTimeout(() => { loadRest().catch(() => {}); loadHistory().catch(() => {}); }, 4000);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('No offline support:', e.message));
start();
