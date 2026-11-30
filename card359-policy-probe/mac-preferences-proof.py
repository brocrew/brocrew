"""Query the revised profile's denial rules on a disposable hosted Mac."""

import os
from pathlib import Path
import pwd
import subprocess
import sys
import tempfile

from a0_mac_isolation import profile_text, query_denials


if (sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true'
        or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'):
    raise SystemExit('Use a disposable GitHub-hosted macOS job.')

real_home = Path(pwd.getpwuid(os.getuid()).pw_dir).resolve()
if len(sys.argv) == 3 and sys.argv[1] == '--query':
    query_denials(real_home, Path(sys.argv[2]))
elif len(sys.argv) == 1:
    print('macOS', subprocess.check_output(['/usr/bin/sw_vers', '-productVersion'], text=True).strip(), flush=True)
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
