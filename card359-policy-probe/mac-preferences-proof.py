"""Query the revised profile's denial rules on a disposable hosted Mac."""

import ctypes
import os
from pathlib import Path
import pwd
import subprocess
import sys
import tempfile

from a0_mac_isolation import profile_text


def query_denials(real_home, scratch):
    # sandbox_check queries the policy without opening a path or a Mach service.
    sandbox = ctypes.CDLL('/usr/lib/libsandbox.1.dylib', use_errno=True)
    check = sandbox.sandbox_check
    check.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int)
    check.restype = ctypes.c_int
    path_filter, global_name_filter = 1, 2
    preference = real_home / 'Library' / 'Preferences' / 'org.example.a0-policy-probe.plist'
    checks = [
        ('preferences agent', b'mach-lookup', global_name_filter, b'com.apple.cfprefsd.agent', 1),
        ('preferences daemon', b'mach-lookup', global_name_filter, b'com.apple.cfprefsd.daemon', 1),
        ('real-home create', b'file-write-create', path_filter, os.fsencode(preference), 1),
        ('real-home data write', b'file-write-data', path_filter, os.fsencode(preference), 1),
        ('scratch create', b'file-write-create', path_filter, os.fsencode(scratch / 'probe'), 0),
    ]
    for label, operation, filter_kind, resource, expected in checks:
        outcome = check(os.getpid(), operation, filter_kind, ctypes.c_char_p(resource))
        print(label, 'policy result', outcome, flush=True)
        if outcome != expected:
            raise SystemExit(label + ' did not match the expected sandbox policy.')


if (sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true'
        or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'):
    raise SystemExit('Use a disposable GitHub-hosted macOS job.')

real_home = Path(pwd.getpwuid(os.getuid()).pw_dir).resolve()
if len(sys.argv) == 3 and sys.argv[1] == '--query':
    query_denials(real_home, Path(sys.argv[2]))
elif len(sys.argv) == 1:
    with tempfile.TemporaryDirectory(prefix='a0-proof-', dir='/private/var/tmp') as scratch:
        root = Path(scratch).resolve()
        if root.is_relative_to(real_home):
            raise SystemExit('Scratch is inside the effective home.')
        profile = root / 'a0.sb'
        profile.write_text(profile_text((), real_home=real_home))
        subprocess.run(
            ['/usr/bin/sandbox-exec', '-f', str(profile), sys.executable,
             str(Path(__file__).resolve()), '--query', str(root)],
            check=True, timeout=25,
        )
else:
    raise SystemExit('Run without arguments to check the revised profile.')
