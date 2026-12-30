// All user-visible text lives in i18n/<lang>.json. To add a language: copy en.json,
// translate the values, and add the code to LANGS.
export const LANGS = ['en'];
let text = {};
export let lang = 'en';

export async function loadText() {
  const want = (navigator.languages || []).map((l) => l.slice(0, 2)).find((l) => LANGS.includes(l)) || 'en';
  const get = async (l) => (await fetch(`i18n/${l}.json`)).json();
  text = await get('en');
  if (want !== 'en') { text = { ...text, ...(await get(want)) }; lang = want; }
  document.documentElement.lang = lang;
}
/** Whether a text exists, for codes that come from the data and may be new. */
export const known = (key) => key in text;
export const t = (key, vars) => {
  const s = text[key];
  if (s === undefined) { console.warn('Missing text:', key); return key; }
  return vars ? s.replace(/\{(\w+)\}/g, (_, v) => (vars[v] ?? '')) : s;
};
