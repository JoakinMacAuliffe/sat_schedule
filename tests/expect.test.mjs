import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kindOf, heardOn, orbitOf } from '../site/js/expect.js';
import { summarise } from '../tools/heard.mjs';

const json = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));
const text = json('../site/i18n/en.json');
const tx = (m, d = '', f = 437e6, o = {}) => ({ m, d, f, on: 1, ...o });

test('kind of signal, from real SatNOGS entries', () => {
  for (const [want, x] of [
    ['lrpt', tx('LRPT', 'LRPT S-E RHCP D 72 kbps', 137.9e6)], ['lrpt', tx('FSK', 'LRPT IQ recording usage', 137.9e6)], ['hrpt', tx('BPSK', 'HRPT', 1.7e9)],
    ['repeater', tx('FM', 'Mode V/U FM Voice CTCSS 67.0 Hz', 436.795e6, { ul: 145.85e6 })], ['repeater', tx('FM', 'Mode V/U FM', 436.795e6, { ul: 145.85e6 })], ['repeater', tx('FM', 'Mode V/U - FM Transponder', 436.4e6)],
    ['linear', tx('USB', 'Mode V/U - Transponder', 435.61e6, { hi: 435.67e6, ul: 145.935e6 })], ['cw', tx('CW', 'Mode U - Beacon', 435.605e6)], ['carrier', tx('CW', 'carrier wave', 137e6)],
    ['crew', tx('FM', 'Mode V/V FM (crew R1)', 145.8e6, { ul: 145.2e6 })], ['aprs', tx('AFSK', 'Mode V APRS', 145.825e6)], ['packet', tx('AFSK', '1k2 AFSK TLM')], ['sstv', tx('SSTV', 'Mode U - SSTV - Robot-36')], ['duv', tx('DUV', 'DUV TLM', 145.96e6)],
    ['data', tx('GMSK USP', '9k6 TLM')], ['lora', tx('LoRa', 'Mode U - LoRa')], ['high', tx('DVB-S2', 'Mode X - DVB-S2', 8.075e9)], ['video', tx('DVB-S2', 'Mode S - HamTV DVB-S', 2.395e9)],
  ]) assert.equal(kindOf(x), want, `${x.m} ${x.d}`);
});
test('voice is never promised for an FM entry that may be something else', () => {
  for (const x of [tx('FM', 'UHF Unknown', 387.175e6), tx('FM', 'Telem'), tx('FM', 'Mode U - Possibly Voice', 435.4e6), tx('FM', 'DOWN: CW in FM, UP: DTMF commands', 145.98e6, { ul: 145.98e6 }), tx('FM', 'Service Link', 400.1e6, { ul: 402e6 })]) assert.equal(kindOf(x), 'fm', x.d);
  for (const x of [tx('UNKNOWN', 'S-band telemetry', 2.2e9), tx('', ''), tx(undefined, undefined), tx('SOMETHING NEW')]) assert.equal(kindOf(x), 'other');
});
test('every kind has its three texts', () => {
  const src = fs.readFileSync(new URL('../site/js/expect.js', import.meta.url), 'utf8');
  const kinds = new Set([...src.slice(0, src.indexOf('export const AUDIBLE')).matchAll(/(?:return|\?|:) '(\w+)'/g)].map((m) => m[1])); assert.ok(kinds.size >= 20, `${kinds.size}`);
  for (const k of kinds) for (const part of ['', '.hear', '.get']) assert.ok(text[`kind.${k}${part}`], `kind.${k}${part}`);
});
test('reception is joined by frequency, and missing data stays missing', () => {
  const sat = { tx: [{ f: 145.96e6, ob: [10, 5] }, { f: 145.96e6, ob: [1, 0] }, { f: 437e6, ob: [100, 100] }], hd: { at: '2026-12-30', from: '2026-11-01', l: [[145.96e6, '2026-12-09', 'FM', 'https://e.org/w', '']] } };
  const r = heardOn(sat, { f: 145.961e6 }); assert.deepEqual([r.good, r.all, r.last.date, r.last.audio], [11, 16, '2026-12-09', '']);
  const none = heardOn(sat, { f: 437e6 }); assert.equal(none.last, null); assert.equal(none.since, '2026-11-01');
  assert.deepEqual(heardOn({ tx: [] }, { f: 1 }), { good: 0, all: 0, checked: null, since: null, last: null });
});
test('recordings are reduced to the latest on each frequency', () => {
  const o = (start, f, more) => ({ start, transmitter_downlink_low: f, transmitter_mode: 'FM', waterfall: 'https://e.org/w.png', payload: 'https://e.org/a.ogg', ...more });
  const r = summarise([o('2026-12-01T00:00:00Z', 1), o('2026-12-05T00:00:00Z', 1, { payload: 'javascript:alert(1)' }), o('2026-12-03T00:00:00Z', 2, { payload: null })], '2026-12-30T05:00:00Z');
  assert.deepEqual(r, { at: '2026-12-30', l: [[1, '2026-12-05', 'FM', 'https://e.org/w.png', ''], [2, '2026-12-03', 'FM', 'https://e.org/w.png', '']] });
  assert.equal(summarise(Array.from({ length: 25 }, (_, i) => o(`2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z`, 1)), '2026-12-30').from, '2026-12-01');
  assert.deepEqual(summarise([], '2026-12-30T05:00:00Z'), { at: '2026-12-30', l: [] });
});
test('orbit height and period', () => {
  const o = orbitOf(['', 15.5, 0.0005]); assert.ok(o.lo > 400 && o.hi < 430 && o.lo < o.hi); assert.ok(Math.abs(o.min - 92.9) < 0.1);
  const g = orbitOf(['', 1.00273, 0]); assert.ok(Math.abs(g.lo - 35786) < 5);
});
