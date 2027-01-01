// End-to-end checks in Chrome. Set CHROME to your browser's path if it isn't google-chrome.
// Screenshots go to tests/out/.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serve } from '../tools/serve.mjs';
import { fakeGitHub } from './fake-github.mjs';

const out = new URL('./out/', import.meta.url).pathname; fs.mkdirSync(out, { recursive: true });
const server = await serve(0, { prefix: '/sat_schedule/', version: 'test' }); const base = `http://localhost:${server.address().port}/sat_schedule/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
const receivers = JSON.parse(fs.readFileSync(new URL('../site/config/receivers.json', import.meta.url)));
const software = JSON.parse(fs.readFileSync(new URL('../site/config/software.json', import.meta.url)));
const seeded = (over) => JSON.stringify({ setup: true, loc: { name: 'Test place', lat: -33.45, lon: -70.67, alt: 570 }, tz: 'America/Santiago', rx: { ...receivers[0], lna: 'none' }, ant: { type: 'vdipole', ranges: [[137, 138], [144, 148], [420, 450]] }, sw: software[1], presets: ['weather', 'amateur'], ...over });

async function open(opts, seed) {
  const ctx = await browser.newContext({ timezoneId: 'America/Santiago', ...opts });
  if (seed) await ctx.addInitScript((s) => { if (!localStorage.getItem('sat-schedule.v1')) localStorage.setItem('sat-schedule.v1', s); }, seed);
  const page = await ctx.newPage(); page.setDefaultTimeout(6000); page.errors = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) page.errors.push(m.text()); });
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto(base);
  return { ctx, page };
}
const fits = async (page, what) => { const [a, b] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= b, `${what}: page is ${a}px wide in a ${b}px window`); };
const shot = (page, n, full = false) => page.screenshot({ path: `${out}${n}.png`, fullPage: full });
const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sat-schedule.v1')));
// By name only: other rows can mention a satellite too ("Overlaps ...").
const passOf = (page, name) => page.locator('.pass', { has: page.locator('strong', { hasText: name }) });
const next = (page) => page.getByRole('button', { name: 'Next', exact: true });

const flows = {
  async 'first run, phone 390px, place search'() {
    const { ctx, page } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
    await page.getByText('Step 1 of 5').waitFor(); assert.ok(await next(page).isDisabled());
    await page.route('https://geocoding-api.open-meteo.com/**', (r) => (process.env.LIVE ? r.continue() : r.fulfill({ json: { results: [{ name: 'Valparaíso', admin1: 'Valparaíso', country: 'Chile', latitude: -33.036, longitude: -71.62963, elevation: 15, timezone: 'America/Santiago' }] } })));
    await page.getByRole('searchbox').fill('Valparaíso'); await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.locator('.choice').first().click(); assert.ok((await store(page)).loc.lat < -30); await fits(page, 'location'); await shot(page, '1-location', true); await next(page).click();
    await page.getByLabel('Receiver', { exact: false }).first().selectOption('rtlsdr-blog'); await fits(page, 'receiver'); await shot(page, '2-receiver', true); await next(page).click();
    await page.getByLabel('Antenna type').selectOption('vdipole'); assert.ok(await next(page).isDisabled()); await page.getByLabel(/Weather VHF/).check(); await fits(page, 'antenna'); await next(page).click();
    await page.getByLabel(/Program/).selectOption('satdump'); await next(page).click();
    await page.getByLabel(/^Weather/).check(); await page.getByRole('button', { name: 'Show my passes' }).click();
    await page.locator('.hero').waitFor(); await fits(page, 'passes'); await shot(page, '3-passes'); await shot(page, '3-passes-full', true);
    // A Meteor-M pass, its settings, an override and a reload.
    await passOf(page, /METEOR M2-[34]/).first().click(); await page.getByRole('heading', { name: 'Doppler shift' }).waitFor();
    const text = await page.locator('main').innerText();
    for (const x of ['MHz', 'meteor_m2-x_lrpt', '1.024 MS/s', 'cm', 'Horizontal, 120°', 'doesn’t guarantee'.replace('’', "'")]) assert.ok(text.includes(x), `pass page lacks ${x}`);
    await fits(page, 'pass'); await shot(page, '4-pass', true);
    await page.getByRole('button', { name: 'Edit Starting gain' }).click(); await page.getByLabel('Starting gain').fill('38 dB'); await page.getByRole('button', { name: 'Save' }).click();
    await page.getByText('38 dB').waitFor(); await page.reload(); await page.getByText('38 dB').waitFor();
    await page.getByRole('button', { name: 'Undo my value' }).click(); await page.getByText('30 dB').waitFor();
    await page.getByRole('button', { name: 'Edit Frequency' }).click(); await page.getByLabel(/Frequency \(MHz\)/).fill('435'); await page.getByRole('button', { name: 'Save' }).click(); await page.getByText("Your antenna isn't set up for 435.000 MHz", { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Red night mode' }).click(); await page.evaluate(() => scrollTo(0, 0)); await shot(page, '5-red'); assert.equal((await store(page)).theme, 'red');
    return { ctx, page };
  },
  async 'desktop, geolocation, full catalogue'() {
    const { ctx, page } = await open({ viewport: { width: 1280, height: 900 }, geolocation: { latitude: 64.15, longitude: -21.94 }, permissions: ['geolocation'], timezoneId: 'Atlantic/Reykjavik' });
    await page.getByRole('button', { name: 'Use my location' }).click(); await page.getByText('Using Reykjavík').waitFor(); assert.equal(await page.locator('#where').innerText(), 'Reykjavík'); assert.equal((await store(page)).tz, 'Atlantic/Reykjavik'); await next(page).click();
    await page.getByLabel('Receiver', { exact: false }).first().selectOption('custom'); assert.ok(await next(page).isDisabled());
    await page.getByLabel(/Frequency ranges/).fill('nonsense'); await page.getByLabel(/Frequency ranges/).blur(); assert.equal(await page.getByLabel(/Frequency ranges/).getAttribute('aria-invalid'), 'true');
    await page.getByLabel(/Frequency ranges/).fill('24-1766, 2000-2400'); await page.getByLabel(/Sample rates/).fill('2.4'); await page.getByLabel(/Sample rates/).blur(); await next(page).click();
    await page.getByLabel('Antenna type').selectOption('yagi'); await page.getByLabel(/70 cm/).check(); await next(page).click();
    await page.getByLabel(/Program/).selectOption('none'); await next(page).click(); await page.getByRole('button', { name: 'Show my passes' }).click();
    await page.getByText(/of 17,\d+ satellites$/).waitFor();
    await page.getByRole('searchbox').fill('25544'); assert.equal(await page.locator('.sat').count(), 1);
    await page.getByRole('button', { name: /^Add .* to favourites/ }).click();
    await page.getByRole('searchbox').fill('starlink'); await page.getByLabel(/With an active transmitter/).uncheck(); assert.ok((await page.locator('.sat').count()) >= 40);
    await page.getByRole('searchbox').fill('100057'); assert.equal(await page.locator('.sat').count(), 1);
    await page.getByRole('searchbox').fill(''); await page.getByLabel('Mode', { exact: false }).and(page.locator('select')).selectOption('SSTV'); await page.getByLabel('Band', { exact: false }).and(page.locator('select')).selectOption('2m'); assert.ok((await page.locator('.sat').count()) >= 1); await shot(page, '6-satellites');
    await page.getByRole('link', { name: 'Passes', exact: true }).click(); await page.getByLabel(/Minimum peak/).fill('5'); await page.getByLabel(/Minimum peak/).blur(); await page.locator('.hero').waitFor(); await shot(page, '7-desktop');
    const at = Date.now(); await page.locator('.hero h1 a').click(); await page.getByRole('heading', { name: 'Doppler shift' }).waitFor(); assert.ok(Date.now() - at < 3000); await page.locator('.dop').hover(); await shot(page, '8-desktop-pass', true);
    return { ctx, page };
  },
  async 'offline after one visit'() {
    const { ctx, page } = await open({ viewport: { width: 390, height: 844 } }, seeded());
    await page.locator('.hero').waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready);
    for (let i = 0; ; i++) {
      if (await page.evaluate(async () => (await (await caches.open('sat-data')).keys()).length === 4)) break;
      assert.ok(i < 60, 'data was never cached'); await page.waitForTimeout(200);
    }
    await ctx.setOffline(true); page.errors.length = 0; await page.reload();
    await page.locator('.hero').waitFor(); await page.getByText("You're offline", { exact: false }).waitFor();
    assert.ok((await page.locator('.pass').count()) > 10); await shot(page, '9-offline');
    await page.locator('.hero h1 a').click(); await page.getByRole('heading', { name: 'Settings for this pass' }).waitFor();
    await page.goto(`${base}#/sats`); await page.getByRole('searchbox').fill('starlink'); await page.getByLabel(/With an active transmitter/).uncheck(); await page.locator('.sat').nth(5).waitFor();
    page.errors = page.errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e));
    return { ctx, page };
  },
  async 'corrections: names, search, warnings, saved choice, 320px'() {
    const { ctx, page } = await open({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' }, seeded({ presets: [], favs: [43017, 57166, 25544], minEl: 0, onlyOk: false }));
    // The shipped config may have no warning at all, so add one here.
    await page.route('**/config/satellites.json', async (r) => { const j = await (await r.fetch()).json(); j[57166].warning = { text: 'Test warning for this satellite.', date: '2026-12-30', source: 'https://example.org/report' }; await r.fulfill({ json: j }); });
    await page.reload(); await page.locator('.hero').waitFor();
    await page.waitForTimeout(1200); // the list is redrawn once in its first second
    const row = passOf(page, 'METEOR M2-3').first(); assert.match(await row.innerText(), /Caution: Test warning/); await fits(page, 'list with warning'); await row.scrollIntoViewIfNeeded(); await shot(page, '12-warning-list');
    assert.ok(!(await passOf(page, 'AO-91').first().innerText()).includes('Test warning'));
    assert.match(await passOf(page, 'AO-91').first().innerText(), /Caution: Telemetry heard on 29 December, but voice not in recent AMSAT reports/);
    await row.click(); await page.getByRole('heading', { name: 'Settings for this pass' }).waitFor(); await page.getByText('Test warning', { exact: false }).waitFor(); assert.equal(await page.getByRole('link', { name: 'Source' }).first().getAttribute('href'), 'https://example.org/report');
    const text = await page.locator('main').innerText(); assert.ok(text.includes('Reported 2026-12-30') && text.includes('137.900 MHz')); await fits(page, 'pass with warning'); await shot(page, '13-warning-pass');
    await page.goto(`${base}#/`); await passOf(page, 'AO-91').first().click();
    await page.getByRole('heading', { name: 'Settings for this pass' }).waitFor(); await page.getByText('Its battery is failing', { exact: false }).waitFor(); assert.equal(await page.getByRole('link', { name: 'Source' }).first().getAttribute('href'), 'https://www.amsat.org/status/');
    const menu = page.getByLabel(/^Transmitter/); assert.match(await menu.locator('option:checked').innerText(), /FM: Mode U\/V FM Voice/);
    await menu.selectOption({ label: await menu.locator('option', { hasText: 'DUV' }).innerText() }); await page.reload(); await menu.waitFor(); assert.match(await menu.locator('option:checked').innerText(), /DUV/);
    await page.goto(`${base}#/sats`);
    for (const [q, name] of [['AO-91', 'AO-91'], ['fox-1b', 'AO-91'], ['DOSAAF', 'RS-44'], ['SO-50', 'SO-50']]) { await page.getByRole('searchbox').fill(q); await page.locator('.sat').first().locator('strong', { hasText: name }).waitFor(); }
    page.errors = page.errors.filter((e) => !/registration blocked by Playwright/.test(e));
    return { ctx, page };
  },
  async 'sync: laptop to a new phone and back'() {
    const gh = fakeGitHub('test-token'); const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type,x-github-api-version', 'access-control-allow-methods': 'GET,POST,PATCH' };
    const mock = (ctx) => ctx.route('https://api.github.com/**', (r) => { const q = r.request(); if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors }); const x = gh.handle(q.method(), q.url(), q.headers().authorization, q.postDataJSON()); return r.fulfill({ status: x.status, json: x.body, headers: cors }); });
    const lap = await open({ viewport: { width: 1280, height: 900 } }, seeded({ favs: [25544, 100057] })); await mock(lap.ctx);
    await lap.page.locator('.hero').waitFor(); await lap.page.goto(`${base}#/settings`);
    await lap.page.getByLabel(/GitHub token/).fill('wrong'); await lap.page.getByRole('button', { name: 'Connect' }).click(); await lap.page.getByText("GitHub didn't accept the token", { exact: false }).waitFor(); lap.page.errors.length = 0;
    await lap.page.getByLabel(/GitHub token/).fill('test-token'); await lap.page.getByRole('button', { name: 'Connect' }).click(); await lap.page.getByText(/^Synced 0 min ago/).waitFor(); await fits(lap.page, 'sync settings');
    // A new phone: connect on the first screen, choose a location, done.
    const ph = await open({ viewport: { width: 320, height: 640 } }); await mock(ph.ctx); const { page } = ph;
    await page.getByText('Already set up on another device?').click(); await fits(page, 'sync in setup'); await shot(page, '14-sync-setup', true);
    await page.getByLabel(/GitHub token/).fill('test-token'); await page.getByRole('button', { name: 'Connect' }).click(); await page.getByText('Your setup has arrived', { exact: false }).waitFor();
    await page.getByLabel('Latitude (°)').fill('40'); await page.getByLabel('Longitude (°)').fill('-3'); await page.getByLabel('Longitude (°)').blur(); await page.getByRole('button', { name: 'Show my passes' }).click(); await page.locator('.hero').waitFor();
    let s = await store(page); assert.equal(s.rx.id, 'rtlsdr-blog'); assert.deepEqual(s.favs, [25544, 100057]); assert.equal(s.loc.lat, 40); assert.ok(!JSON.stringify(gh.data()).includes('Test place'));
    // Star something on the phone; it reaches the laptop, whose location stays its own.
    await page.goto(`${base}#/sats`); await page.getByRole('searchbox').fill('AO-91'); await page.getByRole('button', { name: 'Add AO-91 to favourites' }).click();
    for (let i = 0; !gh.data().favs.includes(43017); i++) { assert.ok(i < 60, 'the phone never synced'); await page.waitForTimeout(100); }
    await lap.page.getByRole('button', { name: 'Sync now' }).click();
    for (let i = 0; !(s = await store(lap.page)).favs.includes(43017); i++) { assert.ok(i < 60, 'the laptop never synced'); await lap.page.waitForTimeout(100); }
    assert.equal(s.loc.name, 'Test place'); assert.ok(!JSON.stringify(s).includes('test-token'), 'token is stored apart'); await shot(lap.page, '15-sync-settings', true);
    lap.page.on('dialog', (d) => d.accept()); await lap.page.getByRole('button', { name: 'Disconnect this device' }).click(); await lap.page.getByLabel(/GitHub token/).waitFor(); assert.equal(await lap.page.evaluate(() => localStorage.getItem('sat-schedule.sync')), null);
    assert.deepEqual(lap.page.errors, [], 'laptop console'); await lap.ctx.close(); return ph;
  },
  async 'slow connection: nothing is drawn before the data arrives'() {
    const { ctx, page } = await open({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }, seeded());
    await page.locator('.hero').waitFor(); await page.route('**/data/core.json', async (r) => { await new Promise((ok) => setTimeout(ok, 2500)); await r.continue(); });
    await page.evaluate(() => caches.delete('sat-data')); await page.reload(); await page.waitForTimeout(1800); assert.ok(!(await page.locator('main').innerText()).includes('Something went wrong')); await page.locator('.hero').waitFor();
    page.errors = page.errors.filter((e) => !/registration blocked by Playwright/.test(e));
    return { ctx, page };
  },
  async 'a saved "My location" gets its real name'() {
    const { ctx, page } = await open({ viewport: { width: 320, height: 640 } }, seeded({ loc: { name: 'My location', lat: -33.036, lon: -71.62963, alt: 15 } }));
    await page.locator('#where', { hasText: 'Valparaíso' }).waitFor(); const { loc } = await store(page); assert.deepEqual(loc, { name: 'Valparaíso', lat: -33.036, lon: -71.62963, alt: 15 }); await fits(page, 'place name'); await shot(page, '21-place');
    return { ctx, page };
  },
  async 'search on the passes tab'() {
    const { ctx, page } = await open({ viewport: { width: 320, height: 640 } }, seeded({ presets: ['weather'], favs: [25544], minEl: 0 }));
    await page.locator('.hero').waitFor(); await page.waitForTimeout(1200); const box = page.getByRole('searchbox', { name: 'Search passes' }); const names = () => page.locator('.pass strong').allInnerTexts();
    const before = new Set(await names()).size; assert.ok(before > 2);
    await box.fill('zarya'); assert.deepEqual([...new Set(await names())], ['ISS']); await page.getByText(/^\d+ passes found\.$/).waitFor(); await fits(page, 'search'); await box.evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot(page, '22-search');
    // Not followed: offered below, and starring it adds its passes without losing the search.
    await box.fill('SO-50'); await page.getByText('No listed pass matches “SO-50”.').waitFor(); await page.getByRole('button', { name: 'Add SO-50 to favourites' }).click(); await passOf(page, 'SO-50').first().waitFor(); assert.equal(await box.inputValue(), 'SO-50'); assert.deepEqual([...new Set(await names())], ['SO-50']);
    // Typing keeps the cursor in the box, and a pass opens and comes back to the same search.
    await box.click(); await box.press('End'); await box.pressSequentially('x'); assert.equal(await box.inputValue(), 'SO-50x'); assert.ok(await box.evaluate((e) => e === document.activeElement)); await box.press('Backspace');
    await passOf(page, 'SO-50').first().click(); await page.getByRole('heading', { name: 'Settings for this pass' }).waitFor(); await page.goBack(); await box.waitFor(); assert.equal(await box.inputValue(), 'SO-50');
    await box.fill('meteor m2-4'); assert.deepEqual([...new Set(await names())], ['METEOR M2-4']);
    await box.fill(''); assert.ok(new Set(await names()).size >= before); await fits(page, 'search cleared');
    return { ctx, page };
  },
  async 'local time and UTC'() {
    // Kiritimati is 14 hours ahead, so its date usually differs from the UTC one.
    const { ctx, page } = await open({ viewport: { width: 320, height: 640 } }, seeded({ presets: ['weather'], favs: [25544], minEl: 0, tz: 'Pacific/Kiritimati' }));
    await page.locator('.hero').waitFor(); await page.waitForTimeout(1200); const hhmm = (ms, timeZone) => new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(ms);
    const clock = page.locator('[data-clock=utc]'); const first = await clock.innerText(); assert.match(first, /\d\d:\d\d:\d\d$/);
    await page.waitForFunction((x) => document.querySelector('[data-clock=utc]').textContent !== x, first); assert.ok([0, 60e3].some((d) => first.includes(hhmm(Date.now() - d, 'UTC'))));
    const rows = await page.locator('.pass').evaluateAll((l) => l.map((e) => [Number(e.hash.split('/').pop()), e.querySelector('.p-time b').textContent, e.querySelector('.p-utc').textContent])); assert.ok(rows.length > 5);
    for (const [ms, local, u] of rows) {
      assert.equal(local, hhmm(ms, 'Pacific/Kiritimati')); const other = new Date(ms).getUTCHours() >= 10; // already tomorrow there
      assert.equal(u.split('–')[0], `${other ? `${new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(ms)}, ` : ''}${hhmm(ms, 'UTC')}`); assert.ok(u.endsWith(' UTC'));
    }
    assert.ok(rows.some((x) => x[2].includes(','))); await fits(page, 'two times'); await shot(page, '23-utc-list', true);
    await page.locator('.pass').nth(2).click(); await page.locator('.hero .tab-utc').first().waitFor(); assert.equal(await page.locator('.hero .tab-utc').count(), 3); assert.ok(await page.locator('.hero').evaluate((e) => [...e.querySelectorAll('.tab, .hint')].every((x) => x.getBoundingClientRect().right <= e.getBoundingClientRect().right - 10)), 'the table stays in its card'); assert.equal(await page.locator('.clocks b').count(), 2); await page.locator('summary').filter({ hasText: /tun/i }).first().click(); await page.getByRole('columnheader', { name: 'UTC' }).waitFor(); await fits(page, 'pass with two times'); await shot(page, '24-utc-pass', true);
    // With UTC as the time zone, it is shown once.
    await page.evaluate(() => { const k = 'sat-schedule.v1'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), tz: 'UTC' })); }); await page.goto(`${base}#/`); await page.reload(); await page.locator('.pass').first().waitFor();
    assert.equal(await page.locator('.clocks b').count(), 1); assert.equal(await page.locator('.p-utc').count(), 0);
    return { ctx, page };
  },
  async 'phone notifications: only for chosen satellites'() {
    const gh = fakeGitHub('test-token'); const { ctx, page } = await open({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' }, seeded({ favs: [25544, 59051] }));
    await ctx.route('https://api.github.com/**', async (r) => { const q = r.request(); const x = gh.handle(q.method(), q.url(), q.headers().authorization, q.postDataJSON()); await r.fulfill({ status: x.status, json: x.body, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } }); });
    await page.locator('.hero').waitFor(); assert.deepEqual((await store(page)).alerts ?? [], []); // a star alone never notifies
    await page.goto(`${base}#/sat/59051`); await page.getByRole('button', { name: 'Notify me before passes' }).click(); await page.getByText("They won't arrive until you finish the setup.", { exact: false }).waitFor(); assert.deepEqual((await store(page)).alerts, [59051]); await fits(page, 'notify button'); await shot(page, '25-notify', true);
    await page.goto(`${base}#/settings`); await page.getByText('Set up your phone').click(); await page.getByText('First turn on', { exact: false }).waitFor();
    await page.getByLabel(/GitHub token/).fill('test-token'); await page.getByRole('button', { name: 'Connect' }).click(); await page.getByRole('button', { name: 'Sync now' }).waitFor();
    const begin = page.getByRole('button', { name: 'Start setup' }); if (!await begin.isVisible()) await page.getByText('Set up your phone').click(); await begin.click();
    const secret = JSON.parse(await page.getByLabel('Secret text').inputValue()); assert.equal(secret.gist, gh.gists[0].id); assert.match(secret.topic, /^passes-[a-z2-9]{24}$/); assert.deepEqual(secret.loc, { lat: -33.45, lon: -70.67, alt: 570 }); assert.equal(await page.getByLabel('Channel name').inputValue(), secret.topic);
    await page.getByLabel('Time before pass').selectOption('30'); for (let i = 0; gh.data().alertLead !== 30; i++) { assert.ok(i < 80, 'never synced'); await page.waitForTimeout(100); }
    assert.deepEqual(gh.data().alerts, [59051]); assert.ok(!JSON.stringify(gh.gists).includes(secret.topic), 'the channel name is not synced'); await fits(page, 'notification settings'); await shot(page, '26-notify-settings', true);
    await page.getByRole('button', { name: 'Stop notifying me about METEOR M2-4' }).click(); await page.getByText('No satellites switched on yet.', { exact: false }).waitFor(); assert.deepEqual((await store(page)).alerts, []);
    page.errors = page.errors.filter((e) => !/registration blocked by Playwright/.test(e)); return { ctx, page };
  },
  async 'only starred satellites'() {
    const { ctx, page } = await open({ viewport: { width: 320, height: 640 } }, seeded({ favs: [25544], minEl: 0 }));
    const names = () => page.locator('.pass strong').allInnerTexts(); const until = async (ok, what) => { for (let i = 0; !ok(new Set(await names())); i++) { assert.ok(i < 60, what); await page.waitForTimeout(100); } };
    const box = page.getByLabel('Only starred satellites'); await page.locator('.hero').waitFor(); assert.ok(!(await box.isChecked())); await until((n) => n.size > 3, 'groups are shown at first');
    await box.check(); await until((n) => n.size === 1 && n.has('ISS'), 'only the starred one is left'); assert.match(await page.locator('.hero h1').innerText(), /ISS/); assert.equal(await page.getByLabel(/^In groups/).count(), 0); await fits(page, 'starred only'); await page.waitForTimeout(1200); await box.scrollIntoViewIfNeeded(); await shot(page, '16-starred');
    await page.reload(); await page.locator('.hero').waitFor(); assert.ok(await box.isChecked(), 'remembered'); await until((n) => n.size === 1, 'still filtered');
    await page.goto(`${base}#/sats`); await page.getByRole('searchbox').fill('25544'); await page.getByRole('button', { name: /^Remove ISS/ }).click(); await page.goto(`${base}#/`); await page.getByText("You haven't starred any satellites", { exact: false }).waitFor();
    await box.uncheck(); await until((n) => n.size > 3, 'groups are back'); await page.getByLabel(/^In groups/).waitFor();
    return { ctx, page };
  },
  async 'what to expect, about the satellite, 320px'() {
    const { ctx, page } = await open({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' }, seeded({ presets: [], favs: [27607, 59051, 43017], minEl: 0 }));
    const plainSat = (await (await fetch(`${base}data/rest.json`)).json()).sats.at(-1)[0]; // any satellite without radio data
    // Fixed facts, so that a data refresh can't change what is checked.
    await page.route('**/data/core.json', async (r) => {
      const j = await (await r.fetch()).json(); const by = (n) => j.sats.find((s) => s.n === n);
      Object.assign(by(27607), { la: '2002-12-20', co: 'SA', web: 'https://www.example.org/so50', hd: { at: '2026-12-30', l: [[436795000, '2026-12-29', 'FM', 'https://example.org/w.png', 'https://example.org/a.ogg']] } });
      j.sats.push({ n: 99001, s: 'MYSTERY', sid: 'X', st: 'in orbit', tx: [] });
      Object.assign(by(59051), { hd: { at: '2026-12-30', from: '2026-12-01', l: [] } }); for (const k of ['la', 'co', 'web', 'hd']) delete by(43017)[k];
      for (const x of by(27607).tx) x.ob = x.f === 436795000 ? [60, 40] : undefined; for (const x of by(43017).tx) delete x.ob;
      await r.fulfill({ json: j });
    });
    await page.route('**/data/history.json', (r) => r.fulfill({ json: { format: 1, fetchedAt: '2026-12-30T00:00:00Z', names: ['SpaceX'], more: { [plainSat]: ['COM', 'B', 0, '2019-11-11'] }, sats: {
      27607: { ds: 'Saudi Arabian amateur radio satellite', for: ['COM'], use: 'C', op: ['King Abdul Aziz City for Science and Technology'], ld: '2002-12-20', lv: 'Dnepr', site: 'Baikonur', end: '2008~', os: 'work', kg: 15, dim: [0.2, 0.2, 0.2], wiki: { t: 'Saudi-OSCAR 50', x: 'A story about it.' },
        img: { src: 'https://upload.wikimedia.org/test.png', w: 500, h: 300, page: 'https://commons.wikimedia.org/wiki/File:Test.png', by: 'Ana Test', lic: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0', cap: 'The satellite before launch' } },
      59051: { for: ['MET'], img: { src: 'https://upload.wikimedia.org/gone.png', w: 500, h: 300, page: 'https://commons.wikimedia.org/wiki/File:Gone.png', by: 'X', lic: 'CC0' } } } } }));
    await page.route('https://upload.wikimedia.org/**', (r) => (r.request().url().includes('gone') ? r.abort() : r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#7ad"/></svg>' })));
    await page.evaluate(() => caches.delete('sat-data')); await page.reload(); await page.locator('.hero').waitFor(); await page.waitForTimeout(1200);
    const row = passOf(page, 'SO-50').first(); assert.match(await row.innerText(), /FM voice repeater/); assert.match(await passOf(page, 'METEOR').first().innerText(), /Weather pictures \(LRPT\)/); await fits(page, 'list'); await row.scrollIntoViewIfNeeded(); await shot(page, '17-kinds');
    await row.click(); const box = page.locator('.expect'); await box.waitFor(); let text = await box.innerText();
    for (const x of ['FM voice repeater', 'On 436\\.79', '10-minute timer', 'People talking', '29 Dec 2026|Dec 29, 2026', '60 of 100']) assert.match(text, new RegExp(x), x);
    assert.equal(await box.getByRole('link', { name: 'Listen to it' }).getAttribute('href'), 'https://example.org/a.ogg'); assert.equal(await box.getByRole('link', { name: 'See its waterfall' }).getAttribute('href'), 'https://example.org/w.png'); await fits(page, 'pass'); await shot(page, '18-expect-pass', true);
    await box.getByRole('link', { name: 'More about SO-50' }).click(); await page.getByRole('heading', { name: 'About this satellite' }).waitFor(); await page.getByText('A story about it.').waitFor(); await page.locator('.story summary').click(); text = await page.locator('main').innerText();
    for (const x of ['Saudi Arabian amateur radio satellite', "What it's used for", 'Lets radio amateurs talk', 'King Abdul Aziz', 'Government, civil', 'Launched from Baikonur. Rocket: Dnepr', 'About 2008', 'Latest signal confirmed', 'The satellite before launch', 'Ana Test', 'CC BY 4.0', '15 kg', 'example.org', 'once around every']) assert.ok(text.includes(x), x); for (const [n, u] of [['CC BY-SA 4.0', 'by-sa/4.0'], ['CC BY 4.0', 'by/4.0']]) assert.ok((await page.locator('.story a[rel~=license]', { hasText: n }).first().getAttribute('href')).includes(u), n); assert.equal(await page.locator('.story').getByRole('link', { name: 'GCAT' }).count(), 1);
    assert.ok(await page.locator('.photo img').evaluate((i) => i.complete && i.naturalWidth > 0), 'the photo is shown'); await fits(page, 'satellite'); await shot(page, '19-about', true);
    await page.goto(`${base}#/sat/59051`); await box.getByText('No confirmed SatNOGS recording on this frequency since', { exact: false }).waitFor(); await page.locator('.photo').waitFor({ state: 'detached' });
    await page.goto(`${base}#/sats`); await page.getByRole('searchbox').fill('27607'); await page.locator('.sat .p-use', { hasText: 'Communications' }).waitFor(); await fits(page, 'satellite list'); await shot(page, '20-uses');
    // Not in the main list, a hint from its group only, and nothing at all.
    for (const [n, x] of [[plainSat, 'Passes on radio signals'], [40069, 'Going by its group'], [99001, 'Not known. None of the sources']]) { await page.goto(`${base}#/sat/${n}`); await page.locator('.usebox', { hasText: x }).waitFor(); }
    // Nothing known: say so, and leave out empty facts.
    await page.goto(`${base}#/sat/43017`); await box.getByText("This satellite's recordings haven't been looked up", { exact: false }).waitFor(); assert.ok(!/Launched|Country|undefined|NaN/.test(await page.locator('main').innerText()));
    page.errors = page.errors.filter((e) => !/registration blocked by Playwright|ERR_FAILED/.test(e));
    return { ctx, page };
  },
  async '320px, location denied, manual entry, always-visible satellites'() {
    const { ctx, page } = await open({ viewport: { width: 320, height: 568 }, permissions: [] });
    await page.getByRole('button', { name: 'Use my location' }).click(); await page.getByText(/denied|couldn't be found/).waitFor();
    await page.getByLabel('Latitude (°)').fill('-54.8'); await page.getByLabel('Longitude (°)').fill('-68.3'); await page.getByLabel('Altitude (m)').fill('10'); await page.getByLabel('Altitude (m)').blur();
    assert.ok(!(await next(page).isDisabled())); assert.equal((await store(page)).loc.lat, -54.8);
    await page.evaluate((s) => { localStorage.setItem('sat-schedule.v1', s); }, seeded({ minEl: 0, onlyOk: false, loc: { name: 'Equator with a rather long place name', lat: 0, lon: -75, alt: 0 } })); await page.reload();
    await page.locator('.hero').waitFor(); await page.getByText('Always in view', { exact: true }).waitFor();
    for (const r of ['#/', '#/sats', '#/settings', '#/sat/25544', '#/sat/60133', '#/pass/60133/now']) { await page.goto(base + r); await page.waitForTimeout(300); await fits(page, r); assert.ok(!(await page.locator('main').innerText()).includes('Something went wrong'), r); }
    await page.goto(`${base}#/`); await page.locator('.hero h1 a').click(); await page.locator('.dop').waitFor(); await fits(page, 'pass'); await page.locator('summary').click(); await fits(page, 'tuning table'); await shot(page, '10-narrow', true);
    await page.goto(`${base}#/settings`); await page.getByLabel(/Time zone/).selectOption('Asia/Tokyo'); assert.equal((await store(page)).tz, 'Asia/Tokyo'); await shot(page, '11-settings', true);
    return { ctx, page };
  },
};

const res = await Promise.allSettled(Object.entries(flows).map(async ([name, f]) => { const { ctx, page } = await f().catch(async (e) => { for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: `${out}fail-${i}.png` }).catch(() => {}); throw e; }); assert.deepEqual(page.errors, [], 'console'); await ctx.close(); return name; }));
res.forEach((r, i) => console.log(r.status === 'fulfilled' ? 'ok  ' : 'FAIL', Object.keys(flows)[i], r.reason ? `\n     ${String(r.reason.stack).slice(0, 900)}` : ''));
await browser.close(); server.close();
process.exit(res.some((r) => r.status === 'rejected') ? 1 : 0);
