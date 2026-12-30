// Pure helpers for fetch-history.mjs, kept apart so they can be tested.

/** GCAT tables: tab-separated, the first line is a header starting with "#", other "#" lines are comments. */
export function table(text) {
  const lines = text.split('\n'); const head = lines[0].replace(/^#/, '').split('\t');
  return lines.slice(1).filter((l) => l && l[0] !== '#').map((l) => { const c = l.split('\t'); return Object.fromEntries(head.map((k, i) => [k, (c[i] || '').trim()])); });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** GCAT "vague date" ("2002 Dec 20 1715", "2008?", "*") -> "2002-12-20", "2008", "" ; a trailing ? is kept as "~". */
export function vague(d) {
  const m = /^(\d{4})(?:\s+([A-Z][a-z]{2})(?:\s+(\d{1,2}))?)?/.exec(d || '');
  if (!m) return '';
  const mon = MONTHS.indexOf(m[2]) + 1;
  return m[1] + (mon ? `-${String(mon).padStart(2, '0')}${m[3] ? `-${m[3].padStart(2, '0')}` : ''}` : '') + (/\?/.test(d) ? '~' : '');
}

const blank = (x) => !x || x === '-' || x === 'UNK';
/** "AMNA/VANDU" -> the organisations' English names. */
export const orgNames = (codes, orgs) => (blank(codes) ? [] : [...new Set(codes.replace(/\?/g, '').split('/').map((c) => {
  const o = orgs.get(c); return o ? (blank(o.EName) ? o.Name : o.EName).replace(/\s+/g, ' ') : '';
}).filter((x) => !blank(x)))]);

/** "NAV/COM", "SIG*", "COM?" -> ["NAV", "COM"], ... */
export const codes = (x) => (blank(x) ? [] : x.replace(/[*?]/g, '').split('/').filter(Boolean));

/** Whole sentences from the start of a text, up to about `max` characters. */
export function shorten(text, max = 600) {
  const all = text.replace(/\([\s,;]*\)/g, '').replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1').trim().split(/(?<=[a-z0-9)"”%]\.) (?=[A-Z])/);
  let out = all[0] || '';
  for (const s of all.slice(1)) { if (out.length + s.length + 1 > max) break; out += ` ${s}`; }
  return out;
}

/** Is this article, found only by name, really about this satellite? It must say so and give the launch year. */
export const isAbout = (page, year) => !!year && /satellite|spacecraft|cubesat|space station|space telescope|space observatory/i.test((page?.extract || '').slice(0, 400)) && page.extract.includes(year);

/** Lower case, letters and digits only, no accents, for comparing names. */
export const same = (x) => (x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Numbers in Wikidata are sometimes wrong, so one of the satellite's names must also appear there. */
export const sharesName = (names, texts) => {
  const all = texts.map(same).filter((x) => x.length > 2);
  return names.map(same).filter((x) => x.length > 2).some((n) => all.some((x) => x.includes(n) || n.includes(x)));
};

/**
 * GCAT rows by name, for satellites that SatNOGS lists under a temporary number. Names used by more than
 * one satellite are left out, because they can't tell which one it is.
 */
export function nameIndex(rows) {
  const m = new Map();
  for (const r of rows) for (const k of new Set([r.Name, r.PLName, ...(r.AltNames || '').split(',')].map(same))) if (k.length > 3) m.set(k, m.has(k) && m.get(k) !== r ? null : r);
  return m;
}

// GCAT gives official names in the local language; these are the usual English ones.
const SITES = {
  VSFBS: 'Vandenberg, California', VS: 'Vandenberg, California', V: 'Vandenberg, California', VSFB: 'Vandenberg, California', CC: 'Cape Canaveral, Florida', KSC: 'Kennedy Space Center, Florida', MARS: 'Wallops Island, Virginia', WIMB: 'Wallops Island, Virginia', KLC: 'Kodiak, Alaska',
  VOST: 'Vostochny, Russia', 'GIK-1': 'Plesetsk, Russia', 'NIIP-53': 'Plesetsk, Russia', YAS: 'Yasny, Russia', 'GIK-5': 'Baikonur, Kazakhstan', JQ: 'Jiuquan, China', TYSC: 'Taiyuan, China', XSC: 'Xichang, China', WEN: 'Wenchang, China', HCSLS: 'Wenchang, China', YJ: 'Yangjiang, China', HHAI: 'a platform in the Yellow Sea, China',
  SHAR: 'Sriharikota, India', CSG: 'Kourou, French Guiana', MAHIA: 'Mahia, New Zealand', TNSC: 'Tanegashima, Japan', USC: 'Uchinoura, Japan', KASC: 'Uchinoura, Japan', NARO: 'Naro Space Center, South Korea', AND: 'Andøya, Norway', WOO: 'Woomera, Australia', PALB: 'Palmachim, Israel', SHAHR: 'Shahroud, Iran', SEM: 'Semnan, Iran', SOHAE: 'Sohae, North Korea',
};
export const siteName = (code, gcatName) => SITES[code] || gcatName || '';
/** The usual rocket name: "Chang Zheng 4B" -> "Long March 4B", "Delta 7920-10C" -> its family, "Delta 2". */
export const rocketName = (type, family) => (/^(Delta \d{4}|Thorad|Kosmos 11K)/.test(type) && family && family !== '-' ? family : (type || '').replace('Chang Zheng', 'Long March').replace(/^Soyuz-2-1(\w)$/, (_, v) => `Soyuz-2.1${v.toLowerCase()}`));

/** CelesTrak's operational status codes; unknown and decayed ones are left out. */
export const STATUS = { '+': 'work', '-': 'dead', P: 'part', B: 'spare', S: 'spare', X: 'ext' };

export const plain = (html) => (html || '').replace(/<(style|script)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

/** A Commons imageinfo page -> what the site needs to show and credit it, or null if the licence isn't stated. */
export function photo(page) {
  const i = page?.imageinfo?.[0]; const m = i?.extmetadata; const lic = plain(m?.LicenseShortName?.value);
  const src = i?.thumburl?.split('?')[0]; const host = src && new URL(src).hostname;
  if (!lic || !['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(host) || !/^image\/(jpeg|png|webp|svg)/.test(i.mime)) return null;
  const cut = (x, n) => (x.length > n ? `${x.slice(0, n).replace(/\s+\S*$/, '')}…` : x);
  const url = m.LicenseUrl?.value;
  return { src, w: i.thumbwidth, h: i.thumbheight, page: i.descriptionurl.split('?')[0], by: cut(plain(m.Artist?.value) || plain(m.Credit?.value), 90), lic, ...(/^https?:/.test(url) && { url }), cap: cut(plain(m.ImageDescription?.value), 160) };
}
