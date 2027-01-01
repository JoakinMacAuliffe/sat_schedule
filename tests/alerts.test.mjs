import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pickTx } from '../site/js/overrides.js';
import { run, diffAlerts } from '../tools/send-alerts.mjs';

const core = JSON.parse(fs.readFileSync(new URL('../site/data/core.json', import.meta.url)));
const T0 = Date.parse(`${core.sats.find((s) => s.n === 59051).gp[0]}Z`); const H = 3600e3;
const TOPIC = 'passes-abcdefghijkmnpqrstuvwxyz'; const SECRET = JSON.stringify({ gist: 'abc123', topic: TOPIC, loc: { lat: -33.45, lon: -70.67, alt: 570 }, tz: 'America/Santiago' });
function world(data) {
  const w = { data, queue: new Map(), now: T0, sent: 0, fail: null, log: [] };
  w.ask = async (url, o = {}) => {
    const u = new URL(url); const ok = (x) => new Response(typeof x === 'string' ? x : JSON.stringify(x));
    if (u.host === 'gist.githubusercontent.com') return ok({ data: w.data });
    if (u.host === 'site.test') return ok(u.pathname.endsWith('core.json') ? core : { sats: [] });
    assert.equal(u.host, 'ntfy.test'); if (w.fail) return new Response('', { status: w.fail });
    if (o.method === 'DELETE') { w.queue.delete(u.pathname.split('/')[2]); return ok({}); }
    if (o.method === 'POST') { const b = JSON.parse(o.body); assert.equal(b.topic, TOPIC); w.sent++; w.queue.set(b.sequence_id, { event: 'message', time: Number(b.delay), ...b }); return ok({}); }
    return ok([...w.queue.values()].map((x) => JSON.stringify(x)).join('\n'));
  };
  w.run = () => run({ secret: SECRET, site: 'https://site.test/x/', server: 'https://ntfy.test', ask: w.ask, now: w.now, pause: 0, log: (x) => w.log.push(x) });
  return w;
}

test('only switched-on satellites are queued, with the chosen lead time and peak', async () => {
  const w = world({ favs: [25544, 57166], alerts: [] }); await w.run(); assert.equal(w.queue.size, 0);
  w.data = { favs: [25544], alerts: [59051], alertLead: 15, alertMin: 30 }; const { want } = await w.run();
  assert.ok(want.length >= 3 && w.queue.size === want.length); assert.ok(want.every((a) => a.n === 59051 && a.at > w.now && a.at < w.now + 72 * H));
  for (const m of w.queue.values()) {
    const [, el] = /^METEOR M2-4 in 15 min, peaks at (\d+)°$/.exec(m.title); assert.ok(el >= 30);
    const start = new Date((m.time + 15 * 60) * 1000).toISOString().slice(11, 16); assert.ok(m.message.includes(`(${start} UTC)`), m.message); assert.match(m.message, /137\.\d{3} MHz/);
  }
});
test('the frequency is the one the page shows, including your own choice and value', async () => {
  const gear = { rx: { name: 'r', kind: 'iq', ranges: [[24, 1766]], rates: [2.4], gain: '', lna: 'none' }, ant: { type: 'vdipole', ranges: [[137, 138]] }, sw: { id: 'satdump', kind: 'decoder', name: 'SatDump' } };
  const lines = async (x) => { const w = world({ alerts: [59051], ...x }); return [...new Set((await w.run()).want.map((a) => a.message.split('\n')[2]))]; };
  const s = core.sats.find((x) => x.n === 59051); const dec = JSON.parse(fs.readFileSync(new URL('../site/config/decoders.json', import.meta.url)));
  const page = pickTx(s, { ...gear, dec }, T0); assert.deepEqual(await lines(gear), [`${(page.f / 1e6).toFixed(3)} MHz LRPT`]); assert.deepEqual(await lines({}), ['137.900 MHz LRPT']);
  const other = s.tx.find((x) => x.f === 137100000 && x.m === 'LRPT'); assert.deepEqual(await lines({ ...gear, txSel: { 59051: other.id } }), ['137.100 MHz LRPT']);
  assert.deepEqual(await lines({ ...gear, ovr: { [`59051:${page.id}`]: { freq: 137905000 } } }), ['137.905 MHz LRPT']);
});
test('a second run sends nothing; a shorter lead moves alerts; switching off cancels them', async () => {
  const w = world({ alerts: [59051] }); await w.run(); const n = w.queue.size; const sent = w.sent; assert.ok(n > 2);
  await w.run(); assert.equal(w.sent, sent);
  w.now += H; await w.run(); assert.ok(w.queue.size >= n && w.sent - sent <= 2);
  const keys = [...w.queue.keys()]; w.data.alertLead = 5; await w.run(); assert.ok(keys.every((k) => w.queue.has(k)), 'moved, not doubled');
  w.data.alerts = []; await w.run(); assert.equal([...w.queue.values()].filter((x) => x.time * 1000 > w.now + 120e3).length, 0);
});
test('delivered alerts are not repeated, and other messages in the channel are left alone', () => {
  const a = { n: 5, tca: 100 * 60e3, at: 80 * 60e3, title: 'a', message: 'b' }; const old = { event: 'message', sequence_id: 'p-5-97', time: 78 * 60, title: 'x', message: 'y' };
  assert.deepEqual(diffAlerts([a], [old], 79 * 60e3), { put: [], drop: [] });
  assert.equal(diffAlerts([a], [old], 10 * 60e3).put[0].id, 'p-5-97'); // same pass, new orbit
  assert.deepEqual(diffAlerts([], [{ event: 'message', id: 'zz', time: 9e9, title: 'mine' }], 0), { put: [], drop: [] });
});
test('errors and logs never show the channel, gist or place', async () => {
  const w = world({ alerts: [59051] }); await w.run(); w.fail = 429;
  const e = await w.run().catch((x) => x); assert.equal(e.message, 'ntfy: HTTP 429');
  for (const x of [TOPIC, 'abc123', '33.45', 'Santiago', 'METEOR']) assert.ok(!(e.message + w.log.join()).includes(x), x);
  await assert.rejects(run({ secret: '{"gist":"../x"}', site: 'https://site.test/' }), /Copy it again/);
});
