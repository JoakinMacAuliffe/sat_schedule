import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setOverrides, nameOf, otherNames, matchText, warningOf, eventAt, orderTx, pickTx } from '../site/js/overrides.js';

const json = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));
const config = json('../site/config/satellites.json'); const software = json('../site/config/software.json'); const dec = json('../site/config/decoders.json');
// SatNOGS entries frozen on 2026-12-30, so a change in the live database can't block a data refresh.
const sats = json('./fixtures/satellites.json'); const sat = (n) => sats.find((s) => s.n === n);
const env = (ranges = [[137, 138], [144, 148], [420, 450]], sw = 'none') => ({ rx: { kind: 'iq', ranges: [[24, 1766]], rates: [2.4] }, ant: { type: 'vdipole', ranges }, sw: software.find((x) => x.id === sw), dec });
const BEFORE = Date.parse('2026-12-30T12:00Z'); const DURING = Date.parse('2027-01-03T12:00Z');
beforeEach(() => setOverrides(config));

test('default transmitter: METEOR-M2 3 and 4 use 137.900 MHz LRPT 72k, whatever the program', () => {
  for (const n of [57166, 59051]) for (const { id } of software) { const x = pickTx(sat(n), env(undefined, id), BEFORE); assert.deepEqual([x.f, x.m, x.b], [137.9e6, 'LRPT', 72000], `${n} ${id}`); }
});
test('default transmitter: AO-91 uses FM voice, not DUV', () => { const x = pickTx(sat(43017), env(), BEFORE); assert.deepEqual([x.f, x.m], [145.96e6, 'FM']); });
test('default transmitter: ISS uses SSTV only for passes during an event', () => {
  for (const { id } of software) assert.notEqual(pickTx(sat(25544), env(undefined, id), BEFORE).m, 'SSTV', id);
  const x = pickTx(sat(25544), env(), DURING); assert.deepEqual([x.f, x.m], [437.55e6, 'SSTV']);
  assert.notEqual(pickTx(sat(25544), env(), Date.parse('2027-01-08T00:00Z')).m, 'SSTV');
  assert.notEqual(pickTx(sat(25544), env([[144, 148]]), DURING).f, 437.55e6, 'antenna without 70 cm');
});
test('event dates cover whole UTC days, and times are exact', () => {
  setOverrides({ 1: { events: [{ start: '2026-12-31', end: '2027-01-07' }] }, 2: { events: [{ start: '2026-12-31T12:00Z', end: '2026-12-31T13:00Z' }] } });
  const on = (n, d) => !!eventAt({ n }, Date.parse(d));
  assert.deepEqual([on(1, '2026-12-30T23:59Z'), on(1, '2026-12-31T00:00Z'), on(1, '2027-01-07T23:59Z'), on(1, '2027-01-08T00:00Z')], [false, true, true, false]);
  assert.deepEqual([on(2, '2026-12-31T11:59Z'), on(2, '2026-12-31T12:30Z'), on(2, '2026-12-31T13:01Z')], [false, true, false]);
});
test("the user's saved transmitter wins over the config and events", () => {
  for (const [n, m] of [[43017, 'DUV'], [57166, 'HRPT'], [25544, 'AFSK']]) { const mine = sat(n).tx.find((x) => x.m === m) || sat(n).tx.at(-1); assert.equal(pickTx(sat(n), env(), DURING, mine.id).id, mine.id); }
  assert.equal(pickTx(sat(43017), env(), BEFORE, 'gone').m, 'FM');
});
test('a preferred transmitter is skipped if inactive, missing or out of range while others work', () => {
  const s = sat(57166); const pref = (x) => x.f === 137.9e6 && x.m === 'LRPT' && x.b === 72000;
  assert.ok(!pref(pickTx({ ...s, tx: s.tx.map((x) => (pref(x) ? { ...x, on: 0 } : x)) }, env(), BEFORE)));
  assert.ok(pickTx({ ...s, tx: s.tx.filter((x) => !pref(x)) }, env(), BEFORE).on);
  assert.equal(pickTx(s, env([[1690, 1710]]), BEFORE).f, 1700e6);
  assert.ok(pref(pickTx(s, env([[28, 30]]), BEFORE)), 'nothing receivable: still show the preferred one');
  assert.equal(orderTx(s, env(), BEFORE).length, s.tx.length);
});
test('names: common name shown, database names kept', () => {
  assert.deepEqual([43017, 44909, 27607].map((n) => nameOf(sat(n))), ['AO-91', 'RS-44', 'SO-50']);
  assert.ok(otherNames(sat(44909)).includes('DOSAAF-85')); assert.equal(nameOf(sat(25544)), 'ISS'); assert.equal(nameOf({ n: 5, c: 'X' }), 'X');
});
test('search finds a satellite by common name, database name and number', () => {
  const find = (q) => sats.map((s) => [matchText(s, q), s.n]).filter((x) => x[0]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  for (const [q, n] of [['AO-91', 43017], ['ao 91', 43017], ['FOX-1B', 43017], ['radfxsat', 43017], ['RS-44', 44909], ['dosaaf-85', 44909], ['so-50', 27607], ['Saudisat 1C', 27607], ['43017', 43017], [' zarya ', 25544]]) assert.equal(find(q)[0], n, q);
  assert.equal(find('').length, sats.length); assert.deepEqual(find('nothing'), []);
  // The common name must work even if the database has no such alias.
  // A digit in the catalogue number or in another part of the name is not a match.
  const m22 = { n: 44387, c: 'METEOR-M2 2', s: 'METEOR M-2-2' }; const m24 = { n: 59051, c: 'METEOR-M2 4', s: 'METEOR M2-4', alt: 'METEOR-M N2-4' };
  for (const x of ['meteor m2-4', 'Meteor M2 4', 'm2-4', 'meteor 4', 'METEOR-M 2-4', 'n2-4']) { assert.ok(matchText(m24, x), x); assert.equal(matchText(m22, x), 0, x); }
  assert.ok(matchText(m22, 'meteor m2') && matchText(m24, 'meteor m2') && matchText(m22, 'meteor m2-2') === 3 && matchText(m22, '443') && !matchText(m22, '387'));
  const noaa = { n: 33591, s: 'NOAA 19' }; assert.ok(matchText(noaa, 'noaa 1') && matchText(noaa, 'noaa19') && matchText(noaa, 'noaa 33591') && !matchText(noaa, 'noaa 9'));
  assert.ok(matchText({ n: 8, s: 'STARLINK-1008' }, 'link') && !matchText({ n: 9, s: 'SWISSCUBE' }, 'iss') && !matchText(noaa, '(') && matchText(noaa, ''));
  setOverrides({ 7: { name: 'Bluebird' } }); assert.ok(matchText({ n: 7, s: 'OBJECT A' }, 'bluebird') && matchText({ n: 7, s: 'OBJECT A' }, 'object a'));
});
test('warnings come from the config; METEOR-M2 3 has none since it recovered on 2026-12-28', () => {
  assert.equal(warningOf(sat(57166)), null); assert.match(warningOf(sat(43017)).text, /AMSAT/);
  const w = { text: 'Broken', date: '2026-12-30', source: 'https://example.org/' }; setOverrides({ 57166: { warning: w } });
  assert.deepEqual(warningOf(sat(57166)), w); assert.equal(warningOf(sat(59051)), null);
});
test('the config file is well formed', () => {
  const day = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d)?Z)?$/; const https = (u) => assert.equal(new URL(u).protocol, 'https:');
  const only = (o, keys) => assert.deepEqual(Object.keys(o).filter((k) => !keys.includes(k)), []);
  const date = (d) => { assert.match(d, day); assert.ok(!Number.isNaN(Date.parse(d)), d); }; const rule = (r) => { only(r, ['mhz', 'mode', 'baud']); assert.ok(Object.keys(r).length); };
  for (const [n, o] of Object.entries(config)) {
    assert.match(n, /^\d+$/); only(o, ['name', 'prefer', 'avoid', 'warning', 'events', 'about', 'history', 'omit', 'article']);
    if (o.history) { only(o.history, ['text', 'source']); assert.ok(o.history.text); https(o.history.source); }
    if (o.omit) assert.ok(Array.isArray(o.omit) && o.omit.length);
    if (o.about) { only(o.about, ['text', 'source']); assert.ok(o.about.text); https(o.about.source); }
    if (o.prefer) rule(o.prefer); if (o.avoid) rule(o.avoid);
    if (o.warning) { only(o.warning, ['text', 'date', 'source']); assert.ok(o.warning.text); date(o.warning.date); https(o.warning.source); }
    for (const e of o.events || []) { only(e, ['name', 'start', 'end', 'prefer', 'source']); assert.ok(e.name); date(e.start); date(e.end); assert.ok(e.start <= e.end); rule(e.prefer); if (e.source) https(e.source); }
  }
});
test('preferred transmitters against the current snapshot (reported, never fails)', (t) => {
  const core = json('../site/data/core.json').sats;
  for (const [n, o] of Object.entries(config)) {
    const s = core.find((x) => x.n === Number(n)); const p = o.prefer;
    if (p && !s?.tx?.some((x) => x.on && Math.abs(x.f - p.mhz * 1e6) < 1000 && x.m === p.mode && (!p.baud || x.b === p.baud))) t.diagnostic(`WARNING: no active SatNOGS entry matches "prefer" for ${n}`);
  }
});
