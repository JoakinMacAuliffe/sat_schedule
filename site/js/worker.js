import { toSatrec, observer, findPasses } from './orbit.js';

onmessage = ({ data: { id, sats, loc, t0, t1, minEl } }) => {
  const obs = observer(loc); const passes = []; const always = []; const failed = [];
  sats.forEach(({ n, gp }, i) => {
    try {
      const r = findPasses(toSatrec(n, gp), obs, t0, t1, minEl);
      r.passes.forEach((p) => passes.push({ n, ...p }));
      if (r.always) always.push({ n, ...r.always });
      if (r.failed) failed.push(n);
    } catch { failed.push(n); }
    if (i % 10 === 9) postMessage({ id, progress: (i + 1) / sats.length });
  });
  passes.sort((a, b) => a.aos - b.aos);
  postMessage({ id, passes, always, failed });
};
