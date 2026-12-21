import { lastLineOf, nodeFolder, agentHostFolder, serviceName } from '@brobot2/shared/remote-server'
import { runSsh, SSH_FAILED, type SshSeams } from './ssh'

/** The Node the agent host runs on. The server downloads it, so the server needs internet. */
export const NODE_VERSION = 'v24.22.0'

/** Runs a script on the server's own `sh`; it holds no single quote. */
const inSh = (script: string): string => `sh -c '${script}'`

const GET_NODE = `set -eu
dest="${nodeFolder('$HOME', NODE_VERSION)}"
if [ ! -x "$dest/bin/node" ]; then
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) echo "BroCrew agent host does not run on $(uname -m)." >&2; exit 1 ;;
  esac
  mkdir -p "$(dirname "$dest")"
  tmp=$(mktemp -d "$(dirname "$dest")/.download.XXXXXX")
  curl -fsSL --max-time 120 -o "$tmp/node.tgz" "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-$arch.tar.gz"
  tar -xzf "$tmp/node.tgz" -C "$tmp" --strip-components=1
  rm "$tmp/node.tgz"
  mv "$tmp" "$dest"
fi`

/**
 * Puts the program (read from stdin) in place, as a user service that starts at boot. A dropped
 * link ends the stream rather than failing it, so a program that arrives short is not put in place.
 * Each copy has its own file until it is complete, so a copy still running on the server after its
 * ssh was cut never shares a file with the next one.
 */
function putAgentHost(connection: string, startWait: number, size: number): string {
  const dir = agentHostFolder('$HOME', connection)
  const service = serviceName(connection)
  return `set -eu
dir="${dir}"
mkdir -p "$dir" "$HOME/.config/systemd/user"
new=$(mktemp "$dir/server.mjs.XXXXXX")
cat > "$new"
got=$(wc -c < "$new")
[ "$((got))" -eq ${size} ] || { rm -f "$new"; echo "The agent host arrived cut short." >&2; exit 1; }
# Already in place and running, as after a later install: nothing to replace or restart.
if cmp -s "$new" "$dir/server.mjs" && systemctl --user is-active --quiet ${service}; then
  rm -f "$new"; exit 0
fi
mv "$new" "$dir/server.mjs"
cat > "$HOME/.config/systemd/user/${service}.service" <<UNIT
[Unit]
Description=BroCrew server program (${connection})
[Service]
ExecStart=${nodeFolder('$HOME', NODE_VERSION)}/bin/node $dir/server.mjs serve
Restart=on-failure
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable ${service}
rm -f "$dir/server.sock"
systemctl --user restart ${service}
waited=0
while [ ! -S "$dir/server.sock" ]; do
  waited=$((waited + 1))
  [ "$waited" -le ${startWait * 5} ] || { echo "The agent host did not start." >&2; exit 1; }
  sleep 0.2
done`
}

/** The agent host, its Node, its user service and the providers it installs are Linux builds. */
const LINUX_ONLY = 'BroCrew runs on Linux servers only.'

/** Installs Node if it is missing, then puts this program in place and starts it. */
export async function installAgentHost(
  host: string,
  connection: string,
  program: Uint8Array,
  seams: SshSeams,
  options: { signal?: AbortSignal; startWait?: number } = {},
): Promise<void> {
  // Asked without `sh`, so a server with no POSIX shell answers too.
  const system = await runSsh(host, 'uname -s', seams, { signal: options.signal })
  if (system.code === SSH_FAILED) throw new Error(`Install failed: ${lastLineOf(system.stderr)}`)
  if (system.code !== 0 || lastLineOf(system.stdout) !== 'Linux') throw new Error(LINUX_ONLY)
  const node = await runSsh(host, inSh(GET_NODE), seams, { signal: options.signal })
  if (node.code !== 0) throw new Error(`Install failed: ${lastLineOf(node.stderr)}`)
  const put = await runSsh(
    host,
    inSh(putAgentHost(connection, options.startWait ?? 10, program.length)),
    seams,
    {
      stdin: program,
      signal: options.signal,
    },
  )
  if (put.code !== 0) throw new Error(`Install failed: ${lastLineOf(put.stderr)}`)
}
