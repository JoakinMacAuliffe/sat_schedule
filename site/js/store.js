// The user's choices, kept only in this browser.
const KEY = 'sat-schedule.v1';
const blank = () => ({
  setup: false, loc: null, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', rx: null, ant: null, sw: null,
  favs: [], presets: [], hours: 72, minEl: 25, onlyOk: true, theme: 'dark', txSel: {}, ovr: {}, fresh: {},
});
function read() {
  try { return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return blank(); }
}
export const state = read();
export function save(patch) {
  Object.assign(state, patch);
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
export function reset() { localStorage.removeItem(KEY); }
