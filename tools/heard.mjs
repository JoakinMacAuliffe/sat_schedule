/** The latest good recording on each frequency, from one page (up to 25) of a satellite's good recordings. */
export function summarise(rows, at) {
  const l = new Map();
  for (const o of [...rows].sort((a, b) => b.start.localeCompare(a.start))) {
    const f = o.transmitter_downlink_low;
    if (!f || l.has(f)) continue;
    const url = (u) => (/^https:\/\//.test(u) ? u : '');
    l.set(f, [f, o.start.slice(0, 10), o.transmitter_mode || '', url(o.waterfall), url(o.payload)]);
  }
  // `from`: how far back a full page reaches. Without it, these are all the good recordings there are.
  const from = rows.length >= 25 ? rows.map((o) => o.start).sort()[0].slice(0, 10) : '';
  return { at: at.slice(0, 10), ...(from && { from }), l: [...l.values()] };
}
