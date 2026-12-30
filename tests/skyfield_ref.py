"""Reference passes from Skyfield for tests/skyfield.sh. Reads tests/out/ours.json, prints a comparison."""
import json, sys
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
from skyfield.api import load, wgs84, EarthSatellite

KEYS = ['EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT']
ts = load.timescale(builtin=True)
at = lambda ms: ts.from_datetime(datetime.fromtimestamp(ms / 1000, timezone.utc))


def dense(sat, diff, t0, t1):
    """Passes from brute-force 20 s sampling. Used for high orbits, where a single pass can have
    several elevation peaks and find_events() can lose track of rise and set."""
    import numpy as np
    n = int((t1 - t0) / 20000)
    base = datetime.fromtimestamp(t0 / 1000, timezone.utc)
    t = ts.utc(base.year, base.month, base.day, base.hour, base.minute, base.second + 20.0 * np.arange(n))
    alt, az, _ = diff.at(t).altaz(); e, a = alt.degrees, az.degrees
    up = e > 0; refs = []; i = 0
    while i < n:
        if not up[i]: i += 1; continue
        j = i
        while j < n and up[j]: j += 1
        if i > 0 and j < n:
            k = i + int(np.argmax(e[i:j]))
            cross = lambda q: t0 + 20000 * (q - 1 + (-e[q - 1]) / (e[q] - e[q - 1]))
            refs.append({'aos': (cross(i), 0, a[i]), 'tca': (t0 + 20000 * k, e[k], a[k]), 'los': (cross(j), 0, a[j])})
        i = j
    return refs


def one(job):
    f = dict(zip(KEYS, job['gp']))
    f.update(OBJECT_NAME=job['name'], OBJECT_ID='2000-001A', NORAD_CAT_ID=job['n'], EPHEMERIS_TYPE=0, CLASSIFICATION_TYPE='U', ELEMENT_SET_NO=999, REV_AT_EPOCH=0)
    sat = EarthSatellite.from_omm(ts, f)
    L = job['loc']
    diff = sat - wgs84.latlon(L['lat'], L['lon'], L['alt'])
    t, ev = sat.find_events(wgs84.latlon(L['lat'], L['lon'], L['alt']), at(job['t0']), at(job['t1']), altitude_degrees=0.0)
    ref, cur = [], {}
    for ti, e in zip(t, ev):
        alt, az, _ = diff.at(ti).altaz()
        p = (ti.utc_datetime().timestamp() * 1000, alt.degrees, az.degrees)
        if e == 0: cur = {'aos': p}
        elif e == 1 and cur and ('tca' not in cur or p[1] > cur['tca'][1]): cur['tca'] = p
        elif e == 2 and 'tca' in cur: cur['los'] = p; ref.append(cur); cur = {}
    if job['gp'][1] < 6: ref = dense(sat, diff, job['t0'], job['t1'])
    # Ours lists passes in progress at the window edges; Skyfield sees them cut. Compare whole ones.
    ours = [p for p in job['passes'] if p['aos'] > job['t0'] + 5000 and p['los'] < job['t1'] - 5000]
    out = {'dt': 0, 'del': 0, 'daz': 0, 'n': 0, 'missing': 0, 'extra': 0, 'loc': L['name'], 'sat': job['name'], 'low': 0}
    used = set()
    for r in ref:
        m = [i for i, p in enumerate(ours) if i not in used and p['aos'] < r['los'][0] and p['los'] > r['aos'][0]]
        if not m:
            # A pass grazing the horizon by a hair can fall either way.
            if r['tca'][1] < 0.05: out['low'] += 1
            else: out['missing'] += 1
            continue
        p = ours[m[0]]; used.add(m[0]); out['n'] += 1
        for k in ('aos', 'tca', 'los'): out['dt'] = max(out['dt'], abs(p[k] - r[k][0]) / 1000)
        out['del'] = max(out['del'], abs(p['maxEl'] - r['tca'][1]))
        d = lambda a, b: abs((a - b + 180) % 360 - 180)
        out['daz'] = max(out['daz'], d(p['azAos'], r['aos'][2]), d(p['azLos'], r['los'][2]))
        # Azimuth is ill-defined near the zenith, so weight the peak by cos(elevation).
        from math import cos, radians
        out['daz'] = max(out['daz'], d(p['azTca'], r['tca'][2]) * cos(radians(p['maxEl'])))
    out['extra'] = sum(1 for i, p in enumerate(ours) if i not in used and p['maxEl'] >= 0.05)
    return out


if __name__ == '__main__':
    jobs = json.load(open(sys.argv[1]))
    with ProcessPoolExecutor(max_workers=6) as ex: res = list(ex.map(one, jobs, chunksize=2))
    bad = 0
    print(f"{'location':<16}{'passes':>7}{'missing':>8}{'extra':>6}{'max dt s':>10}{'max dEl':>9}{'max dAz':>9}")
    for loc in dict.fromkeys(r['loc'] for r in res):
        R = [r for r in res if r['loc'] == loc]
        s = lambda k: sum(r[k] for r in R); m = lambda k: max(r[k] for r in R)
        print(f"{loc:<16}{s('n'):>7}{s('missing'):>8}{s('extra'):>6}{m('dt'):>10.2f}{m('del'):>9.3f}{m('daz'):>9.3f}")
        bad += s('missing') + s('extra') + (m('dt') > 120) + (m('del') > 2) + (m('daz') > 2) + (s('n') == 0)
    for r in res:
        if r['missing'] or r['extra'] or r['dt'] > 15 or r['del'] > .1 or r['daz'] > 1: print('  worst:', r)
    print('FAIL' if bad else 'PASS: every pass within 2 min and 2 deg')
    sys.exit(bool(bad))
