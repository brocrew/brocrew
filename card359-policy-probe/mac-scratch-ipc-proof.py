"""Diagnose local IPC entirely inside a disposable hosted scratch folder."""

import errno
import os
from pathlib import Path
import pwd
import socket
import subprocess
import sys
import tempfile

from a0_mac_isolation import profile_text


if (sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true'
        or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'):
    raise SystemExit('Use a disposable GitHub-hosted macOS job.')

real_home = Path(pwd.getpwuid(os.getuid()).pw_dir).resolve()
if len(sys.argv) == 3 and sys.argv[1] == '--probe':
    root = Path(sys.argv[2]).resolve(strict=True)
    if root.is_relative_to(real_home):
        raise SystemExit('Scratch must be outside the effective home.')
    endpoint = os.fsencode(root / 'a0.sock')
    print('scratch socket path bytes', len(endpoint), flush=True)
    step = 'socket'
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
            step = 'bind'
            server.bind(endpoint)
            step = 'listen'
            server.listen(1)
            step = 'connect'
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                client.settimeout(3)
                client.connect(endpoint)
                step = 'accept'
                server.settimeout(3)
                connection, _ = server.accept()
                connection.close()
    except OSError as error:
        print('scratch Unix IPC failed at', step, errno.errorcode.get(error.errno, 'unknown'), flush=True)
    else:
        print('scratch Unix IPC connected', flush=True)
elif len(sys.argv) == 1:
    with tempfile.TemporaryDirectory(prefix='a0-ipc-', dir='/private/var/tmp') as scratch:
        root = Path(scratch).resolve()
        if root.is_relative_to(real_home):
            raise SystemExit('Scratch must be outside the effective home.')
        profile = root / 'a0.sb'
        profile.write_text(profile_text((), real_home=real_home))
        subprocess.run(
            ['/usr/bin/sandbox-exec', '-f', str(profile), sys.executable,
             str(Path(__file__).resolve()), '--probe', str(root)],
            check=True, timeout=25,
        )
else:
    raise SystemExit('Run without arguments on a disposable hosted Mac.')
