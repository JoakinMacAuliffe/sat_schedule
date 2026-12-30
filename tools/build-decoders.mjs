// Regenerates site/config/decoders.json from local clones of SatDump and gr-satellites:
//   node tools/build-decoders.mjs <satdump clone> <gr-satellites clone>
// Only facts are extracted: pipeline ids, frequencies, symbol rates, deviations.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const [sd, gr] = process.argv.slice(2);
const commit = (d) => execFileSync('git', ['-C', d, 'log', '-1', '--format=%h %cs'], { encoding: 'utf8' }).trim();

// SatDump does not list which satellite a pipeline is for in a machine-readable way,
// so this table links pipelines to catalogue names. Unlisted pipelines are ignored.
const NAMES = {
  'meteor_m2-x_lrpt': '^METEOR[- ]M2?[- ]*2?[- ][34]$', 'meteor_m2-x_lrpt_80k': '^METEOR[- ]M2?[- ]*2?[- ][34]$',
  meteor_m2_lrpt: '^METEOR[- ]M ?2$', meteor_hrpt: '^METEOR[- ]M',
  noaa_hrpt: '^NOAA 1[589]$', noaa_dsb: '^NOAA 1[589]$', noaa_apt: '^NOAA 1[589]$',
  metop_ahrpt: '^METOP-[ABC]$', metop_dump: '^METOP-[ABC]$', metopsg_ddb: '^METOP-SG',
  fengyun3_ab_ahrpt: '^FENGYUN 3[AB]$', fengyun3_c_ahrpt: '^FENGYUN 3C$', fengyun3_d_ahrpt: '^FENGYUN 3D$',
  fengyun3_e_ahrpt: '^FENGYUN 3E$', fengyun3_f_ahrpt: '^FENGYUN 3F$', fengyun3_g_ahrpt: '^FENGYUN 3G$', fengyun3_h_ahrpt: '^FENGYUN 3H$',
  goes_hrit: '^GOES 1[6-9]$', goes_grb: '^GOES 1[6-9]$', elektro_lrit: '^ELEKTRO-L', elektro_hrit: '^ELEKTRO-L',
  gk2a_lrit: '^GEO-KOMPSAT-2A$', gk2a_hrit: '^GEO-KOMPSAT-2A$', msg_raw: '\\(MSG-\\d\\)$',
  npp_hrd: '^(SUOMI NPP|NOAA 20)', jpss_hrd: '^NOAA 2[1-9]', aqua_db: '^AQUA$', aura_db: '^AURA$', terra_db: '^TERRA$',
  oceansat3_argos: '^(OCEANSAT-3|EOS-06)', saral_l_band: '^SARAL$', stratosat_tk1_uhf: '^STRATOSAT',
};
// The files are JSON with comments and trailing commas.
const strip = (s) => s
  .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : ''))
  .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (m) => (m === ',' ? '' : m));

const pipelines = [];
const dir = `${sd}/resources/pipelines/`;
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  let j;
  try { j = JSON.parse(strip(fs.readFileSync(dir + f, 'utf8'))); } catch (e) { console.warn(f, e.message); continue; }
  for (const [id, v] of Object.entries(j)) {
    if (!NAMES[id] || !v.frequencies) continue;
    let sym;
    for (const s of Object.values(v.work || {})) for (const x of [s, ...Object.values(s || {})]) if (x?.symbolrate) sym = x.symbolrate;
    pipelines.push({ id, name: v.name, match: NAMES[id], f: v.frequencies.map((x) => x[1]), sym, rate: v.parameters?.samplerate?.value });
  }
}
for (const id of Object.keys(NAMES)) if (!pipelines.some((p) => p.id === id)) console.warn('No such SatDump pipeline:', id);

// SatYAML: a small fixed subset is enough (norad, and per transmitter frequency/modulation/baudrate/deviation).
const sats = {};
const ydir = `${gr}/python/satyaml/`;
for (const f of fs.readdirSync(ydir)) {
  if (!f.endsWith('.yml')) continue;
  const y = fs.readFileSync(ydir + f, 'utf8');
  const norad = /^norad:\s*(\d+)/m.exec(y)?.[1];
  const txs = y.split(/^transmitters:\s*$/m)[1];
  if (!norad || !txs) continue;
  const rows = txs.split(/^ {2}(?=\S)/m).slice(1).map((b) => {
    const g = (k) => new RegExp(`^ {4}${k}:\\s*(.+?)\\s*$`, 'm').exec(b)?.[1];
    const r = { f: Math.round(Number(g('frequency'))), m: g('modulation'), b: Number(g('baudrate')) || undefined };
    if (Number(g('deviation'))) r.dev = Math.abs(Number(g('deviation')));
    return r;
  }).filter((r) => r.f > 0);
  if (rows.length) sats[norad] = rows;
}
fs.writeFileSync(new URL('../site/config/decoders.json', import.meta.url), JSON.stringify({
  satdump: { url: 'https://github.com/SatDump/SatDump', commit: commit(sd), pipelines },
  grsatellites: { url: 'https://github.com/daniestevez/gr-satellites', commit: commit(gr), sats },
}));
console.log(pipelines.length, 'pipelines,', Object.keys(sats).length, 'gr-satellites entries');
