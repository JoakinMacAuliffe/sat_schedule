// Antenna advice for one pass, as translation keys. No DOM.
import { armLength, bestWireOrientation, maxSlew } from './antenna.js';

/** Returns { arm, bearing, arms, lines: [{k, ...}] }; compass bearings in degrees. */
export function antennaAdvice(type, hz, pts, pass) {
  const lines = []; const add = (k, v) => lines.push({ k, ...v });
  const r = { lines, arm: null, arms: null };
  if (type === 'dipole' || type === 'vdipole') {
    const angle = type === 'dipole' ? 180 : 120;
    r.arm = armLength(hz);
    const b = bestWireOrientation(pts, angle);
    r.arms = b.arms;
    r.orient = type === 'dipole' ? { k: 'adv.dipoleOrient', a: b.arms[0], b: b.arms[1] } : { k: 'adv.vOrient', a: b.bearing, b: b.arms[0], c: b.arms[1] };
    add('adv.wireWhy'); add('adv.linear');
    if (hz > 1e9) add('adv.wireHigh');
  } else if (type === 'whip') {
    r.arm = armLength(hz);
    add('adv.whip'); if (pass.maxEl > 60) add('adv.whipHigh', { el: pass.maxEl }); add('adv.linear');
  } else if (type === 'qfh' || type === 'turnstile') {
    add(`adv.${type}`); add('adv.noPoint'); add('adv.sense');
  } else if (type === 'yagi' || type === 'dish') {
    if (pass.always) add('adv.fixed', { az: pass.azAos, el: pass.maxEl });
    else { add(`adv.${type}`, { az: pass.azAos }); add('adv.slew', { rate: maxSlew(pts) }); if (pass.maxEl > 80) add('adv.overhead'); }
    add(type === 'yagi' ? 'adv.yagiPol' : 'adv.dishFeed');
  } else add('adv.custom');
  return r;
}
