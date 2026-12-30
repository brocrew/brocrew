#!/bin/bash
# On the hosted machine, from a checkout of b2f656dfa04f049339347c6c64924d85f882f920.
# Makes a TEST copy that talks to the stand-in, and the folder the app installs it from.
# usage: build-test-copy.sh <folder to make>
set -euo pipefail
perl -pi -e 's#https://api\.elevenlabs\.io#http://127.0.0.1:8777#' plugins/elevenlabs/src/elevenlabs.ts
npm ci --prefix plugins/elevenlabs --ignore-scripts --no-audit --no-fund
out=$(mktemp -d)/rel; node scripts/build-plugin-release.mjs elevenlabs "$out"
python3 - "$out" "$1" <<'PY'
import gzip, hashlib, json, pathlib, sys
out, folder = map(pathlib.Path, sys.argv[1:])
e = json.loads((out / 'plugin-list-entry.json').read_text())
system = 'win32' if sys.platform in ('win32', 'cygwin', 'msys') else 'darwin'
targets = []
for t in e['targets']:
    name = next(p for p in out.iterdir() if p.name.startswith(f"elevenlabs-{t['os']}-") and p.name.endswith('.tar.gz'))
    tar = gzip.decompress(name.read_bytes()); sha = hashlib.sha256(tar).hexdigest()
    (folder / 'archives').mkdir(parents=True, exist_ok=True); (folder / 'archives' / (sha + '.tar')).write_bytes(tar)
    targets.append({'os': t['os'], 'cpu': t['cpu'], 'url': f'https://example.invalid/archives/{sha}.tar', 'bytes': len(tar), 'sha256': sha, 'compression': 'tar', 'manifestSha256': t['manifestSha256']})
e['targets'] = targets; e['name'] = 'ElevenLabs TEST ONLY'
(folder / 'catalogue.json').write_text(json.dumps({'format': 2, 'entries': [e]}))
PY
