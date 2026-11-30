"""macOS app sandbox and metadata inventories shared by the A0 proofs."""

import json
import os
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


def query_denials(real_home, scratch):
    """Query the active sandbox and check that its scratch directory is writable."""
    import ctypes
    import tempfile

    sandbox = ctypes.CDLL('/usr/lib/libsandbox.1.dylib', use_errno=True)
    check = sandbox.sandbox_check
    check.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int)
    check.restype = ctypes.c_int
    path_filter, global_name_filter = 1, 2
    preferences = real_home / 'Library' / 'Preferences'
    preference = next(
        (path for path in sorted(preferences.glob('*.plist')) if not path.is_symlink() and path.is_file()),
        None,
    )
    if preference is None:
        raise SystemExit('No existing real-home preference file is available for the policy query.')
    checks = [
        ('preferences agent', b'mach-lookup', global_name_filter, b'com.apple.cfprefsd.agent', 1),
        ('preferences daemon', b'mach-lookup', global_name_filter, b'com.apple.cfprefsd.daemon', 1),
        ('real-home data write', b'file-write-data', path_filter, os.fsencode(preference), 1),
    ]
    with tempfile.NamedTemporaryFile(dir=scratch, prefix='policy-check-') as allowed:
        allowed.write(b'A0 synthetic scratch check\n')
        allowed.flush()
        print('scratch file create and write succeeded', flush=True)
        checks.append(('scratch data write', b'file-write-data', path_filter, os.fsencode(allowed.name), 0))
        for label, operation, filter_kind, resource, expected in checks:
            outcome = check(os.getpid(), operation, filter_kind, ctypes.c_char_p(resource))
            print(label, 'policy result', outcome, flush=True)
            if outcome != expected:
                raise SystemExit(label + ' did not match the expected sandbox policy.')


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
            except PermissionError:
                entries[name] = [None, None, 'inaccessible']
                continue
            entries[name] = [info.st_size, info.st_mtime_ns]
            if stat.S_ISDIR(info.st_mode) and (limit is None or depth < limit):
                try:
                    pending.extend((child, depth + 1) for child in path.iterdir())
                except FileNotFoundError:
                    entries[name] = None
                except PermissionError:
                    entries[name].append('inaccessible')
        record = Path(directory) / (label + '.json')
        with record.open('x') as output:
            json.dump(entries, output, sort_keys=True)
        record.chmod(0o600)
        inventories[label] = entries
    return inventories
