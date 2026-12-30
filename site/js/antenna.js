// Antenna geometry: element length and best orientation from the free-space pattern. No DOM.
const D = Math.PI / 180;

/** Quarter-wave arm in metres with the usual ~5 % shortening. */
export const armLength = (hz) => 71.3 / (hz / 1e6);

const dir = (az, el) => [Math.cos(el * D) * Math.sin(az * D), Math.cos(el * D) * Math.cos(az * D), Math.sin(el * D)];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Relative power of a horizontal two-arm wire antenna towards az/el.
 * Arms point to compass bearings a1 and a2; current is a half-cosine peaking at the feed.
 */
export function wireGain(a1, a2, az, el) {
  const r = dir(az, el); const arms = [[dir(a1, 0), 1], [dir(a2, 0), -1]];
  const N = 8; let re = [0, 0, 0]; let im = [0, 0, 0];
  for (const [u, sign] of arms) {
    for (let i = 0; i < N; i++) {
      const s = ((i + 0.5) / N) * 0.25; // wavelengths from the feed
      const amp = Math.cos(2 * Math.PI * s) * sign; const ph = 2 * Math.PI * s * dot(u, r);
      for (let k = 0; k < 3; k++) { re[k] += amp * Math.cos(ph) * u[k]; im[k] += amp * Math.sin(ph) * u[k]; }
    }
  }
  const perp = (v) => { const p = dot(v, r); return v.reduce((x, c, k) => x + (c - p * r[k]) ** 2, 0); };
  return perp(re) + perp(im);
}

/**
 * Orientation of a horizontal dipole (angle 180) or V-dipole (angle 120) that gives the best
 * average signal in dB over the part of the pass above 10 deg (or the whole pass if it stays lower).
 * Returns the bearing the opening faces (V) and the bearings of both arms.
 */
export function bestWireOrientation(points, angle) {
  let pts = points.filter((p) => p.el >= 10);
  if (pts.length < 3) pts = points;
  let best = null;
  // A flat wire antenna hears equally well in front and behind, so half a turn covers every case.
  for (let b = 0; b < 180; b += 5) {
    const a1 = b - angle / 2; const a2 = b + angle / 2;
    let sum = 0;
    // Closer = stronger, but path loss is the same for every orientation, so it drops out.
    for (const p of pts) sum += 10 * Math.log10(wireGain(a1, a2, p.az, p.el) + 1e-3);
    if (!best || sum > best.sum + 1e-9) best = { sum, bearing: b };
  }
  // Of the two equal choices, open towards the side the satellite is on at its highest.
  const top = pts.reduce((a, b) => (b.el > a.el ? b : a));
  if (Math.cos((top.az - best.bearing) * D) < -1e-6) best.bearing += 180;
  best.arms = [(best.bearing - angle / 2 + 360) % 360, (best.bearing + angle / 2) % 360];
  return best;
}

/** Fastest antenna movement over the pass, deg/s along the sky. */
export function maxSlew(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]; const b = points[i];
    const c = Math.min(1, dot(dir(a.az, a.el), dir(b.az, b.el)));
    m = Math.max(m, Math.acos(c) / D / ((b.t - a.t) / 1000));
  }
  return m;
}
