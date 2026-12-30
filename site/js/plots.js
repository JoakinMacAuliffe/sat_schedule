// Sky plot and Doppler curve (inline SVG).
import { h, s, time, num, deg, compass, mhz } from './ui.js';
import { t } from './i18n.js';

const xy = (az, el, R) => { const r = R * (1 - Math.max(0, el) / 90); const a = (az * Math.PI) / 180; return [r * Math.sin(a), -r * Math.cos(a)]; };

/** Sky seen from above with north up and east right. Centre = overhead, rim = horizon. */
export function skyPlot(pts, pass, { live = false, arms = null } = {}) {
  const R = 100;
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${xy(p.az, p.el, R).map((v) => v.toFixed(1)).join(' ')}`).join('');
  const mark = (az, el, cls) => { const [x, y] = xy(az, el, R); return s('circle', { cx: x, cy: y, r: 5, class: cls }); };
  // Time labels sit just outside the rim, next to where the pass starts and ends.
  const lab = (az, ms) => { const [x, y] = xy(az, 0, R + 11); return s('text', { x, y: y + 3, class: 'sky-time', 'text-anchor': x > 25 ? 'start' : x < -25 ? 'end' : 'middle' }, time(ms)); };
  const dot = live ? s('circle', { r: 6, class: 'sky-now', visibility: 'hidden' }) : null;
  const mid = pts[Math.floor(pts.length * 0.75)]; const next = pts[Math.floor(pts.length * 0.75) + 1];
  let arrow = null;
  if (mid && next) {
    const [x1, y1] = xy(mid.az, mid.el, R); const [x2, y2] = xy(next.az, next.el, R);
    arrow = s('path', { d: 'M-5 -5L4 0L-5 5', class: 'sky-arrow', transform: `translate(${x1.toFixed(1)} ${y1.toFixed(1)}) rotate(${((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI).toFixed(0)})` });
  }
  const svg = s('svg', { viewBox: '-148 -122 296 244', class: 'sky', role: 'img', 'aria-label': t('sky.alt', { a: compass(pass.azAos), b: compass(pass.azTca), c: compass(pass.azLos), el: num(pass.maxEl) }) },
    [0, 30, 60].map((e) => s('circle', { r: R * (1 - e / 90), class: e ? 'sky-ring' : 'sky-rim' })),
    s('path', { d: `M0 ${-R}V${R}M${-R} 0H${R}`, class: 'sky-ring' }),
    [30, 60].map((e) => s('text', { x: 3, y: R * (1 - e / 90) - 3, class: 'sky-el' }, `${e}°`)),
    [['N', 0], ['E', 90], ['S', 180], ['W', 270]].map(([d, a]) => { const [x, y] = xy(a, 0, R - 10); return s('text', { x, y: y + 4, class: 'sky-dir', 'text-anchor': 'middle' }, t(`dir.${d}`)); }),
    arms && arms.map((a) => { const [x, y] = xy(a, 0, 34); return s('path', { d: `M0 0L${x.toFixed(1)} ${y.toFixed(1)}`, class: 'sky-arm' }); }),
    s('path', { d: path, class: 'sky-path' }), arrow,
    mark(pass.azAos, 0, 'sky-start'), mark(pass.azTca, pass.maxEl, 'sky-peak'), mark(pass.azLos, 0, 'sky-end'),
    lab(pass.azAos, pass.aos), lab(pass.azLos, pass.los), dot);
  if (dot) {
    svg.setNow = (l) => {
      if (!l || l.el < 0) { dot.setAttribute('visibility', 'hidden'); return; }
      const [x, y] = xy(l.az, l.el, R);
      dot.setAttribute('cx', x); dot.setAttribute('cy', y); dot.setAttribute('visibility', 'visible');
    };
  }
  return svg;
}

const nice = (x) => { const p = 10 ** Math.floor(Math.log10(x)); return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= x); };

/** One line: Doppler shift in kHz against time, with crosshair and keyboard support. */
export function dopplerPlot(pts, hz) {
  const W = 340; const H = 170; const L = 44; const B = 22; const T = 10; const Rr = 12;
  const t0 = pts[0].t; const t1 = pts.at(-1).t;
  const v = pts.map((p) => (-hz * p.rr) / 299792.458 / 1000);
  const top = nice(Math.max(...v.map(Math.abs), 0.001));
  const X = (ms) => L + ((ms - t0) / (t1 - t0)) * (W - L - Rr); const Y = (k) => T + ((top - k) / (2 * top)) * (H - T - B);
  const line = s('line', { y1: T, y2: H - B, class: 'dop-cross', visibility: 'hidden' });
  const dot = s('circle', { r: 4.5, class: 'dop-dot', visibility: 'hidden' });
  const out = h('p', { class: 'readout', 'aria-live': 'off' }, t('dop.hint'));
  let at = -1;
  const show = (i) => {
    at = Math.max(0, Math.min(pts.length - 1, i));
    const x = X(pts[at].t);
    line.setAttribute('x1', x); line.setAttribute('x2', x); dot.setAttribute('cx', x); dot.setAttribute('cy', Y(v[at]));
    line.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
    out.replaceChildren(h('strong', {}, mhz(hz + v[at] * 1000)), ` ${t('dop.read', { time: time(pts[at].t, true), shift: `${v[at] > 0 ? '+' : ''}${num(v[at], 2)}`, el: deg(pts[at].el) })}`);
  };
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'dop', tabindex: 0, role: 'img', 'aria-label': t('dop.alt', { a: num(v[0], 2), b: num(v.at(-1), 2) }),
    onpointermove: (e) => { const r = svg.getBoundingClientRect(); const ms = t0 + (((e.clientX - r.left) / r.width) * W - L) / (W - L - Rr) * (t1 - t0); show(Math.round(((ms - t0) / (t1 - t0)) * (pts.length - 1))); },
    onkeydown: (e) => { if (e.key === 'ArrowRight') show(at + 1); else if (e.key === 'ArrowLeft') show(at - 1); else return; e.preventDefault(); } },
  [top, 0, -top].map((k) => [s('path', { d: `M${L} ${Y(k)}H${W - Rr}`, class: 'dop-grid' }), s('text', { x: L - 6, y: Y(k) + 3.5, 'text-anchor': 'end', class: 'dop-tick' }, `${k > 0 ? '+' : ''}${num(k, 2)}`)]),
  [t0, (t0 + t1) / 2, t1].map((ms, i) => s('text', { x: X(ms), y: H - 6, 'text-anchor': ['start', 'middle', 'end'][i], class: 'dop-tick' }, time(ms))),
  s('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(v[i]).toFixed(1)}`).join(''), class: 'dop-line' }), line, dot);
  return h('div', {}, svg, out);
}
