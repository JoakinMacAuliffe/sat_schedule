import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { table, vague, orgNames, codes, shorten, isAbout, photo, plain, STATUS, sharesName, nameIndex, siteName, rocketName } from '../tools/history.mjs';
import { factsOf, entryOf, purposeOf, timeline, yearsSince } from '../site/js/facts.js';

const text = JSON.parse(fs.readFileSync(new URL('../site/i18n/en.json', import.meta.url)));

test('GCAT tables and vague dates', () => {
  assert.deepEqual(table('#JCAT\tName\n# Updated\nS1\t Sputnik \n'), [{ JCAT: 'S1', Name: 'Sputnik' }]);
  assert.deepEqual(['2002 Dec 20 1715', '1998 Dec  6 2347:02', '2023 Feb', '2008?', '2019 Dec 27 0130?', '*', '-', ''].map(vague), ['2002-12-20', '1998-12-06', '2023-02', '2008~', '2019-12-27~', '', '', '']);
  const orgs = new Map([['A', { EName: '-', Name: 'Alpha' }], ['B', { EName: 'Beta', Name: 'Bjeta' }]]); assert.deepEqual(orgNames('A/B?/ZZ', orgs), ['Alpha', 'Beta']); assert.deepEqual(orgNames('-', orgs), []);
  assert.deepEqual(['NAV/COM', 'SIG*', 'COM?', '-', ''].map(codes), [['NAV', 'COM'], ['SIG'], ['COM'], [], []]);
});
test('articles are cut at a sentence, and names alone are not trusted', () => {
  assert.equal(shorten('Meteor-M No.2-3 is a satellite. It works. It was launched in the U.S. Air Force era.', 45), 'Meteor-M No.2-3 is a satellite. It works.');
  assert.equal(shorten('One very long first sentence that is kept.', 5), 'One very long first sentence that is kept.');
  assert.ok(isAbout({ extract: 'X is a weather satellite launched in 2023.' }, '2023')); assert.ok(!isAbout({ extract: 'X is a weather satellite launched in 2009.' }, '2023')); assert.ok(!isAbout({ extract: 'Thea is a Titaness. In 2023 ...' }, '2023')); assert.ok(!isAbout(undefined, '2023')); assert.ok(!isAbout({ extract: 'a satellite' }, ''));
});
test('a wrong number in Wikidata is noticed, and places and rockets get their usual names', () => {
  assert.ok(!sharesName(['ICEYE-X64', 'ICEYE'], ['Pandora', 'Pandora (spacecraft)'])); assert.ok(sharesName(['SAUDISAT 1C', 'SO-50', 'Saudi-OSCAR-50'], ['Saudi-OSCAR 50'])); assert.ok(sharesName(['TURKSAT 4B'], ['Türksat 4B'])); assert.ok(!sharesName(['Z-Sat'], [undefined, '']));
  assert.deepEqual([siteName('GIK-1', 'x'), siteName('ZZ', 'Elsewhere'), siteName('ZZ')], ['Plesetsk, Russia', 'Elsewhere', '']);
  assert.deepEqual([rocketName('Chang Zheng 4B', 'CZ-4'), rocketName('Delta 7920-10C', 'Delta 2'), rocketName('Soyuz-2-1B', 'Soyuz'), rocketName('Falcon 9', 'Falcon 9')], ['Long March 4B', 'Delta 2', 'Soyuz-2.1b', 'Falcon 9']);
});
test('temporary numbers are found by name, unless two satellites share it', () => {
  const a = { Name: 'MOCI', PLName: 'MOCI', AltNames: '-' }; const b = { Name: 'Twin', AltNames: 'X1' }; const c = { Name: 'TWIN', AltNames: '' }; const i = nameIndex([a, b, c]);
  assert.equal(i.get('moci'), a); assert.equal(i.get('twin'), null); assert.equal(i.get('x1'), undefined);
});
test('every satellite gets a purpose, a marked hint, or an honest unknown', () => {
  assert.deepEqual(purposeOf({}, { for: ['MET'] }, ['amateur']), { codes: ['MET'], sure: true, ham: true });
  assert.deepEqual(purposeOf({}, { for: ['COM'], use: 'B' }), { codes: ['COM'], sure: true, ham: false }); assert.ok(purposeOf({ tx: [{ sv: 'Amateur' }] }, { for: ['COM'], use: 'A' }).ham);
  assert.deepEqual(purposeOf({}, {}, ['gnss']), { codes: ['NAV'], sure: false, ham: false }); assert.deepEqual(purposeOf({ tx: [{ sv: 'Amateur' }] }, {}).codes, ['HAM']); assert.deepEqual(purposeOf({}, {}).codes, []);
  const h = { sats: { 1: { for: ['SCI'] } }, more: { 2: ['COM', 'B', 0, '2020-01-07'], 3: ['', '', 1, ''] }, names: ['SpaceX', ''] };
  assert.deepEqual(entryOf(h, 1), { for: ['SCI'] }); assert.deepEqual(entryOf(h, 2), { for: ['COM'], use: 'B', op: ['SpaceX'], ld: '2020-01-07' }); assert.deepEqual(entryOf(h, 3), {}); assert.equal(entryOf(h, 9), undefined); assert.equal(entryOf(null, 1), undefined);
});
test('photos need a stated licence, a Wikimedia address and a credit without markup', () => {
  const p = (o, m) => ({ imageinfo: [{ thumburl: 'https://upload.wikimedia.org/a.jpg?utm=1', thumbwidth: 5, thumbheight: 4, mime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg', extmetadata: { LicenseShortName: { value: 'CC BY 4.0' }, Artist: { value: '<a href="x">Ana &amp; Bo</a>' }, ...m }, ...o }] });
  const r = photo(p()); assert.equal(r.src, 'https://upload.wikimedia.org/a.jpg'); assert.equal(r.by, 'Ana & Bo'); assert.equal(r.lic, 'CC BY 4.0');
  assert.equal(photo(p({}, { LicenseShortName: undefined })), null); assert.equal(photo(p({ thumburl: 'https://evil.example/a.jpg' })), null); assert.equal(photo(undefined), null); assert.equal(photo(p({}, { LicenseUrl: { value: 'javascript:1' } })).url, undefined);
  assert.equal(plain('<style>x</style>a<br>b'), 'a b');
});
test('timeline is in order and leaves out what is unknown', () => {
  const f = factsOf({ la: '2002-12-20', co: 'SA', hd: null }, { lv: 'Dnepr', site: 'Baikonur', end: '2008~', off: '' });
  assert.deepEqual(timeline({ hd: { l: [[1, '2026-12-30'], [2, '2025-01-01']] } }, f).map((e) => [e.date, e.k]), [['2002-12-20', 'story.launchedFrom'], ['2008~', 'story.ended'], ['2026-12-30', 'story.heard']]);
  assert.deepEqual(timeline({}, { ld: '2001', end: '2003', off: '2003' }).map((e) => e.k), ['story.launched', 'story.endedSilent']);
  assert.deepEqual(timeline({}, factsOf({}, undefined)), []);
  assert.deepEqual([yearsSince('2002-12-20', new Date('2026-12-19')), yearsSince('2002-12-20', new Date('2026-12-20')), yearsSince('2008~', new Date('2026-06-01'))], [23, 24, 18]);
});
test('facts marked as wrong are hidden, and Wikidata operators step in', () => {
  const f = factsOf({ co: 'US' }, { op: ['Wrong'], kg: 5, wop: ['NASA', 'ESA'] }, ['op', 'kg']); assert.deepEqual([f.op, f.kg, f.co], [['NASA', 'ESA'], undefined, 'US']);
});
test('every code and timeline event has its text', () => {
  const doc = 'AST BIO CAL COM EDU EOSCI EW GEOD IMG IMG-R INF MET MET-RO MGRAV MISC NAV PLAN RB RV SCI SIG SS TARG TECH WEAPON'.split(' '); // all of GCAT's categories
  const src = fs.readFileSync(new URL('../site/js/facts.js', import.meta.url), 'utf8');
  for (const k of [...doc.map((c) => `for.${c}`), ...[...doc, 'HAM'].map((c) => `for.${c}.what`), 'for.HAM', ...'ABCD'.split('').map((c) => `use.${c}`), ...Object.values(STATUS).map((c) => `os.${c}`), ...[...src.matchAll(/'(story\.\w+)'/g)].map((m) => m[1])]) assert.ok(text[k], k);
});
