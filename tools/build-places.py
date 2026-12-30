"""Builds site/data/places.txt from GeoNames' cities5000.zip (CC BY 4.0). Run by hand; it rarely changes.

  python3 tools/build-places.py cities5000.zip
"""
import pathlib
import sys
import zipfile

rows = zipfile.ZipFile(sys.argv[1]).read('cities5000.txt').decode().splitlines()
out = []
for row in rows:
    c = row.split('\t')
    if c[7] in ('PPLX', 'PPLH', 'PPLW', 'PPLQ', 'PPLCH'):  # city districts, abandoned and destroyed places
        continue
    out.append((c[1], round(float(c[4]) * 1000), round(float(c[5]) * 1000)))
out.sort(key=lambda x: (x[1], x[2]))
path = pathlib.Path(__file__).parent.parent / 'site/data/places.txt'
path.write_text('\n'.join('\t'.join(map(str, x)) for x in out), encoding='utf-8')  # name, latitude and longitude in thousandths
print(len(out), 'places')
