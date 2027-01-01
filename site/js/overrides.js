// Hand-written corrections from config/satellites.json, keyed by catalogue number. No DOM.
// They are looked up when needed and never written into the snapshot, so refreshing the data
// can't remove them. The format is described in the README.
import { rankTx, canReceive } from './radio.js';

let all = {};
export const setOverrides = (o) => { all = o || {}; cache = new WeakMap(); };
const of = (s) => all[s.n] || {};

export const nameOf = (s) => of(s).name || s.s || s.c || `#${s.n}`;
/** The database names that differ from the one shown. */
export const otherNames = (s) => [...new Set([s.s, s.c])].filter((x) => x && x !== nameOf(s));

// "METEOR-M2 4", "Meteor M2-4" and "meteor m 2 4" all become meteor, m, 2, 4.
const parts = (x) => String(x).toLowerCase().match(/\p{L}+|\p{N}+/gu) || [];
let cache = new WeakMap();
const partsOf = (s) => {
  if (!cache.has(s)) cache.set(s, [of(s).name, s.s, s.c, ...(s.alt || '').split(',')].filter(Boolean).map(parts));
  return cache.get(s);
};
/** Whether a name has these parts in a row. The last may be unfinished if `open`; 4 letters or more may start inside a word. */
const has = (name, want, open) => name.some((_, i) => want.every((w, k) => {
  const x = name[i + k]; if (x === undefined) return false;
  const tail = k === 0 && w.length > 3 && /\p{L}/u.test(w) ? x.slice(Math.max(0, x.indexOf(w))) : x;
  return tail === w || (k === want.length - 1 && (open || /\p{L}/u.test(w)) && tail.startsWith(w));
}));

/**
 * How well a satellite matches a search, by number, common name and database names:
 * 0 no, 1 has all the words somewhere, 2 has the whole phrase, 3 is exactly one of its names.
 */
export function matchText(s, query) {
  const text = query.trim(); const want = parts(text); const names = partsOf(s); const id = String(s.n);
  if (!want.length) return text ? 0 : 2;
  if (id === text || names.some((x) => x.join(' ') === want.join(' '))) return 3;
  if ((/^\d+$/.test(text) && id.startsWith(text)) || names.some((x) => has(x, want, true))) return 2;
  return text.split(/\s+/).map((w) => [w, parts(w)]).every(([w, p]) => !p.length || w === id || names.some((x) => has(x, p, false))) ? 1 : 0;
}

/** {text, date, source}, or null. */
export const warningOf = (s) => of(s).warning || null;

/** A sourced note on what to expect from this satellite: {text, source}, or null. */
export const aboutOf = (s) => of(s).about || null;

/** A sourced text on its history, shown instead of Wikipedia's: {text, source}, or null. */
export const historyOf = (s) => of(s).history || null;
/** Fields of history.json that are wrong for this satellite. */
export const omitOf = (s) => of(s).omit || [];

// A plain date covers the whole UTC day; a full time ("2026-12-31T12:00Z") is used as it is.
const from = (d) => Date.parse(d);
const to = (d) => Date.parse(d) + (d.length === 10 ? 86400e3 - 1 : 0);
export const eventAt = (s, ms) => (of(s).events || []).find((e) => ms >= from(e.start) && ms <= to(e.end)) || null;

const fits = (x, rule) => (rule.mhz === undefined || Math.abs(x.f - rule.mhz * 1e6) < 1000)
  && (rule.mode === undefined || x.m === rule.mode) && (rule.baud === undefined || x.b === rule.baud);

/**
 * Transmitters for a satellite at a given time; the first is the default. A preferred one leads if it's
 * listed active and this equipment can receive it, or if nothing else active can be received either.
 */
export function orderTx(sat, env, ms) {
  const ranked = rankTx(sat, env); const o = of(sat); const event = eventAt(sat, ms);
  const usable = (x) => x.on && canReceive(x, env.rx, env.ant);
  const stuck = !ranked.some(usable);
  const first = [event?.prefer, o.prefer].filter(Boolean)
    .map((rule) => ranked.find((x) => fits(x, rule) && (usable(x) || (stuck && x.on)))).find(Boolean);
  const avoided = (x) => !event && !!o.avoid && fits(x, o.avoid);
  const rest = ranked.filter((x) => x !== first);
  return [...(first ? [first] : []), ...rest.filter((x) => !avoided(x)), ...rest.filter(avoided)];
}
/** The transmitter to use: the user's saved choice if it still exists, otherwise the default. */
export const pickTx = (sat, env, ms, savedId) => { const r = orderTx(sat, env, ms); return r.find((x) => x.id === savedId) || r[0]; };
