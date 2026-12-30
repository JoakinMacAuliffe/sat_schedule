import test from 'node:test';
import assert from 'node:assert/strict';
import { createSync, merge, clean, same } from '../site/js/sync.js';
import { fakeGitHub } from './fake-github.mjs';

const rx = (name) => ({ id: 'x', name, kind: 'iq', ranges: [[24, 1766]], rates: [2.4], gain: '30 dB', bias: true, lna: 'none' });
const setup = (o) => ({ setup: true, loc: { name: 'Home', lat: -33, lon: -70, alt: 500 }, tz: 'America/Santiago', rx: rx('Laptop SDR'), ant: { type: 'yagi', ranges: [[144, 148]] }, sw: { id: 'none', kind: 'none', name: '' }, favs: [1, 2], presets: ['weather'], hours: 72, minEl: 25, onlyOk: true, onlyFav: true, txSel: {}, ovr: {}, theme: 'red', fresh: { 1: {} }, ...o });
const blank = () => setup({ setup: false, loc: null, rx: null, ant: null, sw: null, favs: [], presets: [] });
function device(gh, state) {
  let rec = null; const d = { state, log: [], offline: false };
  d.sync = createSync({ store: { get: () => rec, set: (x) => { rec = x && structuredClone(x); } }, read: () => d.state, isSetUp: () => d.state.setup, apply: (p) => Object.assign(d.state, structuredClone(p)), onStatus: (s) => d.log.push(s), fetch: (...a) => (d.offline ? Promise.reject(new TypeError('offline')) : gh.fetch(...a)), wait: 1 });
  d.rec = () => rec; return d;
}
const pair = async (place = false) => { const gh = fakeGitHub(); const a = device(gh, setup()); const b = device(gh, blank()); assert.equal(await a.sync.connect('good', place), 'ok'); assert.equal(await b.sync.connect('good', place), 'ok'); b.state.setup = true; return { gh, a, b }; };

test('a new phone receives the laptop setup, without location or device-only data', async () => {
  const { gh, a, b } = await pair();
  assert.equal(gh.gists.length, 1); assert.equal(gh.gists[0].public, false);
  for (const k of ['rx', 'ant', 'sw', 'favs', 'presets', 'hours', 'onlyFav']) assert.deepEqual(b.state[k], a.state[k], k);
  assert.equal(b.state.loc, null);
  const raw = JSON.stringify(gh.gists); for (const x of ['Home', 'Santiago', 'theme', 'fresh', 'good']) assert.ok(!raw.includes(x), x);
});
test('location syncs only if switched on, and leaves the current version when switched off', async () => {
  const { gh, a, b } = await pair(true); assert.equal(b.state.loc.name, 'Home');
  await a.sync.setPlace(false); assert.ok(!('loc' in gh.data()) && !('tz' in gh.data())); assert.equal(a.state.loc.name, 'Home'); assert.deepEqual(gh.data().favs, [1, 2]);
});
test('changes made apart are merged; removals are respected', async () => {
  const { a, b } = await pair();
  a.state.favs = [1, 3]; a.state.txSel = { 5: 'a' }; a.state.ovr = { '5:t': { gain: '20 dB' } };
  b.state.favs = [1, 2, 4]; b.state.minEl = 10; b.state.ovr = { '5:t': { bw: 1000 } };
  await a.sync.run(); await b.sync.run(); await a.sync.run();
  for (const d of [a, b]) { assert.deepEqual([...d.state.favs].sort(), [1, 3, 4]); assert.equal(d.state.minEl, 10); assert.deepEqual(d.state.txSel, { 5: 'a' }); assert.deepEqual(d.state.ovr, { '5:t': { gain: '20 dB', bw: 1000 } }); }
});
test('same value changed on both: the device that syncs last wins, on both', async () => {
  const { a, b } = await pair(); a.state.hours = 24; b.state.hours = 120;
  await a.sync.run(); await b.sync.run(); await a.sync.run(); assert.deepEqual([a.state.hours, b.state.hours], [120, 120]);
});
test('a second laptop with its own setup takes the shared equipment and keeps both sets of favourites', async () => {
  const gh = fakeGitHub(); const a = device(gh, setup()); await a.sync.connect('good', false);
  const c = device(gh, setup({ rx: rx('Other'), favs: [9] })); await c.sync.connect('good', false);
  assert.equal(c.state.rx.name, 'Laptop SDR'); assert.deepEqual([...c.state.favs].sort(), [1, 2, 9]);
});
test('two devices writing at the same moment lose nothing', async () => {
  const { gh, a, b } = await pair();
  a.state.favs = [1, 2, 7]; b.state.favs = [1, 2, 8];
  gh.beforePatch = (g) => { const d = gh.data(); d.favs = b.state.favs; gh.write(g, { 'sat-schedule-sync.json': JSON.stringify({ format: 1, data: d }) }); };
  await a.sync.run(); assert.deepEqual([...gh.data().favs].sort(), [1, 2, 7, 8]); assert.deepEqual([...a.state.favs].sort(), [1, 2, 7, 8]);
  await b.sync.run(); assert.deepEqual([...b.state.favs].sort(), [1, 2, 7, 8]);
});
test('an outdated copy from GitHub does not undo a change', async () => {
  const { gh, a } = await pair(); const old = structuredClone(gh.view(gh.gists[0]));
  a.state.hours = 24; await a.sync.run(); gh.staleOnce = old; await a.sync.run(); assert.equal(a.state.hours, 24); assert.equal(gh.data().hours, 24);
});
test('nothing is written when nothing changed', async () => { const { gh, a } = await pair(); gh.calls.length = 0; await a.sync.run(); assert.ok(gh.calls.every((c) => c.startsWith('GET'))); });
test('offline changes sync later', async () => {
  const { a, b } = await pair(); a.offline = true; a.state.favs = [1]; assert.equal(await a.sync.run(), 'offline');
  a.offline = false; assert.equal(await a.sync.run(), 'ok'); await b.sync.run(); assert.deepEqual(b.state.favs, [1]);
});
test('problems are reported, and a failed connection keeps no token', async () => {
  const gh = fakeGitHub(); const a = device(gh, setup()); assert.equal(await a.sync.connect('wrong', false), 'auth'); assert.equal(a.rec(), null); assert.equal(a.sync.info().on, false);
  gh.status = 403; assert.equal(await a.sync.connect('good', false), 'scope'); gh.headers = { 'x-ratelimit-remaining': '0' }; assert.equal(await a.sync.connect('good', false), 'limit'); gh.status = 500; assert.equal(await a.sync.connect('good', false), 'server');
  gh.status = null; assert.equal(await a.sync.connect('good', false), 'ok'); const before = structuredClone(a.state); gh.gists.length = 0; assert.equal(await a.sync.run(), 'gone'); assert.deepEqual(a.state, before);
});
test('damaged, hostile or newer gist contents never replace good values', async () => {
  const { gh, a } = await pair(); const put = (x) => gh.write(gh.gists[0], { 'sat-schedule-sync.json': x }); const before = structuredClone(a.state);
  put('not json'); assert.equal(await a.sync.run(), 'damaged'); put(JSON.stringify({ format: 99, data: {} })); assert.equal(await a.sync.run(), 'newer'); assert.deepEqual(a.state, before);
  put('{"format":1,"data":{"favs":"x","rx":{"name":5},"hours":-1,"tz":"Mars/Base","ovr":{"a":{"gain":{}}},"future":"kept"}}'); assert.equal(await a.sync.run(), 'ok');
  assert.deepEqual(a.state, before); assert.equal(gh.data().future, 'kept'); assert.deepEqual(gh.data().favs, [1, 2]);
  assert.deepEqual(clean(JSON.parse('{"__proto__":{"x":1},"minEl":5}')), { minEl: 5 });
});
test('disconnecting forgets the token and leaves setup and gist alone', async () => {
  const { gh, a } = await pair(); const p = a.sync.run(); await a.sync.disconnect(); await p;
  assert.equal(a.rec(), null); assert.equal(gh.gists.length, 1); gh.calls.length = 0; await a.sync.run(); a.sync.later(); assert.equal(gh.calls.length, 0); assert.equal(a.state.rx.name, 'Laptop SDR');
});
test('comparison ignores key order', () => { assert.ok(same({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })); assert.deepEqual(merge({ hours: 72 }, { hours: 72 }, { hours: 24 }), { hours: 24 }); });
