// Phone notifications, switched on per satellite. tools/send-alerts.mjs reads these choices from the
// user's sync gist and queues the alerts; the page itself never talks to ntfy.
import { t } from './i18n.js';
import { h, fill, field, select } from './ui.js';
import { state, save, channelStore } from './store.js';

export const alertOn = (n) => state.alerts.includes(n);
export function alertButton(s, sync) {
  const box = h('div', { class: 'alert-box' });
  const draw = () => { const on = alertOn(s.n); fill(box,
    h('button', { type: 'button', class: 'btn ghost', 'aria-pressed': on, onclick: () => { save({ alerts: on ? state.alerts.filter((x) => x !== s.n) : [...state.alerts, s.n] }); draw(); box.querySelector('button').focus(); } }, t(on ? 'alert.stop' : 'alert.start')),
    h('p', { class: 'hint', role: 'status' }, on ? [t('alert.isOn', { n: state.alertLead, el: state.alertMin }), ' ', sync.info().on ? t('alert.delay') : t('alert.noSync'), ' ', h('a', { href: '#/settings' }, t('alert.open'))] : '')); };
  draw(); return box;
}

const make = () => { const c = 'abcdefghijkmnpqrstuvwxyz23456789'; return `passes-${[...crypto.getRandomValues(new Uint8Array(24))].map((x) => c[x % 32]).join('')}`; };
const copyRow = (label, value) => {
  const i = h('input', { type: 'text', readonly: true, value, onfocus: () => i.select() }); const msg = h('span', { class: 'hint', role: 'status' });
  return [field(label, i), h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: async () => { try { await navigator.clipboard.writeText(value); msg.textContent = t('alert.copied'); } catch { i.focus(); i.select(); msg.textContent = t('alert.copyFail'); } } }, t('alert.copy')), msg)];
};
/** Where this copy of the page lives on GitHub, if it's on github.io. */
const repo = () => { const m = /^([\w-]+)\.github\.io$/.exec(location.hostname); const p = location.pathname.split('/')[1]; return m && p ? `https://github.com/${m[1]}/${p}` : null; };

export function alertForm(sync, nameFor) {
  const box = h('div', { class: 'editor' });
  function draw() {
    const i = sync.info(); const topic = channelStore.get(); const link = repo(); const out = (path, text) => (link ? h('a', { href: `${link}/${path}`, target: '_blank', rel: 'noopener' }, text) : text);
    const min = h('input', { type: 'number', min: 0, max: 89, value: state.alertMin, onchange: () => { const v = Math.min(89, Math.max(0, Number(min.value) || 0)); min.value = v; save({ alertMin: v }); } });
    const secret = topic && i.id && state.loc && JSON.stringify({ gist: i.id, topic, loc: { lat: Number(state.loc.lat.toFixed(2)), lon: Number(state.loc.lon.toFixed(2)), alt: state.loc.alt || 0 }, tz: state.tz });
    fill(box, h('p', { class: 'hint' }, t('alert.about')),
      h('div', { class: 'filters' }, field(t('alert.lead'), select([5, 10, 15, 30, 60].map((x) => [x, t('alert.minutes', { n: x })]), state.alertLead, (v) => save({ alertLead: Number(v) }))), field(t('alert.min'), min)),
      state.alerts.length ? h('ul', { class: 'plain' }, state.alerts.map((n) => h('li', {}, h('a', { href: `#/sat/${n}` }, nameFor(n)), ' ', h('button', { type: 'button', class: 'link', 'aria-label': t('alert.removeName', { name: nameFor(n) }), onclick: () => { save({ alerts: state.alerts.filter((x) => x !== n) }); draw(); } }, t('alert.remove'))))) : h('p', {}, t('alert.none')),
      h('details', { open: !!topic && !!i.id }, h('summary', {}, t('alert.setup')), h('p', { class: 'hint' }, t('alert.owner')),
        !i.on || !i.id ? h('p', {}, t('alert.needSync'))
          : !topic ? h('button', { type: 'button', class: 'btn', onclick: () => { channelStore.set(make()); draw(); } }, t('alert.begin'))
            : h('ol', {}, h('li', {}, h('p', {}, t('alert.step1'), ' ', h('a', { href: 'https://ntfy.sh/', target: '_blank', rel: 'noopener' }, 'ntfy.sh')), copyRow(t('alert.channel'), topic)),
              h('li', {}, h('p', {}, t('alert.step2', { name: 'PASS_ALERTS' }), ' ', out('settings/secrets/actions/new', t('alert.secretLink'))), copyRow(t('alert.secret'), secret), h('p', { class: 'hint' }, t('alert.secretHint'))),
              h('li', {}, h('p', {}, t('alert.step3'), ' ', out('actions/workflows/alerts.yml', t('alert.runLink')))))),
      h('p', { class: 'hint' }, t('alert.privacy')));
  }
  draw();
  box.refresh = () => { if (box.isConnected && !box.contains(document.activeElement)) draw(); };
  return box;
}
