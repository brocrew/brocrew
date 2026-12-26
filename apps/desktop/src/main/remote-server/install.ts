import { NOT_THIS_LINUX, serverStepFailed, WHILE_IT_MOVES } from '@brobot2/runtime'
import {
  AGENT_HOST_ROOT,
  lastLineOf,
  nodeFolder,
  agentHostFolder,
  serviceName,
  type ServerState,
} from '@brobot2/shared/remote-server'
import { linkFailureOf, runSsh, type SshResult, type SshSeams } from './ssh'

/** The Node the agent host runs on. The server downloads it, so the server needs internet. */
export const NODE_VERSION = 'v24.22.0'

/** Runs a script on the server's own `sh`; it holds no single quote. */
const inSh = (script: string): string => `sh -c '${script}'`

// The scripts' exit statuses for what they find themselves, and what a person reads then.
const DOES_NOT_RUN = 71
const CUT_SHORT = 72
const DID_NOT_START = 73
/** Its connection was removed while it ran. */
const REMOVED = 74
/** An older program is left in place, for the turn it runs. */
const A_TURN_RUNS = 75
/** Its connection was removed before it began. */
const WAS_REMOVED = 76
const FOUND: Readonly<Record<number, string>> = {
  [DOES_NOT_RUN]: NOT_THIS_LINUX,
  [CUT_SHORT]: 'The connection broke off during the setup. Check again.',
  [DID_NOT_START]: "BroCrew's program didn't start on the server. Check again.",
  [REMOVED]: 'This connection was removed.',
  [WAS_REMOVED]: 'This connection was removed.',
}

/** The server could not be set up; `state` is what is said of it. */
export class SetupFailed extends Error {
  constructor(readonly state: ServerState) {
    super(state.reason)
  }
}

/** Where a connection's download of Node is made, so that its removal can end that one alone. */
const DOWNLOAD = '.download.'

/** Downloads Node, which all of an account's connections then use, unless it is there. */
const getNode = (connection: string): string => `set -eu
dest="${nodeFolder('$HOME', NODE_VERSION)}"
if [ ! -x "$dest/bin/node" ]; then
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) uname -sm >&2; exit ${DOES_NOT_RUN} ;;
  esac
  mkdir -p "$(dirname "$dest")"
  tmp=$(mktemp -d "$(dirname "$dest")/${DOWNLOAD}${connection}.XXXXXX")
  # A try that fails, as on a full disk, leaves nothing behind.
  trap "rm -rf \\"$tmp\\"" EXIT
  # With its ssh gone, the next word from this shell would kill it before the trap above ran.
  trap "exit 1" HUP PIPE TERM
  curl -fsSL ${WHILE_IT_MOVES} -o "$tmp/node.tgz" "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-$arch.tar.gz" || {
    code=$?
    # curl says only that it could not write. Writing once more says why, as on a full disk.
    [ "$code" -ne 23 ] || head -c 65536 /dev/zero > "$tmp/more" || :
    exit "$code"
  }
  tar -xzf "$tmp/node.tgz" -C "$tmp" --strip-components=1
  rm "$tmp/node.tgz"
  # Another kind of Linux, or an older one, cannot run it, and says why here.
  "$tmp/bin/node" -v > /dev/null
  # A setup cut off with its link runs on here, and may have finished meanwhile.
  [ -x "$dest/bin/node" ] || mv "$tmp" "$dest"
fi`

/** An older program was left in place, for the turn it runs. */
export class OlderOneRunsATurn extends Error {}
/**
 * Prints how many turns the program at a socket runs. One that is not running, or does not answer
 * within 5 seconds, counts as running none. The script holds it in double quotes.
 */
const TURNS_RUNNING = `
  const link = require(\\"net\\").connect(process.argv[1]), end = String.fromCharCode(10)
  const says = (turns) => { console.log(turns); process.exit() }
  let said = String()
  setTimeout(says, 5000, 0)
  link.on(\\"error\\", () => says(0))
  link.on(\\"data\\", (part) => {
    said += part
    if (said.includes(end)) says(JSON.parse(said.split(end)[0]).value.running)
  })
  link.write(JSON.stringify({ id: 1, op: \\"status\\" }) + end)
`

/**
 * Puts the program (read from stdin) in place, as a user service that starts at boot. A dropped
 * link ends the stream rather than failing it, so a program that arrives short is not put in place.
 * Each copy has its own file until it is complete, so a copy still running on the server after its
 * ssh was cut never shares a file with the next one. A copy still running there when its connection
 * is removed leaves nothing enabled or running: {@link removeAgentHost} marks the folder before it
 * stops the service, and the copy looks for that mark whenever it ends, however it ends. Its ssh being
 * gone usually ends it at its next word, so that look writes nothing.
 */
function putAgentHost(connection: string, startWait: number, size: number): string {
  const dir = agentHostFolder('$HOME', connection)
  const service = serviceName(connection)
  return `set -eu
dir="${dir}"
undo() {
  # Disabling a service that is already gone fails, which must not hide why the script ends.
  [ ! -e "$dir/removed" ] || {
    systemctl --user disable --now ${service} || :
    rm -f "$HOME/.config/systemd/user/${service}.service"
  } >/dev/null 2>&1
}
trap undo EXIT
trap "exit 1" HUP PIPE TERM
[ ! -e "$dir/removed" ] || exit ${WAS_REMOVED}
mkdir -p "$dir" "$HOME/.config/systemd/user"
new=$(mktemp "$dir/server.mjs.XXXXXX")
cat > "$new"
got=$(wc -c < "$new")
[ "$((got))" -eq ${size} ] || { rm -f "$new"; exit ${CUT_SHORT}; }
# Already in place and running, as after a later install: nothing to replace or restart.
if cmp -s "$new" "$dir/server.mjs" && systemctl --user is-active --quiet ${service}; then
  rm -f "$new"; exit 0
fi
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
# A turn may have begun while this was copied: the program that runs it stays. One whose answer
# cannot be read is replaced. Asked last, so that hardly any turn begins before the restart.
if [ -S "$dir/server.sock" ]; then
  running=$("${nodeFolder('$HOME', NODE_VERSION)}/bin/node" -e "${TURNS_RUNNING}" "$dir/server.sock") || running=0
  if [ "$running" -gt 0 ] 2>/dev/null; then rm -f "$new"; exit ${A_TURN_RUNS}; fi
fi
mv "$new" "$dir/server.mjs"
rm -f "$dir/server.sock"
systemctl --user restart ${service}
[ ! -e "$dir/removed" ] || exit ${REMOVED}
waited=0
while [ ! -S "$dir/server.sock" ]; do
  waited=$((waited + 1))
  [ "$waited" -le ${startWait * 5} ] || exit ${DID_NOT_START}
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
  const lost = linkFailureOf(system.code, system.stderr)
  if (lost !== null) throw lost
  if (system.code !== 0 || lastLineOf(system.stdout) !== 'Linux')
    throw new SetupFailed({ state: 'cannot-connect', reason: LINUX_ONLY })
  const run = (script: string, stdin?: Uint8Array) =>
    runSsh(host, inSh(script), seams, { stdin, signal: options.signal })
  const done = (ran: SshResult) => {
    if (ran.code === A_TURN_RUNS) throw new OlderOneRunsATurn()
    const lost = linkFailureOf(ran.code, ran.stderr)
    if (lost !== null) throw lost
    if (ran.code !== 0)
      throw new SetupFailed(
        serverStepFailed(ran.stderr, FOUND[ran.code!] ?? "Couldn't set up BroCrew on the server."),
      )
  }
  const put = putAgentHost(connection, options.startWait ?? 10, program.length)
  done(await run(getNode(connection)))
  const ran = await run(put, program)
  if (ran.code !== WAS_REMOVED) return done(ran)
  // Only a connection the app has is set up, and a removal ends its setups: this one was added again.
  const markGone = `rm -f "${agentHostFolder('$HOME', connection)}/removed"`
  done(await run(`${markGone}\n${put}`, program))
}

/**
 * Stops and disables this connection's own service and removes its unit, leaving every other
 * service alone. The folder keeps a mark, so a setup of it still running on the server undoes
 * itself. A download of Node runs on after its ssh is gone, so this connection's is ended.
 */
function removeItsService(connection: string): string {
  const service = serviceName(connection)
  return `set -u
dir="${agentHostFolder('$HOME', connection)}"
mkdir -p "$dir" && : > "$dir/removed"
pkill -f "$HOME/${AGENT_HOST_ROOT}/node/${DOWNLOAD.replaceAll('.', '[.]')}${connection}[.]"
systemctl --user disable --now ${service} 2>/dev/null
rm -f "$HOME/.config/systemd/user/${service}.service"
systemctl --user daemon-reload`
}

/** Leaves nothing of a removed connection running or enabled on its server. */
export async function removeAgentHost(
  host: string,
  connection: string,
  seams: SshSeams,
): Promise<void> {
  const removed = await runSsh(host, inSh(removeItsService(connection)), seams)
  if (removed.code !== 0)
    throw new Error(`Removal on the server failed: ${lastLineOf(removed.stderr)}`)
}

/** How long a server may take to say which one it is; a person waits for it. */
const LOOK_LIMIT_MS = 15_000

/**
 * Which server an address leads to: the running machine and the home folder on it, so that two
 * names of one server are told from two servers, and whether this connection's agents have worked
 * there. The line is marked, since a login can print others before it.
 */
export async function lookAtServer(
  host: string,
  connection: string,
  seams: SshSeams,
  wait = LOOK_LIMIT_MS,
): Promise<{ readonly server: string; readonly worked: boolean }> {
  const limit = AbortSignal.timeout(wait)
  const script = `worked=no; [ ! -d "${agentHostFolder('$HOME', connection)}/profiles" ] || worked=yes
echo "brocrew-server $(cat /proc/sys/kernel/random/boot_id):$(stat -c %d:%i "$HOME") $worked"`
  const looked = await runSsh(host, inSh(script), seams, { signal: limit }).catch((error) => {
    throw limit.aborted ? new Error("The server didn't answer in time.") : error
  })
  const said = /^brocrew-server ([\w-]+:\d+:\d+) (yes|no)$/m.exec(looked.stdout)
  if (!said) throw new Error(lastLineOf(looked.stderr))
  return { server: said[1]!, worked: said[2] === 'yes' }
}
