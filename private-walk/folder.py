# usage: folder.py <release out> <folder>: the private plugin folder with this one plugin.
import gzip, hashlib, json, pathlib, sys
out, folder = map(pathlib.Path, sys.argv[1:3])
entry = json.loads((out / 'plugin-list-entry.json').read_text())
target = next(t for t in entry['targets'] if t['os'] == sys.argv[3])
tar = gzip.decompress((out / f"elevenlabs-{target['os']}-{target['cpu']}.tar.gz").read_bytes())
sha = hashlib.sha256(tar).hexdigest()
print('package', sha)
(folder / 'archives').mkdir(parents=True)
(folder / 'archives' / (sha + '.tar')).write_bytes(tar)
entry['targets'] = [{'os': target['os'], 'cpu': target['cpu'], 'url': f'https://example.invalid/archives/{sha}.tar', 'bytes': len(tar),
                     'sha256': sha, 'compression': 'tar', 'manifestSha256': target['manifestSha256']}]
(folder / 'catalogue.json').write_text(json.dumps({'format': 2, 'entries': [entry]}, indent=1))
