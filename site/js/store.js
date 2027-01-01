// The user's choices, kept in this browser (and in their own gist if they turn on sync).
const KEY = 'sat-schedule.v1';
const SYNC = 'sat-schedule.sync'; // token and sync record: kept apart so they never leave this device
const CHANNEL = 'sat-schedule.channel';
const blank = () => ({
  setup: false, loc: null, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', rx: null, ant: null, sw: null,
  favs: [], presets: [], hours: 72, minEl: 25, onlyOk: true, onlyFav: false, theme: 'dark', txSel: {}, ovr: {}, fresh: {},
  alerts: [], alertLead: 10, alertMin: 25,
});
function read() {
  try { return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return blank(); }
}
export const state = read();
const listeners = [];
export const onSave = (fn) => listeners.push(fn);
/** quiet: don't tell listeners, for values that arrived by sync. */
export function save(patch, quiet) {
  Object.assign(state, patch);
  if (!quiet) listeners.forEach((fn) => fn(Object.keys(patch)));
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
/** Picks up what another tab of this browser has saved. */
export const reread = () => { let stored = null; try { stored = localStorage.getItem(KEY); } catch { /* blocked */ } return stored ? Object.assign(state, read()) : state; };
export function reset() { localStorage.removeItem(KEY); localStorage.removeItem(SYNC); localStorage.removeItem(CHANNEL); }
/** The name of the ntfy channel works like a password, so it isn't synced. */
export const channelStore = {
  get() { try { return localStorage.getItem(CHANNEL); } catch { return null; } },
  set(x) { try { localStorage.setItem(CHANNEL, x); } catch { /* storage blocked */ } },
};
export const syncStore = {
  get() { try { return JSON.parse(localStorage.getItem(SYNC)); } catch { return null; } },
  set(x) { try { if (x) localStorage.setItem(SYNC, JSON.stringify(x)); else localStorage.removeItem(SYNC); } catch { /* storage blocked: sync ends with the page */ } },
};
