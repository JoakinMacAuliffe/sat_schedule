#!/bin/sh
# Compares the app's passes with Skyfield (needs: pip install skyfield).
set -e
cd "$(dirname "$0")"
node skyfield_ours.mjs
python3 skyfield_ref.py out/ours.json
