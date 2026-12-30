// Puts a satellite's facts together from the snapshot and history.json. No DOM.

/** Facts from both files. `omit` lists fields that are wrong for this satellite (config/satellites.json). */
export function factsOf(sat, hist, omit = []) {
  const f = { ...hist };
  for (const k of omit) delete f[k];
  if (!f.op && f.wop) f.op = f.wop;
  f.co = sat.co || ''; f.ld = f.ld || sat.la || '';
  return f;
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
