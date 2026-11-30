"""macOS app sandbox and metadata inventories shared by the A0 proofs."""

import json
from pathlib import Path
import stat


def profile_text(protected, *, real_home):
    """Allow loopback and avoid direct access to the known live data paths."""
    rows = [
        '(version 1)', '(allow default)', '(deny network*)',
        '(allow network-outbound (remote ip "localhost:*"))',
        '(allow network-inbound (local ip "localhost:*"))',
        '(deny file-read* file-write* (regex #"/Library/Keychains(/|$)"))',
        '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd"))',
        '(deny mach-lookup (global-name "com.apple.mDNSResponder") (global-name "com.apple.dnssd.service"))',
        '(deny file-read* file-write* (literal "/private/var/run/mDNSResponder") (literal "/var/run/mDNSResponder"))',
    ]
    for path in protected:
        rows.append('(deny file-read* file-write* (subpath ' + json.dumps(str(path)) + '))')
    # CFPreferences can fall back to direct file access when cfprefsd is unavailable.
    rows.extend([
        '(deny mach-lookup (global-name "com.apple.cfprefsd.agent") (global-name "com.apple.cfprefsd.daemon"))',
        '(deny file-write* (subpath ' + json.dumps(str(real_home.resolve())) + '))',
    ])
    return '\n'.join(rows) + '\n'


def snapshot(roots, directory):
    """Save a private, per-root inventory. Inspect metadata only, without following links."""
    inventories = {}
    for label, (root, limit) in roots.items():
        entries = {}
        pending = [(root, 0)]
        while pending:
            path, depth = pending.pop()
            name = path.relative_to(root).as_posix()
            try:
                info = path.lstat()
            except FileNotFoundError:
                entries[name] = None
                continue
            entries[name] = [info.st_size, info.st_mtime_ns]
            if stat.S_ISDIR(info.st_mode) and (limit is None or depth < limit):
                try:
                    pending.extend((child, depth + 1) for child in path.iterdir())
                except FileNotFoundError:
                    entries[name] = None
        record = Path(directory) / (label + '.json')
        with record.open('x') as output:
            json.dump(entries, output, sort_keys=True)
        record.chmod(0o600)
        inventories[label] = entries
    return inventories
