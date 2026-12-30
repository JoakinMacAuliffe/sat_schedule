// Radio settings derived from the transmitter record and the user's equipment. No DOM.
// Every value carries a `basis` ({k, ...vars}: a translation key saying where it came from).
// A value of null means "unknown" and is shown as such: nothing is guessed silently.

export const rangesCover = (ranges, hz) => (ranges || []).some(([lo, hi]) => hz >= lo * 1e6 && hz <= hi * 1e6);
export const centre = (tx) => (tx.hi ? (tx.f + tx.hi) / 2 : tx.dr || tx.f);

const FM_VOICE = /^(FM|AFSK|SSTV|SSDV|DSTAR|DUV|FFSK)\b/;
const PSK = /PSK|QAM/;
const FSK = /FSK|MSK/;

/** SatDump pipelines whose satellite name, frequency and symbol rate fit this transmitter. */
export function satdumpPipeline(sat, tx, dec) {
  if (!dec) return null;
  const names = [sat.c, sat.s].filter(Boolean).map((x) => x.toUpperCase());
  let c = dec.satdump.pipelines.filter((p) => names.some((n) => new RegExp(p.match).test(n))
    && p.f.some((f) => Math.abs(f - tx.f) <= Math.max(20e3, f * 1e-4)));
  // Records for uploading recordings, telemetry etc. share frequencies with the real downlink.
  if (/^(FM|FSK|CW)/.test(tx.m) || /IQ record/i.test(tx.d)) return null;
  const said = c.filter((p) => tx.m && p.id.toUpperCase().split('_').includes(tx.m.toUpperCase()));
  if (said.length) c = said;
  if (tx.b && c.length > 1) c = [...c].sort((a, b) => Math.abs(a.sym - tx.b) - Math.abs(b.sym - tx.b));
  return c[0] || null;
}

/** gr-satellites entry for this satellite and frequency. */
export function grEntry(sat, tx, dec) {
  const rows = dec?.grsatellites.sats[sat.n];
  if (!rows) return null;
  const near = rows.filter((r) => Math.abs(r.f - tx.f) <= Math.max(5e3, tx.f * 2e-5));
  return near.find((r) => r.b === tx.b) || near[0] || null;
}

export function bandwidth(sat, tx, dec, mode = tx.m) {
  const m = (mode || '').toUpperCase();
  const own = mode === tx.m;
  if (tx.hi) return { v: tx.hi - tx.f, basis: { k: 'basis.passband' } };
  const pipe = own ? satdumpPipeline(sat, tx, dec) : null;
  if (/^(HRPT|DSB)$/.test(m) && pipe?.sym) return { v: 4 * pipe.sym, basis: { k: 'basis.manchester', sym: pipe.sym } };
  if (pipe?.sym && !/^APT$/.test(m)) return { v: 2 * pipe.sym, basis: { k: 'basis.pipeSym', sym: pipe.sym } };
  if (m === 'APT') return { v: 40e3, basis: { k: 'basis.apt' } };
  if (m === 'CW') return { v: 500, basis: { k: 'basis.cw' } };
  if (/^(USB|LSB)$/.test(m)) return { v: 2700, basis: { k: 'basis.ssb' } };
  if (m === 'FMN') return { v: 11e3, basis: { k: 'basis.fmn' } };
  // "FM" is also used in the database for undecoded wideband signals, so only trust it on V/UHF.
  if (FM_VOICE.test(m) && tx.f < 500e6 && !(tx.b > 2400)) return { v: 16e3, basis: { k: 'basis.fm' } };
  if (m.startsWith('LORA')) {
    const x = /BW\s*[:=]?\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*kHz/i.exec(tx.d);
    return x ? { v: Number(x[1] || x[2]) * 1000, basis: { k: 'basis.lora' } } : { v: null, basis: { k: 'basis.loraUnknown' } };
  }
  const gr = own ? grEntry(sat, tx, dec) : null;
  const baud = tx.b || gr?.b;
  if (baud && gr?.dev && FSK.test(m) && gr.b === baud) return { v: 2 * (gr.dev + baud / 2), basis: { k: 'basis.carson', dev: gr.dev, baud } };
  // AHRPT rates in the database are unreliable (some are given in kbit/s), so they need a pipeline.
  if (baud >= 100 && PSK.test(m)) return { v: 2 * baud, basis: { k: 'basis.psk', baud } };
  if (baud >= 100 && FSK.test(m)) return { v: 2 * baud, basis: { k: 'basis.fsk', baud } };
  if (baud >= 100 && m === 'LRPT') return { v: 2 * baud, basis: { k: 'basis.psk', baud } };
  return { v: null, basis: { k: 'basis.bwUnknown' } };
}

/** Smallest sample rate in the receiver profile that holds the signal with Doppler and 20 % to spare. */
export function sampleRate(bw, maxDop, rx, atLeast) {
  if (rx.kind === 'audio') return { v: null, basis: { k: 'basis.audioRx' } };
  if (!bw) return { v: null, basis: { k: 'basis.srNoBw' } };
  const need = Math.max((bw + 2 * maxDop) / 0.8, atLeast || 0);
  const rates = [...(rx.rates || [])].sort((a, b) => a - b).map((r) => r * 1e6);
  if (!rates.length) return { v: null, basis: { k: 'basis.srNoRates' }, need };
  const ok = rates.find((r) => r >= need - 1);
  if (ok) return { v: ok, basis: { k: atLeast && need === atLeast ? 'basis.srPipe' : 'basis.srFit' }, need };
  const hard = (bw + 2 * maxDop) / 0.8;
  const top = rates[rates.length - 1];
  if (top >= hard) return { v: top, basis: { k: 'basis.srFit' }, need };
  return { v: null, basis: { k: 'basis.srTooSmall' }, need: hard, tooSmall: true };
}

/** What the chosen program can do with this signal: {v: text|null, basis, level} */
export function decoder(sat, tx, sw, dec) {
  if (!sw || sw.id === 'none') return { v: null, basis: { k: 'sw.none' }, level: 'none' };
  if (sw.id === 'satdump') {
    const p = satdumpPipeline(sat, tx, dec);
    return p ? { v: p.id, basis: { k: 'sw.satdump', name: p.name }, level: 'known', rate: p.rate } : { v: null, basis: { k: 'sw.satdumpNone' }, level: 'unknown' };
  }
  if (sw.id === 'gr-satellites') {
    return grEntry(sat, tx, dec) ? { v: `gr_satellites ${sat.n}`, basis: { k: 'sw.gr' }, level: 'known' } : { v: null, basis: { k: 'sw.grNone' }, level: 'unknown' };
  }
  const m = (tx.m || '').toUpperCase();
  const hit = Object.entries(sw.modes || {}).find(([re]) => new RegExp(re, 'i').test(`${m}${tx.b ? ` ${tx.b}` : ''}`));
  if (hit) return { v: hit[1], basis: { k: sw.kind === 'receiver' ? 'sw.demod' : 'sw.mode', name: sw.name }, level: 'known' };
  if (sw.kind === 'custom') return { v: null, basis: { k: 'sw.customUnknown', name: sw.name }, level: 'unknown' };
  return { v: null, basis: { k: sw.kind === 'receiver' ? 'sw.demodNone' : 'sw.modeNone', name: sw.name }, level: 'unknown' };
}

/**
 * All settings for one pass. `ovr` holds the user's saved values and always wins.
 * maxRate: highest absolute range rate in km/s over the pass.
 */
export function settings({ sat, tx, rx, ant, sw, dec, maxRate, ovr = {} }) {
  const own = (key, auto) => (ovr[key] !== undefined ? { ...auto, v: ovr[key], auto, over: true, basis: { k: 'basis.user' } } : { ...auto, auto });
  const freq = own('freq', { v: centre(tx), basis: { k: tx.hi ? 'basis.dbCentre' : tx.dr ? 'basis.dbDrift' : 'basis.db', lo: tx.f, hi: tx.hi } });
  const mode = own('mode', { v: tx.m && tx.m !== 'UNKNOWN' ? tx.m : null, basis: { k: 'basis.db' } });
  const maxDop = (freq.v * maxRate) / 299792.458;
  const bw = own('bw', bandwidth(sat, tx, dec, mode.over ? mode.v : tx.m));
  const pipe = own('pipe', decoder(sat, tx, sw, dec));
  const rate = own('rate', sampleRate(bw.v, maxDop, rx, pipe.auto.rate));
  const gain = own('gain', rx.gain ? { v: rx.gain, basis: { k: 'basis.gain' } } : { v: null, basis: { k: 'basis.gainUnknown' } });

  const warn = [];
  const w = (level, k, vars) => warn.push({ level, k, ...vars });
  if (!rangesCover(rx.ranges, freq.v)) w('bad', 'warn.rx', { hz: freq.v });
  if (!rangesCover(ant.ranges, freq.v)) w('bad', 'warn.ant', { hz: freq.v });
  if (rate.auto.tooSmall && !rate.over) w('bad', 'warn.rate', { need: rate.auto.need });
  if (rx.kind === 'audio' && !/^(FM|FMN|AFSK|SSTV|DUV|DSTAR|FFSK)$/i.test(mode.v || '')) w('bad', 'warn.audio');
  if (!tx.on) w('bad', 'warn.inactive'); else w('info', 'warn.active');
  if (tx.un) w('warn', 'warn.unconfirmed');
  if (sat.st && sat.st !== 'in orbit') w('warn', 'warn.status', { status: sat.st });
  if (pipe.level === 'unknown' && !pipe.over) w('info', 'warn.sw');
  return { freq, mode, bw, rate, pipe, gain, maxDop, warn };
}

export const canReceive = (tx, rx, ant) => {
  const f = centre(tx);
  return rangesCover(rx.ranges, f) && rangesCover(ant.ranges, f);
};

/** Transmitters best first: listed active, receivable with this equipment, decodable, recently updated. */
export function rankTx(sat, { rx, ant, sw, dec }) {
  const score = (t) => (t.on ? 100 : 0) + (canReceive(t, rx, ant) ? 60 : 0) - (t.un ? 25 : 0)
    + (decoder(sat, t, sw, dec).level === 'known' ? 30 : 0) + (bandwidth(sat, t, dec).v ? 6 : 0)
    + (/Amateur|Meteorological/.test(t.sv) ? 8 : 0) - (/IQ record|\btest\b/i.test(t.d) ? 40 : 0)
    + Math.max(0, Number((t.up || '2015').slice(0, 4)) - 2015) / 4;
  return (sat.tx || []).map((t) => [score(t), t]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}
