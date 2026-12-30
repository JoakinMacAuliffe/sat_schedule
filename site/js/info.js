// "What to expect" and "About this satellite". Text comes from i18n, facts from the snapshot.
import { t, lang } from './i18n.js';
import { h, num, mhz } from './ui.js';
import { centre } from './radio.js';
import { nameOf, aboutOf } from './overrides.js';
import { kindOf, heardOn, orbitOf, AUDIBLE } from './expect.js';

const DAY = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' };
const date = (d) => new Intl.DateTimeFormat(lang, DAY).format(Date.parse(d));
// Only the date is known, so this counts days: "today", "yesterday", "21 days ago".
const daysAgo = (d) => new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(Math.min(0, Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(d)) / -864e5)), 'day');
const link = (url, text) => h('a', { href: url, rel: 'noopener' }, text);
const facts = (rows) => h('dl', { class: 'facts' }, rows.filter((r) => r && r[1]).map(([k, ...v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));

export const kindName = (tx) => t(`kind.${kindOf(tx)}`);

/** One sentence on when this frequency was last heard. */
function lastText(r) {
  if (!r.checked) return t('heard.unchecked');
  if (r.last) return t(r.last.mode ? 'heard.lastMode' : 'heard.last', { date: date(r.last.date), ago: daysAgo(r.last.date), mode: r.last.mode });
  return r.since ? t('heard.since', { date: date(r.since) }) : t('heard.never');
}
export const lastHeard = (sat, tx) => { const r = heardOn(sat, tx); return r.checked ? `${t('heard.label')}: ${lastText(r)}` : null; };

/** The box on the pass page (with the light at the pass) and on the satellite page (without). */
export function expectBox(sat, tx, { light, more } = {}) {
  const kind = kindOf(tx); const r = heardOn(sat, tx); const about = aboutOf(sat);
  const links = [r.last?.audio && link(r.last.audio, t(AUDIBLE.includes(kind) ? 'heard.listen' : 'heard.audio')), r.last?.image && link(r.last.image, t('heard.waterfall'))].filter(Boolean);
  return h('section', { class: 'panel expect', 'aria-labelledby': 'expect' },
    h('h2', { id: 'expect' }, t('exp.title')),
    h('p', { class: 'kind' }, h('b', {}, t(`kind.${kind}`)), ' ', h('span', { class: 'hint' }, t('exp.on', { f: mhz(centre(tx)) }))),
    about && h('p', {}, about.text, ' ', link(about.source, t('source'))),
    facts([
      [t('exp.signal'), t(`kind.${kind}.hear`)],
      [t('exp.get'), t(`kind.${kind}.get`), kind === 'lrpt' && light === 'night' && ` ${t('exp.night')}`],
      [t('heard.label'), lastText(r), links.length > 0 && h('span', { class: 'links' }, links), r.all > 0 && h('span', { class: 'hint' }, t('heard.score', { good: num(r.good), all: num(r.all) })), r.checked && h('span', { class: 'hint' }, t('heard.checked', { date: date(r.checked) }))],
    ]),
    h('p', { class: 'hint' }, t('exp.general'), ' ', (r.checked || r.all > 0) && t('heard.caveat')),
    more && h('a', { class: 'more', href: `#/sat/${sat.n}` }, t('about.more', { name: nameOf(sat) })));
}

function countries(codes) {
  const names = new Intl.DisplayNames(lang, { type: 'region' });
  return codes.split(',').map((c) => { try { return names.of(c.trim()); } catch { return c.trim(); } }).filter(Boolean).join(', ');
}

/** What the sources know about the satellite itself; facts they don't have are left out. */
export function aboutBox(sat) {
  const o = sat.gp && orbitOf(sat.gp); const ten = (x) => num(Math.round(x / 10) * 10);
  const kinds = [...new Set((sat.tx || []).filter((x) => x.on).map(kindName))];
  const rows = [
    sat.la && [t('about.launched'), date(sat.la)],
    sat.co && [t('about.country'), countries(sat.co)],
    o && [t('about.orbit'), t(o.hi - o.lo < 40 ? 'about.orbitRound' : 'about.orbitText', { lo: ten(o.hi - o.lo < 40 ? (o.lo + o.hi) / 2 : o.lo), hi: ten(o.hi), min: num(o.min) })],
    kinds.length > 0 && [t('about.kinds'), kinds.join(', ')],
    sat.web && [t('about.web'), link(sat.web, new URL(sat.web).hostname.replace(/^www\./, ''))],
  ].filter(Boolean);
  return rows.length ? h('section', {}, h('h2', {}, t('about.title')), facts(rows)) : null;
}
