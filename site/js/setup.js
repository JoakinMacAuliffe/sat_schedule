// Equipment and location forms, shared by first-run setup and Settings. Each saves as you go.
import { placeName } from './places.js';
import { t } from './i18n.js';
import { state, save } from './store.js';
import { h, fill, field, select, check, num } from './ui.js';
import { db } from './data.js';
import { setOverrides } from './overrides.js';

export const cfg = {};
export async function loadConfig() {
  const names = ['receivers', 'antennas', 'software', 'decoders', 'satellites'];
  const all = await Promise.all(names.map(async (n) => (await fetch(`config/${n}.json`)).json()));
  names.forEach((n, i) => { cfg[n] = all[i]; });
  setOverrides(cfg.satellites);
}
export const PRESETS = ['weather', 'amateur', 'stations'];

const number = (v, fn, attrs) => { const i = h('input', { type: 'number', step: 'any', inputmode: 'text', value: v ?? '', ...attrs, onchange: () => fn(i.value === '' ? null : Number(i.value)) }); return i; };
const input = (v, fn, attrs) => { const i = h('input', { type: 'text', value: v ?? '', ...attrs, onchange: () => fn(i.value.trim(), i) }); return i; };
const say = (el, text, bad) => { el.textContent = text; el.classList.toggle('bad', !!bad); };

/** "24-1766, 2400–2500" -> [[24,1766],[2400,2500]]; null if it can't be read. */
export function parseRanges(text) {
  if (!text.trim()) return [];
  const out = text.split(',').map((p) => /^\s*(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*$/.exec(p));
  return out.every((m) => m && Number(m[2]) > Number(m[1])) ? out.map((m) => [Number(m[1]), Number(m[2])]) : null;
}
export function parseRates(text) {
  if (!text.trim()) return [];
  const out = text.split(',').map(Number);
  return out.every((x) => x > 0) ? out : null;
}
const showRanges = (r) => (r || []).map((x) => x.join('-')).join(', ');

export const ready = {
  loc: () => !!state.loc, rx: () => !!state.rx?.name && state.rx.ranges.length > 0,
  ant: () => !!state.ant && state.ant.ranges.length > 0, sw: () => !!state.sw, sats: () => true,
};

/**
 * Replaces "My location" with the name of the nearest town, or with the coordinates if there's none.
 * Without a connection it stays as it is, and the next visit tries again.
 */
export async function nameLocation() {
  const L = state.loc;
  if (L?.name !== t('loc.mine')) return false;
  const p = await placeName(L.lat, L.lon);
  if (state.loc.name !== L.name || state.loc.lat !== L.lat || state.loc.lon !== L.lon) return false; // changed meanwhile
  save({ loc: { ...state.loc, name: p ? (p.near ? t('loc.near', { name: p.name }) : p.name) : `${num(L.lat, 3)}, ${num(L.lon, 3)}` } });
  return true;
}

function locEditor(changed) {
  const box = h('div', { class: 'editor' });
  const msg = h('p', { class: 'msg', role: 'status' });
  const results = h('div', { class: 'choices' });
  const set = (loc, tz) => { save({ loc, ...(tz ? { tz } : {}) }); draw(); changed(); };

  const find = async (ev) => {
    ev.preventDefault();
    const q = box.querySelector('[name=q]').value.trim();
    if (q.length < 2) return;
    say(msg, t('loc.searching')); results.replaceChildren();
    try {
      const u = new URL('https://geocoding-api.open-meteo.com/v1/search');
      u.search = new URLSearchParams({ name: q, count: 8, format: 'json' });
      const r = await fetch(u, { signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error();
      const rows = (await r.json()).results || [];
      say(msg, rows.length ? '' : t('loc.none', { q }));
      results.replaceChildren(...rows.map((p) => h('button', { type: 'button', class: 'choice', onclick: () => { results.replaceChildren(); set({ name: p.name, lat: p.latitude, lon: p.longitude, alt: p.elevation ?? 0 }, p.timezone); } },
        h('strong', {}, p.name), h('span', {}, [p.admin1, p.country].filter(Boolean).join(', ')))));
    } catch { say(msg, t('loc.searchFail'), true); }
  };
  const locate = () => {
    if (!navigator.geolocation) { say(msg, t('loc.geoNone'), true); return; }
    say(msg, t('loc.locating'));
    navigator.geolocation.getCurrentPosition(({ coords: c }) => {
      say(msg, c.altitude === null ? t('loc.noAlt') : '');
      set({ name: t('loc.mine'), lat: Number(c.latitude.toFixed(4)), lon: Number(c.longitude.toFixed(4)), alt: Math.round(c.altitude || 0) }, Intl.DateTimeFormat().resolvedOptions().timeZone);
      nameLocation().then((ok) => { if (ok) { draw(); changed(); } }).catch((e) => console.warn('No place name:', e.message));
    }, (e) => say(msg, t(e.code === 1 ? 'loc.denied' : 'loc.geoFail'), true), { timeout: 15000, maximumAge: 600000 });
  };
  const lookupAlt = async () => {
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${state.loc.lat}&longitude=${state.loc.lon}`, { signal: AbortSignal.timeout(12000) });
      const e = (await r.json()).elevation?.[0];
      if (typeof e !== 'number') throw new Error();
      say(msg, ''); set({ ...state.loc, alt: Math.round(e) });
    } catch { say(msg, t('loc.altFail'), true); }
  };
  const manual = () => {
    const v = (n) => { const x = box.querySelector(`[name=${n}]`).value.trim().replace(',', '.'); return x === '' ? NaN : Number(x); };
    const lat = v('lat'); const lon = v('lon'); const alt = v('alt');
    if (Number.isNaN(lat) || Number.isNaN(lon)) return;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) { say(msg, t('loc.range'), true); return; }
    say(msg, '');
    const moved = lat !== state.loc?.lat || lon !== state.loc?.lon;
    set({ name: moved ? `${num(lat, 3)}, ${num(lon, 3)}` : state.loc.name, lat, lon, alt: Number.isNaN(alt) ? 0 : alt });
  };
  function draw() {
    const L = state.loc;
    const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
    const list = [...new Set(['UTC', state.tz, ...zones])];
    fill(box, 
      h('form', { class: 'row', role: 'search', onsubmit: find }, h('input', { type: 'search', name: 'q', placeholder: t('loc.placeholder'), 'aria-label': t('loc.search'), autocomplete: 'off' }), h('button', { class: 'btn' }, t('loc.search'))),
      results,
      h('button', { type: 'button', class: 'btn ghost', onclick: locate }, t('loc.use')), msg,
      h('div', { class: 'grid3' },
        field(t('loc.lat'), h('input', { name: 'lat', type: 'text', inputmode: 'text', value: L?.lat ?? '', onchange: manual })),
        field(t('loc.lon'), h('input', { name: 'lon', type: 'text', inputmode: 'text', value: L?.lon ?? '', onchange: manual })),
        field(t('loc.alt'), h('input', { name: 'alt', type: 'text', inputmode: 'text', value: L?.alt ?? '', onchange: manual }))),
      L && h('p', { class: 'now' }, t('loc.current', { name: L.name }), ' ', h('button', { type: 'button', class: 'link', onclick: lookupAlt }, t('loc.altLookup'))),
      field(t('loc.tz'), select(list.map((z) => [z, z.replaceAll('_', ' ')]), state.tz, (tz) => { save({ tz }); changed(); }), t('loc.tzHint')));
  }
  draw();
  return box;
}

function rxEditor(changed) {
  const box = h('div', { class: 'editor' });
  const put = (patch, redraw) => { save({ rx: { ...state.rx, ...patch } }); if (redraw) draw(); changed(); };
  const parsed = (key, parse) => (text, el) => { const v = parse(text); el.setAttribute('aria-invalid', v === null); if (v !== null) put({ [key]: v }); };
  function draw() {
    const r = state.rx;
    fill(box, 
      field(t('rx.profile'), select([...(r ? [] : [['', t('choose')]]), ...cfg.receivers.map((p) => [p.id, p.name || t('custom')])], r?.id ?? '', (id) => {
        const { src, ...p } = cfg.receivers.find((x) => x.id === id);
        save({ rx: { lna: 'none', ...structuredClone(p), name: p.name || t('rx.mine') } }); draw(); changed();
      }), t('rx.profileHint')),
      r && [
        field(t('rx.name'), input(r.name, (name) => put({ name }))),
        field(t('rx.kind'), select([['iq', t('rx.iq')], ['audio', t('rx.audio')]], r.kind, (kind) => put({ kind }, true))),
        field(t('rx.ranges'), input(showRanges(r.ranges), parsed('ranges', parseRanges), { placeholder: '24-1766' }), t('ranges.hint')),
        r.kind === 'iq' && field(t('rx.rates'), input(r.rates.join(', '), parsed('rates', parseRates), { placeholder: '1.024, 2.4' }), t('rx.ratesHint')),
        field(t('rx.gain'), input(r.gain, (gain) => put({ gain })), t('rx.gainHint')),
        check(t('rx.bias'), r.bias, (bias) => put({ bias }, true)),
        field(t('rx.lna'), select([['none', t('lna.none')], ...(r.bias ? [['bias', t('lna.bias')]] : []), ['own', t('lna.own')]], r.lna, (lna) => put({ lna }))),
      ]);
  }
  draw();
  return box;
}

function antEditor(changed) {
  const box = h('div', { class: 'editor' });
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const put = (patch, redraw = true) => { save({ ant: { type: 'custom', ranges: [], ...state.ant, ...patch } }); if (redraw) draw(); changed(); };
  function draw() {
    const a = state.ant;
    const extra = (a?.ranges || []).filter((r) => !cfg.antennas.bands.some((b) => same(b.r, r)));
    fill(box, 
      field(t('ant.type'), select([...(a ? [] : [['', t('choose')]]), ...cfg.antennas.types.map((x) => [x, t(`ant.${x}`)])], a?.type ?? '', (type) => put({ type }))),
      a && [
        h('p', { class: 'hint' }, t(`ant.${a.type}.about`)),
        h('fieldset', {}, h('legend', {}, t('ant.bands')), cfg.antennas.bands.map((b) => check(`${t(`band.${b.id}`)} (${b.r.join('–')} MHz)`, a.ranges.some((r) => same(r, b.r)),
          (on) => put({ ranges: on ? [...a.ranges, b.r] : a.ranges.filter((r) => !same(r, b.r)) })))),
        field(t('ant.other'), input(showRanges(extra), (text, el) => {
          const v = parseRanges(text); el.setAttribute('aria-invalid', v === null);
          if (v) put({ ranges: [...state.ant.ranges.filter((r) => !extra.some((e) => same(e, r))), ...v] });
        }, { placeholder: '118-137' }), t('ranges.hint')),
      ]);
  }
  draw();
  return box;
}

function swEditor(changed) {
  const box = h('div', { class: 'editor' });
  function draw() {
    const w = state.sw;
    fill(box, 
      field(t('sw.pick'), select([...(w ? [] : [['', t('choose')]]), ...cfg.software.map((p) => [p.id, p.id === 'none' ? t('sw.noneName') : p.name || t('custom')])], w?.id ?? '', (id) => {
        const p = cfg.software.find((x) => x.id === id);
        save({ sw: { ...p, name: p.name || (id === 'custom' ? t('sw.mine') : '') } }); draw(); changed();
      }), t('sw.hint')),
      w?.id === 'custom' && field(t('sw.name'), input(w.name, (name) => { save({ sw: { ...state.sw, name } }); changed(); })));
  }
  draw();
  return box;
}

function satsEditor(changed) {
  const n = (c) => db.sats.filter((s) => s.cat?.includes(db.cats.indexOf(c)) && s.gp && s.tx?.some((x) => x.on)).length;
  return h('div', { class: 'editor' }, h('p', { class: 'hint' }, t('sats.presetHint')),
    PRESETS.map((c) => check(`${t(`cat.${c}`)} (${n(c)})`, state.presets.includes(c), (on) => { save({ presets: on ? [...state.presets, c] : state.presets.filter((x) => x !== c) }); changed(); })));
}

export const editors = { loc: locEditor, rx: rxEditor, ant: antEditor, sw: swEditor, sats: satsEditor };
export const numberInput = number;
