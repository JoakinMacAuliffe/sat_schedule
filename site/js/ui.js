// Small DOM and formatting helpers. Text always goes in as text nodes, never as HTML.
import { t, lang } from './i18n.js';
import { state } from './store.js';

const SVG = 'http://www.w3.org/2000/svg';
function make(el, attrs, kids) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...nodes(kids));
  return el;
}
const nodes = (kids) => kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false).map((x) => (x instanceof Node ? x : String(x)));
/** Replaces an element's content; accepts nested lists and skips empty values, like h(). */
export const fill = (el, ...kids) => el.replaceChildren(...nodes(kids));
export const h = (tag, attrs, ...kids) => make(document.createElement(tag), attrs, kids);
export const s = (tag, attrs, ...kids) => make(document.createElementNS(SVG, tag), attrs, kids);

const fmt = (o) => new Intl.DateTimeFormat(lang, { timeZone: state.tz, ...o });
export const time = (ms, sec) => fmt({ hour: '2-digit', minute: '2-digit', second: sec ? '2-digit' : undefined, hourCycle: 'h23' }).format(ms);
export const day = (ms) => fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(ms);
export const stamp = (ms) => fmt({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

// UTC next to the chosen time zone, with its date when that is a different day there.
const utc = (o) => new Intl.DateTimeFormat(lang, { ...o, timeZone: 'UTC' });
const YMD = { year: 'numeric', month: 'numeric', day: 'numeric' };
export const inUtc = () => ['UTC', 'Etc/UTC'].includes(state.tz);
export const utcTime = (ms, sec) => utc({ hour: '2-digit', minute: '2-digit', second: sec ? '2-digit' : undefined, hourCycle: 'h23' }).format(ms);
export const utcDate = (ms) => (fmt(YMD).format(ms) === utc(YMD).format(ms) ? '' : `${utc({ day: 'numeric', month: 'short' }).format(ms)}, `);
export const utcRange = (a, b) => (inUtc() ? null : `${utcDate(a)}${utcTime(a)}–${utcTime(b)} ${t('p.utc')}`);

const two = (x) => String(x).padStart(2, '0');
export function span(ms) {
  const x = Math.max(0, Math.round(ms / 1000)); const d = Math.floor(x / 86400); const hh = Math.floor(x / 3600) % 24;
  const mm = Math.floor(x / 60) % 60; const ss = x % 60;
  return d ? `${d}d ${two(hh)}:${two(mm)}:${two(ss)}` : hh ? `${hh}:${two(mm)}:${two(ss)}` : `${mm}:${two(ss)}`;
}
export function ago(ms) {
  const m = Math.max(0, (Date.now() - ms) / 60e3);
  if (m < 60) return t('ago.min', { n: Math.round(m) });
  if (m < 48 * 60) return t('ago.h', { n: Math.round(m / 60) });
  return t('ago.d', { n: Math.round(m / 1440) });
}
export const num = (x, d = 0) => new Intl.NumberFormat(lang, { maximumFractionDigits: d, minimumFractionDigits: 0 }).format(x);
export const mhz = (hz) => `${new Intl.NumberFormat(lang, { minimumFractionDigits: 3, maximumFractionDigits: 6, useGrouping: false }).format(hz / 1e6)} MHz`;
export const width = (hz) => (hz >= 1e6 ? `${num(hz / 1e6, 3)} MHz` : hz >= 1000 ? `${num(hz / 1000, 2)} kHz` : `${num(hz)} Hz`);
export const rateText = (r) => (r >= 1e6 ? `${num(r / 1e6, 3)} MS/s` : `${num(r / 1e3, 1)} kS/s`);
export const deg = (x) => `${num(x)}°`;
const PTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (az) => t(`dir.${PTS[Math.round(az / 22.5) % 16]}`);

/** Links to the licences of the data, which ask for this. */
const CC = { 'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/' };
export const licence = (name) => h('a', { href: CC[name], rel: 'license noopener' }, name);
export const GCAT = 'https://planet4589.org/space/gcat/';

export const field = (label, control, hint) => h('label', { class: 'field' }, h('span', { class: 'lab' }, label), control, hint && h('span', { class: 'hint' }, hint));
export const select = (opts, value, onpick, attrs) => {
  const el = h('select', { ...attrs, onchange: () => onpick(el.value) }, opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
  return el;
};
export const check = (label, on, fn) => { const i = h('input', { type: 'checkbox', checked: on, onchange: () => fn(i.checked) }); return h('label', { class: 'check' }, i, h('span', {}, label)); };
