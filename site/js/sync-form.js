// The "Sync between devices" form, used in Settings and in first-run setup.
import { t } from './i18n.js';
import { h, fill, field, check, ago } from './ui.js';

// GitHub's own page, with the name and the one permission this needs filled in.
const NEW_TOKEN = 'https://github.com/settings/personal-access-tokens/new?name=Pass%20schedule%20sync&description=Lets%20the%20pass%20schedule%20read%20and%20write%20gists&gists=write&expires_in=366';
export const syncText = (i) => (i.status === 'ok' || i.status === 'idle' ? (i.at ? t('sync.ok', { ago: ago(i.at) }) : '') : t(`sync.${i.status}`));

export function syncForm(sync) {
  const box = h('div', { class: 'editor' });
  function draw(problem) {
    const i = sync.info(); const msg = h('p', { class: `msg${problem ? ' bad' : ''}`, role: 'status' }, problem ? t(`sync.${problem}`) : i.on ? syncText(i) : '');
    if (!i.on) {
      let place = false;
      const token = h('input', { type: 'password', name: 'token', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
      const go = h('button', { class: 'btn' }, t('sync.connect'));
      fill(box, h('p', { class: 'hint' }, t('sync.about')),
        h('form', { class: 'editor', onsubmit: async (e) => {
          e.preventDefault(); const v = token.value.trim();
          if (!v) return;
          go.disabled = true; msg.className = 'msg'; msg.textContent = t('sync.busy');
          const s = await sync.connect(v, place);
          draw(s === 'ok' ? null : s);
        } },
        h('p', {}, h('a', { href: NEW_TOKEN, target: '_blank', rel: 'noopener' }, t('sync.create')), h('span', { class: 'hint' }, ` ${t('sync.createHint')}`)),
        field(t('sync.token'), token, t('sync.tokenHint')),
        check(t('sync.place'), place, (on) => { place = on; }), h('p', { class: 'hint' }, t('sync.placeHint')), h('div', {}, go)), msg);
      return;
    }
    const act = (f) => async (e) => { e.currentTarget.disabled = true; msg.className = 'msg'; msg.textContent = t('sync.busy'); await f(); draw(); };
    fill(box, msg, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: act(() => sync.run()) }, t('sync.now')),
      h('button', { type: 'button', class: 'btn ghost', onclick: async () => { if (confirm(t('sync.stopAsk'))) { await sync.disconnect(); draw(); } } }, t('sync.stop'))),
    check(t('sync.place'), i.place, async (on) => { msg.textContent = t('sync.busy'); await sync.setPlace(on); draw(); }), h('p', { class: 'hint' }, t('sync.placeHint')),
    i.url?.startsWith('https://gist.github.com/') && h('p', {}, h('a', { href: i.url, target: '_blank', rel: 'noopener' }, t('sync.open'))));
  }
  draw();
  box.refresh = () => { if (sync.info().on && box.isConnected && !box.contains(document.activeElement)) draw(); };
  return box;
}
