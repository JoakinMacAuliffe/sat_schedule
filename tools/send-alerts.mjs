// Queues phone notifications for the satellites the user switched on, through ntfy.
// Runs in GitHub Actions. Keeps nothing between runs: ntfy itself lists what is already queued.
// PASS_ALERTS (a repository secret, made by the Settings page): {gist, topic, loc, tz}.
// The log is public, so it only ever shows counts.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { toSatrec, observer, findPasses } from '../site/js/orbit.js';
import { centre } from '../site/js/radio.js';
import { setOverrides, nameOf, pickTx, warningOf } from '../site/js/overrides.js';
import { clean } from '../site/js/sync.js';

const MIN = 60e3; const AHEAD = 70 * 60 * MIN; // ntfy accepts at most 3 days
const PER_RUN = 50; // stays under ntfy's burst limit of 60 requests
const json = (p) => JSON.parse(fs.readFileSync(new URL(`../site/${p}`, import.meta.url)));
const PTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The alerts that should be queued: [{n, tca, at, title, message}], soonest first. */
export function planAlerts({ setup, sats, dec, text, now }) {
  const t = (k, v) => text[k].replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');
  const clock = (ms, timeZone) => new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(ms);
  const dir = (az) => text[`dir.${PTS[Math.round(az / 22.5) % 16]}`];
  const lead = setup.alertLead ?? 10; const obs = observer(setup.loc); const all = [[0, 1e6]];
  const env = { rx: setup.rx || { kind: 'iq', ranges: all, rates: [] }, ant: setup.ant || { type: '', ranges: all }, sw: setup.sw || { id: 'none', kind: 'none', name: '' }, dec };
  const out = [];
  for (const s of sats) {
    if (!setup.alerts?.includes(s.n) || !s.gp) continue;
    let r; try { r = findPasses(toSatrec(s.n, s.gp), obs, now, now + AHEAD + lead * MIN, setup.alertMin ?? 25); } catch { continue; }
    for (const p of r.passes) {
      const at = p.aos - lead * MIN;
      if (p.openStart || at < now + MIN || at > now + AHEAD) continue;
      const tx = s.tx?.length ? pickTx(s, env, p.tca, setup.txSel?.[s.n]) : null;
      const own = tx && setup.ovr?.[`${s.n}:${tx.id}`]; const local = (ms) => clock(ms, setup.tz);
      out.push({ n: s.n, tca: p.tca, at, title: t('alert.title', { name: nameOf(s), n: lead, el: Math.round(p.maxEl) }),
        message: [t('alert.times', { a: local(p.aos), utc: clock(p.aos, 'UTC'), b: local(p.tca), c: local(p.los) }), `${dir(p.azAos)} → ${dir(p.azTca)} → ${dir(p.azLos)}`,
          tx ? `${((own?.freq ?? centre(tx)) / 1e6).toFixed(3)} MHz ${own?.mode ?? tx.m ?? ''}${tx.on ? '' : ` (${text['tx.off']})`}`.trim() : text['tx.none'],
          warningOf(s) && `${text['level.warn']} ${warningOf(s).text}`].filter(Boolean).join('\n') });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

const idOf = (a) => `p-${a.n}-${Math.round(a.tca / MIN)}`;
/**
 * What to change, given ntfy's messages. A pass keeps its alert when new orbits move it by a few minutes,
 * and one that has been delivered, or is about to be, is left alone.
 */
export function diffAlerts(want, messages, now) {
  const have = new Map();
  for (const m of messages) {
    const [, n, min] = /^p-(\d+)-(\d+)$/.exec(m.sequence_id || '') || [];
    if (!n) continue;
    if (m.event === 'message') have.set(m.sequence_id, { ...m, id: m.sequence_id, n: Number(n), tca: min * MIN, at: m.time * 1000 }); else if (m.event === 'message_delete') have.delete(m.sequence_id);
  }
  const put = []; const used = new Set();
  for (const a of want) {
    const old = [...have.values()].find((x) => x.n === a.n && !used.has(x.id) && Math.abs(x.tca - a.tca) < 12 * MIN);
    if (old) used.add(old.id);
    if (!old) put.push({ ...a, id: idOf(a) });
    else if (old.at > now + 2 * MIN && (Math.abs(old.at - a.at) >= MIN || old.title !== a.title || old.message !== a.message)) put.push({ ...a, id: old.id });
  }
  return { put, drop: [...have.values()].filter((x) => !used.has(x.id) && x.at > now + 2 * MIN).map((x) => x.id) };
}

/** One run. ask: fetch; server: ntfy's address; site: where the published data is. */
export async function run({ secret, site, server = 'https://ntfy.sh', token, ask = fetch, now = Date.now(), pause = 300, log = console.log }) {
  let s; try { s = JSON.parse(secret); } catch { throw new Error('PASS_ALERTS is not valid. Copy it again from Settings.'); }
  if (!/^[0-9a-zA-Z]+$/.test(s.gist || '') || !/^[-_A-Za-z0-9]{16,64}$/.test(s.topic || '')) throw new Error('PASS_ALERTS is not valid. Copy it again from Settings.');
  // Errors name the service, never the address: it contains the gist or the channel.
  const get = async (what, url, opts = {}) => {
    for (let i = 0; ; i++) {
      let r = null; try { r = await ask(url, { ...opts, signal: AbortSignal.timeout(30000) }); } catch { /* tried again below */ }
      if (r?.ok) return r;
      if (i === 2 || (r && r.status < 500)) { const e = new Error(`${what}: ${r ? `HTTP ${r.status}` : 'no answer'}`); e.status = r?.status; throw e; }
      await new Promise((ok) => setTimeout(ok, pause * 10));
    }
  };
  const gist = await (await get('gist', `https://gist.githubusercontent.com/raw/${s.gist}/sat-schedule-sync.json`)).json();
  const setup = clean({ ...clean({ loc: { name: '', ...s.loc }, tz: s.tz }), ...clean(gist.data) });
  if (!setup.loc || !setup.tz) throw new Error('PASS_ALERTS has no location. Copy it again from Settings.');
  const wanted = new Set(setup.alerts || []); let sats = [];
  if (wanted.size) {
    sats = (await (await get('satellite list', new URL('data/core.json', site))).json()).sats.filter((x) => wanted.has(x.n));
    if (sats.length < wanted.size) for (const [n, c, ...gp] of (await (await get('satellite list', new URL('data/rest.json', site))).json()).sats) if (wanted.has(n) && !sats.some((x) => x.n === n)) sats.push({ n, c, gp });
  }
  setOverrides(json('config/satellites.json'));
  const want = planAlerts({ setup, sats, dec: json('config/decoders.json'), text: json('i18n/en.json'), now });
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  const lines = (await (await get('ntfy', `${server}/${s.topic}/json?poll=1&sched=1`, { headers })).text()).trim();
  const { put, drop } = diffAlerts(want, lines ? lines.split('\n').map((l) => JSON.parse(l)) : [], now);
  const jobs = [...drop.map((id) => () => get('ntfy', `${server}/${s.topic}/${id}`, { method: 'DELETE', headers })),
    ...put.map((a) => () => get('ntfy', server, { method: 'POST', headers, body: JSON.stringify({ topic: s.topic, sequence_id: a.id, title: a.title, message: a.message, delay: String(Math.round(a.at / 1000)), priority: 4, tags: ['artificial_satellite'] }) }))];
  let done = 0;
  for (const job of jobs.slice(0, PER_RUN)) { await job(); done++; await new Promise((ok) => setTimeout(ok, pause)); }
  log(`Satellites switched on: ${wanted.size}. Alerts wanted: ${want.length}. Changed now: ${done}. Left for the next run: ${jobs.length - done}.`);
  return { want, put, drop, done };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { PASS_ALERTS, NTFY_TOKEN, REPO = '' } = process.env; const [owner, name] = REPO.split('/');
  if (!PASS_ALERTS) console.log('Phone notifications are not set up (no PASS_ALERTS secret). Nothing to do.');
  else await run({ secret: PASS_ALERTS, token: NTFY_TOKEN, site: `https://${owner}.github.io/${name}/` }).catch((e) => { console.log(`::error::${e.message}`); process.exitCode = 1; });
}
