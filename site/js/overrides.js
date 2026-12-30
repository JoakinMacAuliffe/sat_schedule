// Hand-written corrections from config/satellites.json, keyed by catalogue number. No DOM.
// They are looked up when needed and never written into the snapshot, so refreshing the data
// can't remove them. The format is described in the README.
import { rankTx, canReceive } from './radio.js';

let all = {};
export const setOverrides = (o) => { all = o || {}; };
const of = (s) => all[s.n] || {};

export const nameOf = (s) => of(s).name || s.s || s.c || `#${s.n}`;
/** The database names that differ from the one shown. */
export const otherNames = (s) => [...new Set([s.s, s.c])].filter((x) => x && x !== nameOf(s));

/**
 * How well a satellite matches a search, by number, common name and database names:
 * 0 no, 1 has all the words somewhere, 2 has the whole phrase, 3 is exactly one of its names.
 */
export function matchText(s, query) {
  const plain = (x) => String(x).toLowerCase().replaceAll('-', ' ').trim();
  const q = plain(query); const names = [s.n, of(s).name, s.s, s.c, ...(s.alt || '').split(',')].filter(Boolean).map(plain);
  if (names.includes(q)) return 3;
  if (names.some((x) => x.includes(q))) return 2;
  const hay = names.join(' ');
  return q.split(/\s+/).every((w) => hay.includes(w)) ? 1 : 0;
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
