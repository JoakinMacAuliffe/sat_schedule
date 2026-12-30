// Puts a satellite's facts together from the snapshot and history.json. No DOM.

/** Facts from both files. `omit` lists fields that are wrong for this satellite (config/satellites.json). */
export function factsOf(sat, hist, omit = []) {
  const f = { ...hist };
  for (const k of omit) delete f[k];
  if (!f.op && f.wop) f.op = f.wop;
  f.co = sat.co || ''; f.ld = f.ld || sat.la || '';
  return f;
}

/** A satellite's entry in history.json; those without radio data have a short one. */
export function entryOf(history, n) {
  if (!history) return undefined;
  if (history.sats[n]) return history.sats[n];
  const m = history.more?.[n]; if (!m) return undefined;
  const op = history.names[m[2]];
  return { ...(m[0] && { for: m[0].split('/') }), ...(m[1] && { use: m[1] }), ...(op && { op: [op] }), ...(m[3] && { ld: m[3] }) };
}

const GROUPS = { weather: 'MET', gnss: 'NAV', stations: 'SS', resource: 'IMG', science: 'SCI', geodetic: 'GEOD', education: 'EDU', engineering: 'TECH', amateur: 'HAM' };
/**
 * What it's for: {codes, sure, ham}. Without a catalogued purpose, its CelesTrak group or an amateur
 * frequency gives a hint, marked as not sure. `groups` are the names of its groups.
 */
export function purposeOf(sat, f, groups = []) {
  const amateur = (sat.tx || []).some((x) => x.sv === 'Amateur');
  if (f.for?.length) return { codes: f.for, sure: true, ham: groups.includes('amateur') || (f.use === 'A' && amateur) };
  const g = Object.keys(GROUPS).find((k) => groups.includes(k));
  const code = g ? GROUPS[g] : amateur ? 'HAM' : null;
  return { codes: code ? [code] : [], sure: false, ham: false };
}

const day = (d) => d.replace('~', '');
/** Launch, end of work, silence and the last confirmed signal, oldest first: [{date, k: text key, ...}]. */
export function timeline(sat, f) {
  const out = [];
  if (f.ld) out.push({ date: f.ld, k: f.lv && f.site ? 'story.launchedFrom' : f.lv ? 'story.launchedOn' : 'story.launched', lv: f.lv, site: f.site });
  if (f.failed) out.push({ date: f.ld || f.end || f.off, k: 'story.failed' });
  if (f.end) out.push({ date: f.end, k: f.zombie && !f.off ? 'story.zombie' : 'story.ended' });
  if (f.off && f.off !== f.end) out.push({ date: f.off, k: 'story.silent' });
  if (f.off && f.off === f.end) out[out.length - 1].k = 'story.endedSilent';
  const last = (sat.hd?.l || []).map((r) => r[1]).sort().at(-1);
  if (last) out.push({ date: last, k: 'story.heard' });
  return out.filter((e) => e.date).sort((a, b) => day(a.date).localeCompare(day(b.date)));
}

/** Full years since a date like "2002-12-20", "2002-12" or "2002". */
export function yearsSince(d, now = new Date()) {
  const [y, m = 1, n = 1] = day(d).split('-').map(Number);
  return now.getUTCFullYear() - y - (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < n) ? 1 : 0);
}
