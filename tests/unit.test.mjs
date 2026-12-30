import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { armLength, bestWireOrientation, wireGain } from '../site/js/antenna.js';
import { settings, bandwidth, satdumpPipeline, rankTx, decoder } from '../site/js/radio.js';
import { sunElevation, doppler, toSatrec, observer, findPasses, track } from '../site/js/orbit.js';
import { nearest } from '../site/js/places.js';
import { antennaAdvice } from '../site/js/advice.js';

const site = new URL('../site/', import.meta.url);
const json = (p) => JSON.parse(fs.readFileSync(new URL(p, site)));
const dec = json('config/decoders.json'); const core = json('data/core.json'); const receivers = json('config/receivers.json'); const software = json('config/software.json');
const sat = (n) => core.sats.find((s) => s.n === n);
const rx = receivers.find((r) => r.id === 'rtlsdr-blog'); const sw = (id) => software.find((s) => s.id === id);
const ant = { type: 'vdipole', ranges: [[137, 138]] };
const tx = (o) => ({ id: 'x', d: '', f: 137.9e6, m: 'LRPT', on: 1, sv: 'Meteorological', up: '2025-01-01', ...o });

test('nearest town, also across the date line and far from anywhere', () => {
  const list = 'Aville\t-33000\t-71000\nBtown\t-33100\t-71000\nEast\t-17000\t179950\nWest\t-17000\t-179500';
  assert.equal(nearest(list, -33.02, -71).name, 'Aville'); assert.ok(Math.abs(nearest(list, -33.02, -71).km - 2.2) < 0.1); assert.equal(nearest(list, -17, -179.98).name, 'East'); assert.equal(nearest(list, 80, 0), null);
  const real = fs.readFileSync(new URL('data/places.txt', site), 'utf8'); assert.equal(nearest(real, 64.147, -21.94).name, 'Reykjavík'); assert.equal(nearest(real, -33.4489, -70.6693).name, 'Santiago');
});

test('dipole arm length', () => { assert.ok(Math.abs(armLength(137.1e6) - 0.52006) < 1e-4); });

test('horizontal dipole: null off the ends, best broadside', () => {
  assert.ok(wireGain(90, 270, 90, 0) < 1e-3 * wireGain(90, 270, 0, 0));
  assert.ok(Math.abs(wireGain(90, 270, 0, 90) - wireGain(90, 270, 0, 0)) < 1e-9);
});

test('north-south overhead pass: dipole arms go east-west, V opens along the track', () => {
  const pts = [...[10, 30, 50, 70, 85].map((el) => ({ az: 0, el })), ...[85, 70, 50, 30, 10].map((el) => ({ az: 180, el }))];
  assert.deepEqual(bestWireOrientation(pts, 180).arms.map((x) => x % 180), [90, 90]);
  assert.ok([0, 180].includes(bestWireOrientation(pts, 120).bearing));
});

test('V dipole opens towards the side of a low pass', () => {
  const pts = [330, 310, 290, 270, 250, 230, 210].map((az, i) => ({ az, el: [10, 18, 25, 28, 25, 18, 10][i] }));
  const b = bestWireOrientation(pts, 120).bearing; assert.ok(b > 180 && b < 360, `${b}`);
});

test('Meteor LRPT with SatDump and an RTL-SDR', () => {
  const s = sat(59051); const t80 = s.tx.find((x) => x.m === 'LRPT' && x.b === 80000 && x.f === 137.9e6);
  assert.equal(satdumpPipeline(s, t80, dec).id, 'meteor_m2-x_lrpt_80k');
  const r = settings({ sat: s, tx: t80, rx, ant, sw: sw('satdump'), dec, maxRate: 6.5 });
  assert.equal(r.bw.v, 160000); assert.equal(r.rate.v, 1.024e6); assert.equal(r.pipe.v, 'meteor_m2-x_lrpt_80k');
  assert.ok(!r.warn.some((w) => w.level === 'bad'));
});

test('warnings for receiver, antenna, sample rate and inactive', () => {
  const s = { n: 1, c: 'X', st: 'in orbit' };
  const ks = (t) => settings({ sat: s, tx: t, rx, ant, sw: sw('none'), dec, maxRate: 7 }).warn.map((w) => w.k);
  assert.ok(ks(tx({ f: 2.2e9, m: 'BPSK', b: 1e6 })).includes('warn.rx'));
  assert.ok(ks(tx({ f: 435e6 })).includes('warn.ant'));
  assert.ok(ks(tx({ f: 1700e6, m: 'BPSK', b: 5e6 })).includes('warn.rate'));
  assert.ok(ks(tx({ on: 0 })).includes('warn.inactive'));
});

test('unknown stays unknown', () => {
  const s = { n: 1, c: 'X' };
  for (const t of [tx({ m: 'LoRa', d: 'LoRa beacon' }), tx({ m: '' }), tx({ m: 'UNKNOWN', b: 9600 }), tx({ m: 'FM', f: 8.1e9 }), tx({ m: 'AHRPT', b: 3500 })]) assert.equal(bandwidth(s, t, dec).v, null, t.m);
  const r = settings({ sat: s, tx: tx({ m: '' }), rx: { ...rx, gain: '' }, ant, sw: sw('satdump'), dec, maxRate: 7 });
  for (const k of ['mode', 'bw', 'rate', 'pipe', 'gain']) assert.equal(r[k].v, null, k);
});

test('overrides win and feed the values that depend on them', () => {
  const s = { n: 1, c: 'X' };
  const r = settings({ sat: s, tx: tx({ m: '' }), rx, ant, sw: sw('none'), dec, maxRate: 7, ovr: { bw: 500e3, freq: 435e6 } });
  assert.equal(r.bw.v, 500e3); assert.equal(r.rate.v, 1.024e6); assert.ok(r.warn.some((w) => w.k === 'warn.ant'));
});

test('ranking prefers what the equipment can receive', () => {
  const best = rankTx(sat(25544), { rx, ant: { type: 'yagi', ranges: [[144, 148]] }, sw: sw('none'), dec })[0];
  assert.ok(best.on && best.f >= 144e6 && best.f <= 148e6);
  assert.equal(decoder(sat(25544), tx({ m: 'AFSK', b: 1200 }), sw('direwolf'), dec).v, 'direwolf -B 1200');
});

test('Doppler sign and sun position', () => {
  assert.ok(doppler(437e6, -7) > 10e3);
  // Sun almost overhead at 0N 0E near the March 2026 equinox, solar noon ~12:07 UTC; far below at midnight.
  assert.ok(sunElevation({ lat: 0, lon: 0 }, Date.UTC(2026, 2, 20, 12, 7)) > 89);
  assert.ok(sunElevation({ lat: 0, lon: 0 }, Date.UTC(2026, 2, 20, 0, 7)) < -89);
});

test('six-digit catalogue numbers work and geostationary satellites are "always"', () => {
  const s = core.sats.find((x) => x.n > 99999 && x.gp); const obs = observer({ lat: 40, lon: 0, alt: 0 }); const t0 = Date.parse(`${s.gp[0]}Z`);
  assert.ok(findPasses(toSatrec(s.n, s.gp), obs, t0, t0 + 72 * 3600e3).passes.length > 0);
  const g = sat(28912); const g0 = Date.parse(`${g.gp[0]}Z`); const r = findPasses(toSatrec(g.n, g.gp), observer({ lat: 0, lon: 45, alt: 0 }), g0, g0 + 24 * 3600e3);
  assert.ok(r.always || r.passes.length === 0);
});

test('every antenna type gives advice whose text exists', () => {
  const text = json('i18n/en.json'); const s = sat(25544); const obs = observer({ lat: -33, lon: -70, alt: 0 }); const t0 = Date.parse(`${s.gp[0]}Z`);
  const p = findPasses(toSatrec(s.n, s.gp), obs, t0, t0 + 72 * 3600e3, 20).passes[0]; const pts = track(toSatrec(s.n, s.gp), obs, p.aos, p.los);
  for (const type of json('config/antennas.json').types) for (const l of antennaAdvice(type, 145.8e6, pts, p).lines) assert.ok(text[l.k], l.k);
});

test('all text keys used in code and config exist', () => {
  const text = json('i18n/en.json'); const src = fs.readdirSync(new URL('js/', site)).map((f) => fs.readFileSync(new URL(`js/${f}`, site), 'utf8')).join('\n');
  const used = [...src.matchAll(/(?:\bt\(|k: |w\('\w+', )'([\w.]+)'/g)].map((m) => m[1]).filter((k) => k.includes('.'));
  used.push(...core.cats.map((c) => `cat.${c}`), ...json('config/antennas.json').bands.map((b) => `band.${b.id}`));
  assert.deepEqual([...new Set(used)].filter((k) => !(k in text)), []);
});

test('service worker lists every shipped file', () => {
  const sw = fs.readFileSync(new URL('sw.js', site), 'utf8'); const missing = [];
  const walk = (d) => { for (const e of fs.readdirSync(new URL(d, site), { withFileTypes: true })) { const p = path.posix.join(d, e.name); if (e.isDirectory()) { if (p !== 'data') walk(`${p}/`); } else if (!/LICENSE|sw\.js$/.test(p) && !sw.includes(`'${p}'`)) missing.push(p); } };
  walk('./'); assert.deepEqual(missing, []);
});
