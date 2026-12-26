/** What a folder that stands in for a server answers to, beside its `ssh`. */

/** The server's own \`uname\`: Linux, unless the test names another system or none. */
export const UNAME = (root: string) => `#!/bin/sh
if [ "$1" = -s ]; then
  [ -f "${root}/system" ] && { cat "${root}/system"; exit; }
  [ -f "${root}/no-uname" ] && { echo "'uname' is not recognized as an internal or external command," >&2; exit 1; }
  echo Linux; exit
fi
exec /usr/bin/uname "$@"
`

export const SYSTEMCTL = (root: string) => `#!/bin/sh
echo "systemctl $*" >> "${root}/systemctl.log"
verb="$2"; for unit; do :; done
# Each unit runs its own program, as on a server.
pid="${root}/pid-$unit"
if [ "$verb" = is-active ]; then
  [ -f "$pid" ] && kill -0 "$(cat "$pid")" 2>/dev/null; exit
fi
# A setup is held part-way while the test says so.
if [ "$verb" = enable ]; then
  while [ -f "${root}/hold-enable" ]; do sleep 0.02; done
  : > "${root}/enabled-$unit"
  # Its word after the work meets the Mac's ssh gone, which ends it, as on a real server.
  [ -f "${root}/enable-dies" ] && kill -PIPE $$
fi
if [ "$verb" = disable ]; then
  rm -f "${root}/enabled-$unit"
  # As systemd's stop, it returns once the program has ended.
  if [ "$3" = --now ] && [ -f "$pid" ] && kill "$(cat "$pid")" 2>/dev/null; then
    while kill -0 "$(cat "$pid")" 2>/dev/null; do sleep 0.02; done
  fi
  # As the real one, it ends as failed when the unit's file is gone.
  [ -f "$HOME/.config/systemd/user/$unit.service" ] || exit 1
fi
if [ "$verb" = restart ] && [ ! -f "${root}/no-start" ]; then
  [ -f "$pid" ] && kill "$(cat "$pid")" 2>/dev/null
  line=$(sed -n 's/^ExecStart=//p' "$HOME/.config/systemd/user/$unit.service")
  # As systemd's restart, it returns once the program it started can be stopped.
  rm -f "$pid"
  nohup sh -c "echo \\$\\$ > '$pid'; exec $line" >/dev/null 2>&1 &
  while [ ! -s "$pid" ]; do sleep 0.02; done
fi
`
