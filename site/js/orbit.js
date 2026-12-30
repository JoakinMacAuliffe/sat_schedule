// Orbit maths: element conversion, look angles, pass search, sun elevation. No DOM.
import { json2satrec, propagate, gstime, eciToEcf, ecfToLookAngles } from '../vendor/satellite.js';

const D = Math.PI / 180;
export const C_KM_S = 299792.458;

/** Compact element array (see tools/fetch-data.mjs) -> satellite.js record. */
export function toSatrec(n, g) {
  const rec = json2satrec({
    NORAD_CAT_ID: n, EPOCH: g[0], MEAN_MOTION: g[1], ECCENTRICITY: g[2], INCLINATION: g[3], RA_OF_ASC_NODE: g[4],
    ARG_OF_PERICENTER: g[5], MEAN_ANOMALY: g[6], BSTAR: g[7], MEAN_MOTION_DOT: g[8], MEAN_MOTION_DDOT: g[9],
  });
  rec.periodMin = 1440 / g[1];
  return rec;
}
export const epochMs = (g) => Date.parse(/Z$/.test(g[0]) ? g[0] : `${g[0]}Z`);

export function observer(loc) {
  return { latitude: loc.lat * D, longitude: loc.lon * D, height: (loc.alt || 0) / 1000 };
}

/** Azimuth/elevation in degrees and range in km, or null if the orbit can't be propagated. */
export function look(rec, obs, ms) {
  const when = new Date(ms);
  let pv;
  try { pv = propagate(rec, when); } catch { return null; }
  if (!pv || !pv.position || Number.isNaN(pv.position.x)) return null;
  const a = ecfToLookAngles(obs, eciToEcf(pv.position, gstime(when)));
  return { az: ((a.azimuth / D) % 360 + 360) % 360, el: a.elevation / D, range: a.rangeSat };
}

/** Range rate in km/s (positive = moving away). */
export function rangeRate(rec, obs, ms) {
  const a = look(rec, obs, ms - 500); const b = look(rec, obs, ms + 500);
  return a && b ? b.range - a.range : null;
}
export const doppler = (hz, rr) => (-hz * rr) / C_KM_S;

function bisect(el, lo, hi) { // el(lo) and el(hi) have opposite signs
  const up = el(hi) > 0;
  while (hi - lo > 100) {
    const m = (lo + hi) / 2;
    if ((el(m) > 0) === up) hi = m; else lo = m;
  }
  return Math.round((lo + hi) / 2);
}
function maximise(el, lo, hi) {
  const g = 0.6180339887;
  let a = hi - g * (hi - lo); let b = lo + g * (hi - lo); let fa = el(a); let fb = el(b);
  while (hi - lo > 200) {
    if (fa > fb) { hi = b; b = a; fb = fa; a = hi - g * (hi - lo); fa = el(a); } else { lo = a; a = b; fa = fb; b = lo + g * (hi - lo); fb = el(b); }
  }
  return Math.round((lo + hi) / 2);
}

const H24 = 86400e3;
/**
 * All passes above the horizon that overlap [t0, t1] and peak at or above minEl.
 * Returns { passes, always, failed }. `always` = above the horizon throughout (e.g. geostationary).
 */
export function findPasses(rec, obs, t0, t1, minEl = 0) {
  let failed = false;
  const el = (t) => { const l = look(rec, obs, t); if (!l) { failed = true; return -90; } return l.el; };
  const step = Math.min(120, Math.max(20, rec.periodMin * 60 / 120)) * 1000;

  // If a pass is already under way, step back to its start.
  let start = t0;
  if (el(t0) > 0) {
    while (start > t0 - H24 && el(start) > 0) start -= step;
    if (el(start) > 0 && !failed) {
      let t = t0; const end = Math.max(t1, t0 + H24);
      while (t < end && el(t) > 0) t += step * 5;
      if (t >= end) return { passes: [], always: look(rec, obs, t0), failed };
    }
  }

  // Sample elevation; where a peak falls between samples just below the horizon, refine it.
  const s = [];
  const limit = t1 + H24;
  let p2 = null; let p1 = null;
  for (let t = start; t <= limit; t += step) {
    const p = { t, e: el(t) };
    if (failed) break;
    if (p1 && p2 && p1.e <= 0 && p1.e > -12 && p1.e >= p2.e && p1.e >= p.e) {
      const m = maximise(el, p2.t, p.t); const e = el(m);
      if (e > 0) {
        if (m < p1.t) s.splice(s.length - 1, 0, { t: m, e }); else s.push({ t: m, e });
      }
    }
    s.push(p);
    if (t > t1 && p.e <= 0) break;
    p2 = p1; p1 = p;
  }

  const passes = [];
  let i = 0;
  while (i < s.length) {
    if (s[i].e <= 0) { i++; continue; }
    const first = i;
    while (i < s.length && s[i].e > 0) i++;
    const last = i - 1;
    const openStart = first === 0; const openEnd = i >= s.length;
    const aos = openStart ? s[0].t : bisect(el, s[first - 1].t, s[first].t);
    const los = openEnd ? s[last].t : bisect(el, s[last].t, s[i].t);
    let k = first;
    for (let j = first; j <= last; j++) if (s[j].e > s[k].e) k = j;
    const tca = maximise(el, k > first ? s[k - 1].t : aos, k < last ? s[k + 1].t : los);
    const top = look(rec, obs, tca);
    if (los < t0 || aos > t1 || !top || top.el < minEl) continue;
    passes.push({
      aos, tca, los, maxEl: top.el, azAos: look(rec, obs, aos).az, azTca: top.az, azLos: look(rec, obs, los).az, openStart, openEnd,
    });
  }
  return { passes, always: null, failed };
}

/** Evenly spaced look angles over a pass, with range rate. */
export function track(rec, obs, from, to, points = 60) {
  const out = [];
  for (let i = 0; i <= points; i++) {
    const t = from + ((to - from) * i) / points;
    const l = look(rec, obs, t);
    if (l) out.push({ t, ...l, rr: rangeRate(rec, obs, t) });
  }
  return out;
}

/** Sun elevation in degrees (low-precision almanac formula, good to a small fraction of a degree). */
export function sunElevation(loc, ms) {
  const d = ms / 86400e3 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * D; const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D; const e = (23.439 - 0.00000036 * d) * D;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)); const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = (280.46061837 + 360.98564736629 * d + loc.lon) * D - ra; const la = loc.lat * D;
  return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)) / D;
}
export const light = (sunEl) => (sunEl > -0.833 ? 'day' : sunEl > -6 ? 'twilight' : 'night');
