// Names a position after the nearest town, on the device: the list is part of the site, so the
// coordinates aren't sent anywhere.
const RAD = Math.PI / 180;

/** The nearest place in `text` (lines of name, latitude and longitude in thousandths): {name, km}, or null. */
export function nearest(text, lat, lon) {
  let best = null; const k = Math.cos(lat * RAD);
  for (const line of text.split('\n')) {
    const [name, a, o] = line.split('\t'); const dy = a / 1000 - lat;
    if (Math.abs(dy) > 0.5) continue;
    const dx = ((((o / 1000 - lon) % 360) + 540) % 360 - 180) * k; const d = dx * dx + dy * dy;
    if (!best || d < best.d) best = { name, d };
  }
  return best && { name: best.name, km: Math.sqrt(best.d) * 111.2 };
}

/** {name, near} for a position: near is true if the town is some way off. Null if there's none within 50 km. */
export async function placeName(lat, lon) {
  const r = await fetch('data/places.txt', { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const p = nearest(await r.text(), lat, lon);
  return p && p.km <= 50 ? { name: p.name, near: p.km > 8 } : null;
}
