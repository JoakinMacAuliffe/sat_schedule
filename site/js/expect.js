// What a transmitter is likely to sound like and give you, worked out from its database entry. No DOM.
// The descriptions are in i18n/<lang>.json as kind.<id>, kind.<id>.hear and kind.<id>.get.

const AMATEUR = [[28e6, 29.7e6], [144e6, 146e6], [435e6, 438e6]];
const amateur = (hz) => AMATEUR.some(([a, b]) => hz >= a && hz <= b);

/**
 * The kind of signal. SatNOGS uses "FM" for voice but also for signals nobody has identified,
 * so voice is only promised if the entry says so or has an amateur uplink.
 */
export function kindOf(tx) {
  const m = (tx.m || '').toUpperCase(); const d = tx.d || ''; const is = (re) => re.test(m) || re.test(d);
  if (is(/\bLRPT\b/i)) return 'lrpt';
  if (is(/\bA?HRPT\b/i)) return 'hrpt';
  if (m === 'APT') return 'apt';
  if (m === 'DSB' && tx.f < 138e6) return 'sounder';
  if (m === 'SSTV') return 'sstv';
  if (m === 'SSDV') return 'ssdv';
  if (m === 'DATV' || (/^DVB/.test(m) && /HamTV|DATV/i.test(d))) return 'video'; // others use DVB for data
  if (m === 'CERTO' || /\bcarrier\b/i.test(d)) return 'carrier';
  const fm = /^(FM|FMN|DSTAR)$/.test(m);
  if (fm && /\bFM transponder/i.test(d)) return 'repeater';
  if (tx.hi && tx.ul && (/^(USB|LSB|CW)$/.test(m) || /\blin(ear)?\b|transpon?der/i.test(d))) return 'linear';
  if (/^(USB|LSB)$/.test(m) && /transpon?der|\blin(ear)?\b/i.test(d)) return 'linear';
  if (m === 'CW') return 'cw';
  if (m === 'DUV') return 'duv';
  if (/^LORA/.test(m)) return 'lora';
  if (/^(WSJT|FT8|FT4|PSK31|QPSK31)$/.test(m)) return 'weak';
  if (fm && tx.f < 1e9) {
    if (/\bcrew\b|\bsuit\b|spacesuit|Soyuz Comm/i.test(d)) return 'crew';
    if (/repeater|\bvoice\b/i.test(d) && !/possibl/i.test(d)) return 'repeater';
    if (tx.ul && tx.ul !== tx.f && amateur(tx.f) && amateur(tx.ul)) return 'repeater';
    return 'fm';
  }
  if (/^AFSK/.test(m)) return /APRS|digipeat/i.test(d) ? 'aprs' : 'packet';
  if (tx.f >= 1e9 && m && m !== 'UNKNOWN') return 'high';
  if (/FSK|MSK|PSK|QAM|OFDM|DOKA|PPM|DVB/.test(m)) return 'data';
  return 'other';
}
/** Kinds whose recording is worth listening to; the rest is only noise to the ear. */
export const AUDIBLE = ['repeater', 'crew', 'linear', 'cw', 'sstv', 'apt', 'aprs', 'packet', 'fm', 'weak', 'carrier', 'duv'];

/**
 * What SatNOGS stations have heard on this transmitter's frequency. Entries that share a frequency are
 * counted together, because a recording can't always tell them apart.
 * {good, all, last: {date, mode, image, audio} | null, since, checked}
 */
export function heardOn(sat, tx) {
  const same = (f) => Math.abs(f - tx.f) <= 2000;
  let good = 0; let bad = 0;
  for (const x of sat.tx || []) if (x.ob && same(x.f)) { good += x.ob[0]; bad += x.ob[1]; }
  const row = sat.hd?.l.filter((r) => same(r[0])).sort((a, b) => b[1].localeCompare(a[1]))[0];
  return {
    good, all: good + bad, checked: sat.hd?.at || null, since: sat.hd?.from || null,
    last: row ? { date: row[1], mode: row[2], image: row[3], audio: row[4] } : null,
  };
}

/** Height above the ground in km (lowest, highest) and minutes per orbit, from the orbit data. */
export function orbitOf(gp) {
  const [, revs, ecc] = gp; const a = (398600.4418 / ((revs * 2 * Math.PI) / 86400) ** 2) ** (1 / 3);
  return { lo: a * (1 - ecc) - 6378.137, hi: a * (1 + ecc) - 6378.137, min: 1440 / revs };
}
