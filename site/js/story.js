// The satellite's purpose and history: photo, summary, key facts, timeline and details.
// Facts come from data/history.json and the snapshot. Anything the sources don't have is left out.
import { t, lang, known } from './i18n.js';
import { h, num, licence, GCAT } from './ui.js';
import { db } from './data.js';
import { nameOf, historyOf, omitOf } from './overrides.js';
import { orbitOf } from './expect.js';
import { kindName } from './info.js';
import { factsOf, purposeOf, timeline, yearsSince } from './facts.js';

const link = (url, text) => h('a', { href: url, rel: 'noopener' }, text);
const en = (...x) => h('span', { lang: 'en' }, ...x); // the sources write in English
const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);

/** "2002-12-20", "2002-12", "2002", with "~" for approximate dates. */
function when(d) {
  const p = d.replace('~', '').split('-'); const o = { year: 'numeric', timeZone: 'UTC', ...(p[1] && { month: 'short' }), ...(p[2] && { day: 'numeric' }) };
  const text = new Intl.DateTimeFormat(lang, o).format(Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1));
  return d.endsWith('~') ? t('story.about', { date: text }) : text;
}
function country(codes) {
  const names = new Intl.DisplayNames(lang, { type: 'region' });
  return codes.split(',').map((c) => { try { return names.of(c.trim()); } catch { return c.trim(); } }).filter(Boolean).join(', ');
}
const purpose = (sat, f) => { const p = purposeOf(sat, f, (sat.cat || []).map((i) => db.cats[i])); return { ...p, codes: p.codes.filter((c) => known(`for.${c}`)) }; };
const short = (p) => p.codes.map((c) => t(`for.${c}`)).join(', ');
/** Plain sentences on what it does, or that nobody says. */
const what = (p) => (p.codes.length ? p.codes.map((c) => t(c === 'COM' && p.ham ? 'for.COM.ham' : `for.${c}.what`)).join(' ') : t('story.unknown'));

/** A few words for the lists, or null while nothing is known. */
export const useOf = (sat, hist) => short(purpose(sat, factsOf(sat, hist, omitOf(sat)))) || null;

/** One line on what the satellite is, if somebody described it, or null. */
export function brief(sat, hist) {
  const f = factsOf(sat, hist, omitOf(sat));
  return f.ds ? en(cap(f.ds)) : null;
}

/** The same, with what it's used for: the start of a pass page. */
export const summary = (sat, hist, collected) => [brief(sat, hist), collected && h('span', { class: 'use' }, h('b', {}, `${t('story.usedFor')}: `), what(purpose(sat, factsOf(sat, hist, omitOf(sat)))))];

function figure(img, name) {
  const el = h('figure', { class: 'photo' },
    h('a', { href: img.page, rel: 'noopener', class: 'photo-a' }, h('img', { src: img.src, width: img.w, height: img.h, alt: img.cap || t('story.photoOf', { name }), loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', onerror: () => el.remove() })),
    h('figcaption', { class: 'hint' }, img.cap && h('span', { class: 'cap', lang: 'en' }, img.cap.replace(/\s-{2,}\s/g, ' ')), t('story.photo'), ' ', en(img.by.replace(/^credit:\s*/i, '').replace(/\.$/, '') || t('unknown')), ', ', img.url ? link(img.url, img.lic) : img.lic, ', ', link(img.page, 'Wikimedia Commons')));
  return el;
}

const facts = (rows, cls = '') => h('dl', { class: `facts ${cls}` }, rows.filter((r) => r && r[1]).map(([k, ...v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));

/** The whole section for the satellite page. `hist` is its entry in history.json, if there is one. */
export function storyBox(sat, hist, collected) {
  const f = factsOf(sat, hist, omitOf(sat)); const own = historyOf(sat); const name = nameOf(sat); const line = brief(sat, hist); const p = purpose(sat, f);
  const o = sat.gp && orbitOf(sat.gp); const ten = (x) => num(Math.round(x / 10) * 10); const years = f.ld && yearsSince(f.ld);
  const events = timeline(sat, f);
  const kinds = [...new Set((sat.tx || []).filter((x) => x.on).map(kindName))];
  const main = [
    f.op && [t('story.operator'), en(f.op.slice(0, 6).join(', ')), f.use && h('span', { class: 'hint' }, [...f.use].filter((c) => known(`use.${c}`)).map((c) => t(`use.${c}`)).join(', '))],
    (f.co || f.st) && [t('about.country'), f.co ? country(f.co) : en(f.st)],
    known(`os.${f.os}`) && [t('story.status'), t(`os.${f.os}`), h('span', { class: 'hint' }, t('story.statusBy'))],
  ].filter(Boolean);
  const size = f.dim && (f.dim[2] > Math.max(f.dim[0], f.dim[1]) ? t('story.sizeSpan', { a: num(f.dim[0], 1), b: num(f.dim[1], 1), c: num(f.dim[2], 1) }) : t('story.sizeText', { a: num(f.dim[0], 1), b: num(f.dim[1], 1) }));
  const more = [
    o && [t('about.orbit'), t(o.hi - o.lo < 40 ? 'about.orbitRound' : 'about.orbitText', { lo: ten(o.hi - o.lo < 40 ? (o.lo + o.hi) / 2 : o.lo), hi: ten(o.hi), min: num(o.min) })],
    f.mk && [t('story.maker'), en(f.mk.join(', '))],
    f.bus && [t('story.bus'), en(f.bus)],
    f.kg && [t('story.mass'), t('story.kg', { n: num(f.kg, f.kg < 10 ? 1 : 0) })],
    size && [t('story.size'), size],
    f.named && [t('story.named'), en(f.named.join(', '))],
    f.note && [t('story.note'), en(f.note)],
    kinds.length > 0 && [t('about.kinds'), kinds.join(', ')],
    f.cos && [t('story.cospar'), f.cos],
  ].filter(Boolean);
  const web = sat.web || f.web;
  return h('section', { class: 'story' }, h('h2', {}, t('about.title')),
    f.img && figure(f.img, name),
    line && h('p', { class: 'lead' }, line),
    (collected || p.codes.length > 0) && h('div', { class: 'usebox' }, h('h3', {}, t('story.usedFor')), h('p', {}, what(p)), !p.sure && p.codes.length > 0 && h('p', { class: 'hint' }, t('story.fromGroup'))),
    own ? h('p', {}, en(own.text), ' ', link(own.source, t('source')))
      : f.wiki && [h('p', {}, en(f.wiki.x)), h('p', { class: 'hint' }, link(`https://en.wikipedia.org/wiki/${encodeURIComponent(f.wiki.t.replaceAll(' ', '_'))}`, t('story.wiki')), ' ', t('story.wikiLicence'), ' ', licence('CC BY-SA 4.0'), '.')],
    facts(main, 'pair'),
    events.length > 0 && [h('h3', {}, t('story.timeline'), years > 0 && h('span', { class: 'hint' }, ` ${t(years === 1 ? 'story.year' : 'story.years', { n: years })}`)),
      h('ol', { class: 'timeline' }, events.map((e) => h('li', {}, h('b', {}, when(e.date)), h('span', {}, t(e.k, e)))))],
    web && h('p', {}, link(web, t('story.site', { host: new URL(web).hostname.replace(/^www\./, '') }))),
    more.length > 0 && h('details', {}, h('summary', {}, t('story.more')), facts(more, 'pair')),
    hist && h('p', { class: 'hint' }, t('story.sources'), ' ', link(GCAT, 'GCAT'), ' (Jonathan McDowell, ', licence('CC BY 4.0'), '), ', link('https://www.wikidata.org/', 'Wikidata'), ', ', link('https://db.satnogs.org/', 'SatNOGS DB'), ' (', licence('CC BY-SA 4.0'), '), ', link('https://celestrak.org/satcat/', 'CelesTrak'), '. ', t('story.sourcesNote', { date: when(collected.slice(0, 10)) })));
}
