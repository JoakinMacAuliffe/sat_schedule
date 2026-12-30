// Writes the app's own predictions for a spread of orbits and places, for skyfield_ref.py.
import fs from 'node:fs';
import { toSatrec, observer, findPasses, epochMs } from '../site/js/orbit.js';

const { sats } = JSON.parse(fs.readFileSync(new URL('../site/data/core.json', import.meta.url)));
const rest = JSON.parse(fs.readFileSync(new URL('../site/data/rest.json', import.meta.url))).sats;
const all = [...sats.filter((s) => s.gp).map((s) => ({ n: s.n, name: s.c, gp: s.gp })), ...rest.map(([n, name, ...gp]) => ({ n, name, gp }))];
const by = (n) => all.find((s) => s.n === n);
const six = all.filter((s) => s.n > 99999);
const heo = all.filter((s) => s.gp[2] > 0.5);
const meo = all.filter((s) => s.gp[1] > 1.9 && s.gp[1] < 2.2);
const pick = [by(25544), by(57166), by(59051), by(43689), by(7530), by(27607), six[0], six[Math.floor(six.length / 2)], six.at(-1), heo[0], heo.find((s) => /MOLNIYA/.test(s.name)), heo.find((s) => s.n > 100000), meo.find((s) => s.gp[2] < 0.05)].filter(Boolean);
const locs = [
  { name: 'Reykjavik', lat: 64.15, lon: -21.94, alt: 30 }, { name: 'Denver', lat: 39.74, lon: -104.99, alt: 1609 },
  { name: 'Quito', lat: -0.23, lon: -78.52, alt: 2850 }, { name: 'Santiago', lat: -33.45, lon: -70.67, alt: 570 },
  { name: 'Sydney', lat: -33.87, lon: 151.21, alt: 20 }, { name: 'Ushuaia', lat: -54.8, lon: -68.3, alt: 10 },
];
const newest = Math.max(...pick.map((s) => epochMs(s.gp)));
const t0 = Math.ceil(newest / 3600e3) * 3600e3; const t1 = t0 + 72 * 3600e3;
const jobs = [];
for (const loc of locs) for (const s of pick) {
  jobs.push({ ...s, loc, t0, t1, passes: findPasses(toSatrec(s.n, s.gp), observer(loc), t0, t1, 0).passes });
}
fs.mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./out/ours.json', import.meta.url), JSON.stringify(jobs));
console.log(pick.map((s) => `${s.name} (${s.n})`).join(', '));
