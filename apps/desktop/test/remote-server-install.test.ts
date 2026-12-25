import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  encodeLine,
  LineReader,
  agentHostVersion,
  agentHostFolder,
  serviceName,
  type ServerState,
} from '@brobot2/shared/remote-server'
import { buildAgentHost } from '../../../scripts/build-agent-host.mjs'
import { checkAgentHost, agentHostModels, agentHostFrom } from '../src/main/remote-server/check'
import { installAgentHost, NODE_VERSION, removeAgentHost } from '../src/main/remote-server/install'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ServerLink } from '../src/main/connections/server-link'
import { aDoorOverServers } from './helpers/a-door'
import { deferredRelease, pollUntil } from './helpers/test-timing'

vi.mock('node:child_process', async (importOriginal) => {
  const childProcess = await importOriginal<typeof import('node:child_process')>()
  return { ...childProcess, spawn: vi.fn(childProcess.spawn) }
})

/**
 * The agent host is installed and started over `ssh`. Here the "server" is a folder: a stand-in
 * `ssh` runs the command in it, with the account's home inside, and a stand-in `systemctl` starts
 * the program the unit names. The real ssh, systemd, Node download and Codex run in the container
 * check (apps/desktop/smoke/remote-server-container.smoke.ts).
 */

const CONNECTION = 'c1'
const TARGET = { host: 'build-box', connection: CONNECTION, provider: 'codex' }

let work: string
let program: ReturnType<typeof agentHostFrom>
let server: string
let home: string

const SSH = (root: string) => `#!/bin/sh
while [ "$1" != "--" ]; do shift; done; shift
host="$1"; shift
if [ "$host" = unreachable ]; then
  echo "ssh: Could not resolve hostname unreachable: Name or service not known" >&2; exit 255
fi
if [ "$host" = lan-box ]; then
  echo "ssh: connect to host lan-box port 22: No route to host" >&2; exit 255
fi
[ -f "${root}/noise" ] && echo "Welcome to the server"
echo "$*" >> "${root}/ssh.log"
# The server program is slow to answer while the test holds it.
case "$*" in *bridge*) while [ -f "${root}/hold" ]; do sleep 0.02; done ;; esac
# The link dies under this ssh: it is killed, as a dropped connection kills it.
[ -f "${root}/link-dies" ] && kill -9 $$
# The link dies part-way through the program being copied: the server reads a cut-short stream that
# ends, and runs on, as a server does when the Mac's ssh is killed.
if [ -f "${root}/cut-short" ]; then
  case "$*" in *"server.mjs.XXXXXX"*)
    head -c 4096 > "${root}/partial"
    HOME="${root}/h" PATH="${root}/bin:$PATH" sh -c "$*" < "${root}/partial"; exit ;;
  esac
fi
# What runs on the server runs on after this ssh is killed, as on a real server. Its input is
# handed on through another descriptor: dash gives a background command /dev/null for input first.
exec 3<&0
( HOME="${root}/h" PATH="${root}/bin:$PATH" sh -c "$*"; code=$?; echo "$code $*" >> "${root}/done.log"; exit $code ) <&3 3<&- &
# The test waits for this to end before it removes the folder: it writes in it as it ends.
echo $! >> "${root}/background"
trap 'exit 143' TERM
wait $!
`

/** The server's own \`uname\`: Linux, unless the test names another system or none. */
const UNAME = (root: string) => `#!/bin/sh
if [ "$1" = -s ]; then
  [ -f "${root}/system" ] && { cat "${root}/system"; exit; }
  [ -f "${root}/no-uname" ] && { echo "'uname' is not recognized as an internal or external command," >&2; exit 1; }
  echo Linux; exit
fi
exec /usr/bin/uname "$@"
`

const SYSTEMCTL = (root: string) => `#!/bin/sh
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
/** Stops the program a unit runs, as `systemctl stop` would; true when one was running. */
function stopUnit(unit: string): boolean {
  try {
    process.kill(Number(readFileSync(join(server, `pid-${unit}`), 'utf8')))
    return true
  } catch {
    return false
  }
}
/** Whether a unit's program is running and whether it starts at boot, on the stand-in server. */
function unitOf(connection: string): { running: boolean; enabled: boolean } {
  const unit = serviceName(connection)
  let running = false
  try {
    process.kill(Number(readFileSync(join(server, `pid-${unit}`), 'utf8')), 0)
    running = true
  } catch {
    // none is running
  }
  return { running, enabled: existsSync(join(server, `enabled-${unit}`)) }
}

function aServer(): void {
  server = mkdtempSync(join(tmpdir(), 'r-'))
  home = join(server, 'h')
  mkdirSync(join(server, 'bin'))
  mkdirSync(home)
  writeFileSync(join(server, 'ssh'), SSH(server), { mode: 0o755 })
  writeFileSync(join(server, 'bin', 'systemctl'), SYSTEMCTL(server), { mode: 0o755 })
  writeFileSync(join(server, 'bin', 'uname'), UNAME(server), { mode: 0o755 })
  // Node is already there, so no download.
  const node = join(home, `.brocrew/node/${NODE_VERSION}/bin`)
  mkdirSync(node, { recursive: true })
  symlinkSync(process.execPath, join(node, 'node'))
}

const options = (extra = {}) => ({ ssh: { program: join(server, 'ssh') }, startWait: 3, ...extra })
const say = (name: string, text: string) => writeFileSync(join(server, name), text)
const calls = (file: string, what: string): number =>
  existsSync(join(server, file))
    ? readFileSync(join(server, file), 'utf8')
        .split('\n')
        .filter((line) => line.includes(what)).length
    : 0
/** What an older program still keeps, all asked for; these conversations are not met. */
const takingIn = (...lacking: string[]) => ({
  done: Promise.resolve(),
  lacking: new Set(lacking),
  refused: () => false,
})
const installed = () => readFileSync(join(agentHostFolder(home, CONNECTION), 'server.mjs'))

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), 'rsb-'))
  const out = join(work, 'server.mjs')
  await buildAgentHost({
    entry: join(import.meta.dirname, 'lib/agent-host-entry.ts'),
    out,
  })
  program = agentHostFrom(readFileSync(out))
})
afterAll(() => rmSync(work, { recursive: true, force: true }))

beforeEach(aServer)
const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/**
 * Ends what runs on the stand-in server and waits until none of it does. A check cancelled while
 * its work is on the server leaves that work running, as on a real server, and it writes into the
 * folder as it ends: removing the folder before then fails, because the folder is not empty.
 */
async function stopTheServer(): Promise<void> {
  const background = (): number[] =>
    existsSync(join(server, 'background'))
      ? readFileSync(join(server, 'background'), 'utf8').split('\n').filter(Boolean).map(Number)
      : []
  await pollUntil(
    () => {
      let units = false
      for (const file of readdirSync(server))
        if (file.startsWith('pid-')) {
          stopUnit(file.slice('pid-'.length))
          units = running(Number(readFileSync(join(server, file), 'utf8'))) || units
        }
      return !units && !background().some(running)
    },
    'the stand-in server to end what it runs',
    { intervalMs: 5, timeoutMs: 10_000 },
  )
}
afterEach(async () => {
  await stopTheServer()
  rmSync(server, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')(
  'BroCrew installs the agent host over an ssh connection',
  () => {
    it('checks Claude and reads its models through the same server paths', async () => {
      say('linger', 'yes')
      const target = { ...TARGET, provider: 'claude' }
      expect(await checkAgentHost(target, program, options())).toEqual({
        state: 'ready',
        reason: 'Claude is installed.',
      })
      expect(await agentHostModels(target, options())).toEqual(['claude-stand-in-model'])
      const missing: ServerState = {
        state: 'cannot-connect',
        reason: "Claude isn't installed on the server.",
      }
      say('readiness', JSON.stringify(missing))
      expect(await checkAgentHost(target, program, options())).toEqual(missing)
      expect(calls('systemctl.log', 'restart')).toBe(1)
    })

    it('installs and starts the program on the first check, then reports what it says', async () => {
      say('linger', 'yes')
      expect(await checkAgentHost(TARGET, program, options())).toEqual({
        state: 'ready',
        reason: 'Stand-in is ready.',
      })
      expect(installed().equals(program.bytes)).toBe(true)
      const unit = readFileSync(
        join(home, `.config/systemd/user/${serviceName(CONNECTION)}.service`),
        'utf8',
      )
      expect(unit).toContain(
        `ExecStart=${home}/.brocrew/node/${NODE_VERSION}/bin/node ${agentHostFolder(home, CONNECTION)}/server.mjs serve`,
      )
      expect(unit).toContain('WantedBy=default.target')
      expect(calls('systemctl.log', `--user enable ${serviceName(CONNECTION)}`)).toBe(1)
      expect(calls('systemctl.log', 'restart')).toBe(1)
    })

    it.each([
      ['a Mac', 'system', 'Darwin'],
      ['a server whose shell knows no uname, as Windows', 'no-uname', ''],
    ])('says %s runs no agents, and puts nothing there', async (_server, file, text) => {
      say('linger', 'yes')
      say(file, text)
      expect(await checkAgentHost(TARGET, program, options())).toEqual({
        state: 'cannot-connect',
        reason: 'BroCrew runs on Linux servers only.',
      })
      expect(existsSync(agentHostFolder(home, CONNECTION))).toBe(false)
      expect(calls('systemctl.log', 'restart')).toBe(0)
    })

    it('reads past what a login prints before the program answers', async () => {
      say('linger', 'yes')
      say('noise', '')
      expect((await checkAgentHost(TARGET, program, options())).state).toBe('ready')
    })

    it('ends Check when ssh connects but the program never answers', async () => {
      writeFileSync(join(server, 'ssh'), '#!/bin/sh\nexec sleep 10\n', { mode: 0o755 })
      const timeout = AbortSignal.timeout.bind(AbortSignal)
      const caller = timeout(500)
      const deadline = vi.spyOn(AbortSignal, 'timeout').mockImplementationOnce(() => timeout(25))
      try {
        const answer = await checkAgentHost(TARGET, program, options({ signal: caller }))
        expect(answer.state).toBe('cannot-connect')
        expect(deadline).toHaveBeenCalledWith(30_000)
        expect(caller.aborted).toBe(false)
      } finally {
        deadline.mockRestore()
      }
    })

    it('waits for the readiness answer as long as the server lets its provider install run', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      // Every other question still ends at its 30 s, made 2 s here; the readiness answer, like a
      // provider install on a slow server, takes longer than that.
      say('readiness-wait', '3000')
      const timeout = AbortSignal.timeout.bind(AbortSignal)
      const shorter = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation((ms) => timeout(ms === 30_000 ? 2_000 : ms))
      try {
        expect((await checkAgentHost(TARGET, program, options())).state).toBe('ready')
      } finally {
        shorter.mockRestore()
      }
    })

    it('leaves a program of the same build alone', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      expect((await checkAgentHost(TARGET, program, options())).state).toBe('ready')
      expect(calls('systemctl.log', 'restart')).toBe(1)
    })

    it('installs nothing when the link dies while it asks the program, as a dropped connection does', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      say('link-dies', '')
      const answer = await checkAgentHost(TARGET, program, options())
      expect(answer).toMatchObject({ state: 'cannot-connect', linkFailed: true })
      expect(calls('ssh.log', 'cat > "$new"')).toBe(1)
      expect(calls('systemctl.log', 'restart')).toBe(1)
    })

    it('keeps the program in place when a new one arrives cut short', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      say('cut-short', '')
      const answer = await checkAgentHost(TARGET, newer, options())
      expect(answer.state).toBe('cannot-connect')
      expect(answer.reason).toBe('The connection broke off during the setup. Check again.')
      expect(installed().equals(program.bytes)).toBe(true)
      expect(calls('systemctl.log', 'restart')).toBe(1)
    })

    it('runs one check at a time per connection, so conversations checking at once share one install', async () => {
      say('linger', 'yes')
      const [first, second] = await Promise.all([
        checkAgentHost(TARGET, program, options()),
        checkAgentHost(TARGET, program, options()),
      ])
      expect([first.state, second.state]).toEqual(['ready', 'ready'])
      expect(calls('ssh.log', 'cat > "$new"')).toBe(1)
      expect(calls('systemctl.log', 'restart')).toBe(1)
    })

    it.each(['first', 'second'] as const)(
      'lets the %s of two checks at once be cancelled without cancelling the other',
      async (cancelled) => {
        say('linger', 'yes')
        const stop = new AbortController()
        const first = checkAgentHost(
          TARGET,
          program,
          options(cancelled === 'first' ? { signal: stop.signal } : {}),
        )
        const second = checkAgentHost(
          TARGET,
          program,
          options(cancelled === 'second' ? { signal: stop.signal } : {}),
        )
        stop.abort(new Error('closed by the person'))
        const [gone, kept] = cancelled === 'first' ? [first, second] : [second, first]
        await expect(gone).rejects.toThrow('closed by the person')
        expect((await kept).state).toBe('ready')
        expect(calls('ssh.log', 'cat > "$new"')).toBe(1)
      },
    )

    it('starts no check for a caller already cancelled', async () => {
      const launch = vi.mocked(spawn)
      launch.mockClear()
      const stop = new AbortController()
      const reason = new Error('closed by the person')
      stop.abort(reason)
      const result = await checkAgentHost(TARGET, program, options({ signal: stop.signal })).catch(
        (failure: unknown) => failure,
      )
      expect(launch).not.toHaveBeenCalled()
      expect(result).toBe(reason)
    })

    it('checks afresh when asked just after every waiting caller cancelled the check', async () => {
      say('linger', 'yes')
      const stop = new AbortController()
      const gone = checkAgentHost(TARGET, program, options({ signal: stop.signal }))
      stop.abort(new Error('closed by the person'))
      const fresh = checkAgentHost(TARGET, program, options())
      await expect(gone).rejects.toThrow('closed by the person')
      expect((await fresh).state).toBe('ready')
    })

    /** The app's door over connections on the stand-in server, which a test removes from. */
    function aDoorOnTheBox(
      first: readonly [string, Provider][],
      /** What a removal waits for: before the app has put the connection away, and on the server. */
      waits: { readonly inTheApp?: Promise<void>; readonly onTheServer?: Promise<void> } = {},
    ) {
      const onTheBox = (id: string, provider: Provider): ProviderConnection => ({
        id,
        provider,
        name: id,
        authMethod: 'sign-in',
        credentialSource: 'provider-sign-in',
        sshHost: 'build-box',
        enabled: true,
      })
      const records = first.map(([id, provider]) => onTheBox(id, provider))
      const link: ServerLink = {
        check: (of, signal) => checkAgentHost(of, program, options({ signal })),
        models: (of, signal) => agentHostModels(of, options({ signal })),
        remove: async (of) => {
          await waits.onTheServer
          await removeAgentHost(of.host, of.connection, options().ssh)
        },
        runtime: () => {
          throw new Error('No turn runs in this test')
        },
      }
      const gone: ProviderConnection[] = []
      const door = aDoorOverServers(
        link,
        records,
        undefined,
        {
          remove: async (id) => {
            await waits.inTheApp
            gone.push(
              ...records.splice(
                records.findIndex((one) => one.id === id),
                1,
              ),
            )
          },
        },
        (provider, id) => gone.find((one) => one.provider === provider && one.id === id),
      )
      return { door, add: (id: string, provider: Provider) => records.push(onTheBox(id, provider)) }
    }
    const setUpsDone = () => calls('done.log', 'server.mjs.XXXXXX')
    /** A removal clears the server behind it: waits until the service is off and gone. */
    const takenOff = () =>
      vi.waitFor(
        () => {
          expect(unitOf(CONNECTION)).toEqual({ running: false, enabled: false })
          expect(
            existsSync(join(home, `.config/systemd/user/${serviceName(CONNECTION)}.service`)),
          ).toBe(false)
        },
        { timeout: 10_000 },
      )

    it('never installs or starts a removed connection again, though another is added on its server at once', async () => {
      say('linger', 'yes')
      const { door, add } = aDoorOnTheBox([[CONNECTION, 'claude']])
      expect((await door.ownStanding(CONNECTION))?.offered).toBe(true)
      const enabled = `--user enable ${serviceName(CONNECTION)}`
      expect(calls('systemctl.log', enabled)).toBe(1)

      // Providers asks the server again, and the server is slow to answer.
      say('hold', '')
      const asked = calls('ssh.log', 'bridge')
      const late = door.ownStanding(CONNECTION)
      await vi.waitFor(() => expect(calls('ssh.log', 'bridge')).toBe(asked + 1))
      await door.connections.remove(CONNECTION, 'claude')
      await takenOff()
      // Codex is added on the same server at once.
      add('c2', 'codex')
      const added = door.ownStanding('c2')
      rmSync(join(server, 'hold'))
      await late

      expect((await added)?.offered).toBe(true)
      expect(calls('systemctl.log', `--user enable ${serviceName('c2')}`)).toBe(1)
      expect(calls('systemctl.log', enabled)).toBe(1)
      expect(unitOf(CONNECTION)).toEqual({ running: false, enabled: false })
      expect(unitOf('c2')).toEqual({ running: true, enabled: true })
    })

    it('asks nothing of a server for a connection removed there', async () => {
      say('linger', 'yes')
      const { door } = aDoorOnTheBox([[CONNECTION, 'claude']])
      expect((await door.ownStanding(CONNECTION))?.offered).toBe(true)
      await door.connections.remove(CONNECTION, 'claude')
      expect(door.lastServerStanding(CONNECTION)).toBeUndefined()
      // The clean-up's own ssh is done before the calls are counted.
      await takenOff()

      const asked = calls('ssh.log', '')
      expect(await door.ownStanding(CONNECTION)).toMatchObject({
        offered: false,
        auth: { state: 'unknown', reason: 'This connection was removed.' },
      })
      expect(calls('ssh.log', '')).toBe(asked)
    })

    it.each(['still there', 'deleted meanwhile'] as const)(
      'sets a removed connection up again once it is added again, with its folder %s',
      async (folder) => {
        say('linger', 'yes')
        const { door, add } = aDoorOnTheBox([[CONNECTION, 'claude']])
        expect((await door.ownStanding(CONNECTION))?.offered).toBe(true)
        const memory = join(agentHostFolder(home, CONNECTION), 'profiles/brobot/claude/memory')
        mkdirSync(memory, { recursive: true })
        writeFileSync(join(memory, 'MEMORY.md'), '- A fictional fact\n')
        await door.connections.remove(CONNECTION, 'claude')
        await takenOff()
        if (folder === 'deleted meanwhile')
          rmSync(agentHostFolder(home, CONNECTION), { recursive: true })

        add(CONNECTION, 'claude')
        expect(await door.ownStanding(CONNECTION)).toMatchObject({
          offered: true,
          auth: { state: 'usable' },
        })
        expect(unitOf(CONNECTION)).toEqual({ running: true, enabled: true })
        expect(existsSync(join(memory, 'MEMORY.md'))).toBe(folder === 'still there')
        // It stays set up: nothing of the removal is left to undo it later.
        const enabled = calls('systemctl.log', `--user enable ${serviceName(CONNECTION)}`)
        expect((await door.ownStanding(CONNECTION))?.offered).toBe(true)
        expect(calls('systemctl.log', `--user enable ${serviceName(CONNECTION)}`)).toBe(enabled)
      },
    )

    it('does not set a removed connection up again for a check asked while the app was putting it away', async () => {
      say('linger', 'yes')
      const slow = deferredRelease()
      const { door } = aDoorOnTheBox([[CONNECTION, 'claude']], { inTheApp: slow.promise })
      expect((await door.ownStanding(CONNECTION))?.offered).toBe(true)
      const removed = door.connections.remove(CONNECTION, 'claude')
      // Its ssh is slow: it asks the server only once the removal has ended there.
      say('hold', '')
      const asked = calls('ssh.log', 'bridge')
      const late = door.ownStanding(CONNECTION)
      await vi.waitFor(() => expect(calls('ssh.log', 'bridge')).toBe(asked + 1))
      slow.release()
      await removed
      rmSync(join(server, 'hold'))
      expect((await late)?.offered).toBe(false)
      await takenOff()
      expect(existsSync(join(agentHostFolder(home, CONNECTION), 'removed'))).toBe(true)
    })

    it('lets a connection go while its server is cleared, and sets it up after that when added again', async () => {
      say('linger', 'yes')
      const slow = deferredRelease()
      const { door, add } = aDoorOnTheBox([[CONNECTION, 'claude']], { onTheServer: slow.promise })
      expect((await door.ownStanding(CONNECTION))?.offered).toBe(true)
      say('hold', '')
      const running = calls('ssh.log', 'bridge')
      const late = door.ownStanding(CONNECTION)
      await vi.waitFor(() => expect(calls('ssh.log', 'bridge')).toBe(running + 1))

      await door.connections.remove(CONNECTION, 'claude')
      expect(unitOf(CONNECTION)).toEqual({ running: true, enabled: true })
      expect((await late)?.auth).toMatchObject({ reason: 'This connection was removed.' })
      expect(door.lastServerStanding(CONNECTION)).toBeUndefined()
      rmSync(join(server, 'hold'))
      add(CONNECTION, 'claude')
      const asked = calls('ssh.log', '')
      const standing = door.ownStanding(CONNECTION)
      // Asked now, it would answer ready and then be stopped by the removal.
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(calls('ssh.log', '')).toBe(asked)
      slow.release()
      expect((await standing)?.offered).toBe(true)
      expect(unitOf(CONNECTION)).toEqual({ running: true, enabled: true })
    })

    it.each(['runs to its end', 'is ended by its ssh being gone'] as const)(
      'leaves nothing of a connection removed while its first setup runs on the server, which %s, and no other service is touched',
      async (setUp) => {
        say('linger', 'yes')
        const { door } = aDoorOnTheBox([
          ['c2', 'codex'],
          [CONNECTION, 'claude'],
        ])
        expect((await door.ownStanding('c2'))?.offered).toBe(true)
        // The first setup is under way on the server when the connection is removed.
        say('hold-enable', '')
        if (setUp === 'is ended by its ssh being gone') say('enable-dies', '')
        const first = door.ownStanding(CONNECTION)
        await vi.waitFor(() =>
          expect(calls('systemctl.log', `--user enable ${serviceName(CONNECTION)}`)).toBe(1),
        )
        const before = setUpsDone()
        await door.connections.remove(CONNECTION, 'claude')
        await first
        rmSync(join(server, 'hold-enable'))
        await vi.waitFor(() => expect(setUpsDone()).toBe(before + 1), { timeout: 10_000 })

        await takenOff()
        expect(unitOf('c2')).toEqual({ running: true, enabled: true })
        expect(calls('systemctl.log', `disable --now ${serviceName('c2')}`)).toBe(0)
      },
    )

    it('restarts nothing when the same program is installed again on a running service', async () => {
      // As a copy still running on the server after its ssh was cut, behind a later install.
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      await installAgentHost('build-box', CONNECTION, program.bytes, {
        program: join(server, 'ssh'),
      })
      expect(calls('systemctl.log', 'restart')).toBe(1)
      expect(installed().equals(program.bytes)).toBe(true)
    })

    it('replaces an older program when no turn is running', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      expect((await checkAgentHost(TARGET, newer, options())).state).toBe('ready')
      expect(installed().equals(newer.bytes)).toBe(true)
      expect(calls('systemctl.log', 'restart')).toBe(2)
    })

    it('has the answers of an older program taken in while it still runs, and of none other', async () => {
      say('linger', 'yes')
      const beforeReplacing = vi.fn(() => {
        expect(installed().equals(program.bytes)).toBe(true)
        expect(calls('systemctl.log', 'restart')).toBe(1)
        return takingIn()
      })
      await checkAgentHost(TARGET, program, options({ beforeReplacing }))
      await checkAgentHost(TARGET, program, options({ beforeReplacing }))
      expect(beforeReplacing).not.toHaveBeenCalled()
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      expect((await checkAgentHost(TARGET, newer, options({ beforeReplacing }))).state).toBe(
        'ready',
      )
      expect(beforeReplacing).toHaveBeenCalledOnce()
      expect(installed().equals(newer.bytes)).toBe(true)
    })

    it('leaves an older program that still has something for a conversation, and uses it meanwhile', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      const check = (...lacking: string[]) =>
        checkAgentHost(TARGET, newer, options({ beforeReplacing: () => takingIn(...lacking) }))
      expect((await check('fictional-conversation')).state).toBe('ready')
      expect(installed().equals(program.bytes)).toBe(true)
      expect(calls('systemctl.log', 'restart')).toBe(1)
      expect((await check()).state).toBe('ready')
      expect(installed().equals(newer.bytes)).toBe(true)
    })

    it('does not replace an older program that has something left when it does not answer just then', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      const beforeReplacing = () => {
        rmSync(join(agentHostFolder(home, CONNECTION), 'server.sock'))
        return takingIn('fictional-conversation')
      }
      await checkAgentHost(TARGET, newer, options({ beforeReplacing }))
      expect(installed().equals(program.bytes)).toBe(true)
    })

    it('leaves an older program that began a turn while its answers were taken in', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      const beforeReplacing = () => {
        say('running', '1')
        return takingIn()
      }
      expect((await checkAgentHost(TARGET, newer, options({ beforeReplacing }))).state).toBe(
        'ready',
      )
      expect(installed().equals(program.bytes)).toBe(true)
    })

    it('leaves an older program that is running a turn, and uses it meanwhile', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      say('running', '1')
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      expect((await checkAgentHost(TARGET, newer, options())).state).toBe('ready')
      expect(installed().equals(program.bytes)).toBe(true)
      expect(calls('systemctl.log', 'restart')).toBe(1)
    })

    it('leaves an older program whose turn began while the new one was on its way', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      // The server is asked for its system after the app was told that no turn runs.
      const begins = `#!/bin/sh\necho 1 > "${server}/running"\necho Linux\n`
      writeFileSync(join(server, 'bin', 'uname'), begins, { mode: 0o755 })
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      expect((await checkAgentHost(TARGET, newer, options())).state).toBe('ready')
      expect(installed().equals(program.bytes)).toBe(true)
      expect(calls('systemctl.log', 'restart')).toBe(1)
      const left = readdirSync(agentHostFolder(home, CONNECTION))
      expect(left.filter((file) => file.startsWith('server.mjs.'))).toEqual([])
      // Once the turn is over, the next check replaces it.
      writeFileSync(join(server, 'bin', 'uname'), UNAME(server), { mode: 0o755 })
      say('running', '0')
      expect((await checkAgentHost(TARGET, newer, options())).state).toBe('ready')
      expect(installed().equals(newer.bytes)).toBe(true)
    })

    it('replaces an older program that does not say how many turns it runs', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      say('running', 'no number')
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      expect((await checkAgentHost(TARGET, newer, options())).state).toBe('ready')
      expect(installed().equals(newer.bytes)).toBe(true)
    })

    it('replaces an older program that no longer runs, though its socket is still there', async () => {
      say('linger', 'yes')
      await checkAgentHost(TARGET, program, options())
      stopUnit(serviceName(CONNECTION))
      const socket = join(agentHostFolder(home, CONNECTION), 'server.sock')
      await pollUntil(() => !unitOf(CONNECTION).running, 'the older program to end')
      expect(existsSync(socket)).toBe(true)
      const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
      expect((await checkAgentHost(TARGET, newer, options())).state).toBe('ready')
      expect(installed().equals(newer.bytes)).toBe(true)
    })

    it('asks for the admin command when the service would stop at logout', async () => {
      const answer = await checkAgentHost(TARGET, program, options())
      expect(answer.state).toBe('needs-admin')
      expect(answer.reason).toBe('The server needs one admin command.')
      expect(answer.command).toBe(
        `ssh -t build-box 'sudo loginctl enable-linger ${userInfo().username}'`,
      )
    })

    it('offers the admin steps as one line that, pasted on the Mac, runs each of them on the server', async () => {
      say('linger', 'yes')
      const command =
        "sudo loginctl enable-linger fern && printf '%s\\n' 'abi <abi/4.0>,' '  userns,' | sudo tee /etc/x >/dev/null && sudo reload x"
      say(
        'readiness',
        JSON.stringify({
          state: 'needs-admin',
          reason: 'The server needs one admin command.',
          command,
        }),
      )
      const answer = await checkAgentHost({ ...TARGET, host: 'you@build-box' }, program, options())
      expect(answer.state).toBe('needs-admin')
      // A stand-in sudo that writes down what it was asked and what it was given to write.
      const stand = join(server, 'stand')
      mkdirSync(stand)
      writeFileSync(
        join(stand, 'sudo'),
        '#!/bin/sh\necho "$*" >> "$LOG"\n[ "$1" = tee ] && cat > "$LOG.written"\nexit 0\n',
        { mode: 0o755 },
      )
      const ssh = 'ssh() { printf "%s|" "$2" >> "$LOG"; sh -c "$3"; }'
      const pasted = spawnSync('sh', ['-c', `${ssh}; ${answer.command}`], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${stand}:${process.env['PATH']}`,
          LOG: join(server, 'sudo.log'),
        },
      })
      expect(pasted.status).toBe(0)
      expect(readFileSync(join(server, 'sudo.log'), 'utf8')).toBe(
        'you@build-box|loginctl enable-linger fern\ntee /etc/x\nreload x\n',
      )
      expect(readFileSync(join(server, 'sudo.log.written'), 'utf8')).toBe(
        'abi <abi/4.0>,\n  userns,\n',
      )
    })

    it('passes on what the provider says on the server, such as not signed in', async () => {
      say('linger', 'yes')
      const said: ServerState = { state: 'not-signed-in', reason: 'Codex is not signed in.' }
      say('readiness', JSON.stringify(said))
      expect(await checkAgentHost(TARGET, program, options())).toEqual(said)
    })

    it('offers a sign-in the person pastes in Terminal: over ssh -t, whatever the server command holds', async () => {
      say('linger', 'yes')
      const command = `printf %s "it's $HOME"`
      say(
        'readiness',
        JSON.stringify({ state: 'not-signed-in', reason: 'Not signed in on the server.', command }),
      )
      const answer = await checkAgentHost({ ...TARGET, host: 'build$team' }, program, options())
      expect(answer).toMatchObject({
        state: 'not-signed-in',
        reason: 'Not signed in on the server.',
      })
      // Pasted into a shell whose ssh gets the destination and the command exactly as written.
      const ssh = 'ssh() { printf "%s|" "$2"; HOME=/far sh -c "$3"; }'
      const pasted = spawnSync('sh', ['-c', `${ssh}; ${answer.command}`], { encoding: 'utf8' })
      expect(pasted.status).toBe(0)
      expect(pasted.stdout).toBe("build$team|it's /far")
    })

    it('quotes the line for Windows with double quotes, which cmd.exe and PowerShell both take', async () => {
      say('linger', 'yes')
      const command = "sudo loginctl enable-linger fern && printf '%s' ok | sudo tee /etc/x"
      say(
        'readiness',
        JSON.stringify({
          state: 'needs-admin',
          reason: 'The server needs one admin command.',
          command,
        }),
      )
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
      try {
        const answer = await checkAgentHost(TARGET, program, options())
        expect(answer.command).toBe(`ssh -t build-box "${command}"`)
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
    })

    it("gives ssh's own error and the command to try when the server cannot be reached", async () => {
      expect(await checkAgentHost({ ...TARGET, host: 'unreachable' }, program, options())).toEqual({
        state: 'cannot-connect',
        reason: 'ssh: Could not resolve hostname unreachable: Name or service not known',
        command: 'ssh unreachable',
        linkFailed: true,
      })
    })

    it("names macOS's Local Network switch when ssh finds no route on a Mac", async () => {
      const platform = process.platform
      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      try {
        const answer = await checkAgentHost({ ...TARGET, host: 'lan-box' }, program, options())
        expect(answer).toMatchObject({ state: 'cannot-connect', command: 'ssh lan-box' })
        expect(answer.reason).toBe('ssh: connect to host lan-box port 22: No route to host')
        expect(answer.hint).toBe(
          'If Terminal connects, allow BroCrew in Privacy & Security → Local Network (macOS 15+).',
        )
      } finally {
        Object.defineProperty(process, 'platform', { value: platform, configurable: true })
      }
    })

    it('says why the install failed', async () => {
      rmSync(join(home, '.brocrew'), { recursive: true })
      writeFileSync(
        join(server, 'bin', 'curl'),
        `#!/bin/sh
printf '%s\\n' "$@" > "${server}/curl.log"
echo "curl: (6) Could not resolve host: nodejs.org" >&2
exit 6
`,
      )
      chmodSync(join(server, 'bin', 'curl'), 0o755)
      const answer = await checkAgentHost(TARGET, program, options())
      expect(answer.state).toBe('cannot-connect')
      expect(answer.reason).toBe(
        "The server couldn't download what it needs. Check its internet connection.",
      )
      expect(answer.printed).toContain('curl: (6) Could not resolve host: nodejs.org')
      expect(readdirSync(join(home, '.brocrew/node')), 'a failed try leaves nothing').toEqual([])
      const args = readFileSync(join(server, 'curl.log'), 'utf8').trim().split('\n')
      // As long as it moves: no limit on the whole of it.
      expect(args.join(' ')).toContain('--connect-timeout 30 --speed-limit 1 --speed-time 60')
      expect(args).not.toContain('--max-time')
      expect(answer.command).toBeUndefined()
    })

    it('says so when the program was installed and did not start', async () => {
      say('no-start', '')
      const answer = await checkAgentHost(TARGET, program, options({ startWait: 1 }))
      expect(answer.state).toBe('cannot-connect')
      expect(answer.reason).toBe("BroCrew's program didn't start on the server. Check again.")
    })

    it('says so when the server cannot run the program it downloaded, and leaves nothing of it', async () => {
      rmSync(join(home, '.brocrew'), { recursive: true })
      const says = 'node: /lib64/libc.so.6: version `GLIBC_2.28 not found'
      // The download holds a node this Linux cannot run.
      const made = join(server, 'made')
      mkdirSync(join(made, 'node/bin'), { recursive: true })
      writeFileSync(join(made, 'node/bin/node'), `#!/bin/sh\necho '${says}' >&2\nexit 1\n`)
      chmodSync(join(made, 'node/bin/node'), 0o755)
      expect(spawnSync('tar', ['-czf', join(made, 'node.tgz'), '-C', made, 'node']).status).toBe(0)
      writeFileSync(
        join(server, 'bin', 'curl'),
        `#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done\ncp "${made}/node.tgz" "$2"\n`,
      )
      chmodSync(join(server, 'bin', 'curl'), 0o755)
      expect(await checkAgentHost(TARGET, program, options())).toEqual({
        state: 'cannot-connect',
        reason: "BroCrew doesn't run on this server's Linux.",
        printed: says,
      })
      expect(readdirSync(join(home, '.brocrew/node'))).toEqual([])
    })

    it('ends a download the removed connection began, and no other', async () => {
      rmSync(join(home, '.brocrew'), { recursive: true })
      // The download goes on for as long as its half-written file is there. Ended, the shell's
      // word about it meets the Mac's ssh gone, which ends a shell that does not catch it.
      writeFileSync(
        join(server, 'bin', 'curl'),
        `#!/bin/sh\ntrap 'kill -PIPE $PPID; exit 143' TERM\nwhile [ "$1" != -o ]; do shift; done\n: > "$2"\nwhile [ -f "$2" ]; do sleep 0.02; done\nexit 6\n`,
      )
      chmodSync(join(server, 'bin', 'curl'), 0o755)
      const downloads = () => readdirSync(join(home, '.brocrew/node')).sort()
      const removed = checkAgentHost(TARGET, program, options())
      const other = checkAgentHost({ ...TARGET, connection: 'c2' }, program, options())
      // Both are writing: curl runs, not only its folder is there.
      const writing = () =>
        downloads().filter((one) => existsSync(join(home, '.brocrew/node', one, 'node.tgz')))
      await vi.waitFor(() => expect(writing()).toHaveLength(2), { timeout: 10_000 })

      await removeAgentHost(TARGET.host, CONNECTION, options().ssh)
      expect((await removed).state).toBe('cannot-connect')
      expect(downloads()).toEqual([expect.stringContaining('.download.c2.')])

      rmSync(join(home, '.brocrew/node', downloads()[0]!, 'node.tgz'))
      await other
    })

    it("never touches the account's Codex folder", async () => {
      say('linger', 'yes')
      mkdirSync(join(home, '.codex'))
      writeFileSync(join(home, '.codex/auth.json'), '{"theirs":true}')
      await checkAgentHost(TARGET, program, options())
      expect(readdirSync(join(home, '.codex'))).toEqual(['auth.json'])
      expect(readFileSync(join(home, '.codex/auth.json'), 'utf8')).toBe('{"theirs":true}')
    })

    it('reads the server model list from the program, and installs nothing to do it', async () => {
      say('linger', 'yes')
      await expect(agentHostModels(TARGET, options())).rejects.toThrow(
        /^The agent host did not answer:/,
      )
      expect(existsSync(join(home, '.brocrew/c'))).toBe(false)
      await checkAgentHost(TARGET, program, options())
      expect(await agentHostModels(TARGET, options())).toEqual(['stand-in-model'])
      await expect(agentHostModels({ ...TARGET, provider: 'nobody' }, options())).rejects.toThrow(
        Error,
      )
    })
  },
)

describe.skipIf(process.platform === 'win32')(
  'the agent host as built from the real source',
  () => {
    it('serves and answers its status through the bridge, as the build it is', async () => {
      const out = join(work, 'real.mjs')
      await buildAgentHost({ out })
      const bytes = readFileSync(out)
      const folder = mkdtempSync(join(tmpdir(), 'rsr-'))
      const own = join(folder, 'real.mjs')
      writeFileSync(own, bytes)
      const env = { ...process.env, HOME: folder }
      const serving = spawn(process.execPath, [own, 'serve'], { env, stdio: 'ignore' })
      try {
        for (let waited = 0; !existsSync(join(folder, 'server.sock')); waited += 1) {
          if (waited > 100) throw new Error('the program did not start')
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        const bridge = spawn(process.execPath, [own, 'bridge'], { env })
        const reader = new LineReader()
        const line = new Promise<string>((resolve) =>
          bridge.stdout.on('data', (chunk) => {
            const [first] = reader.push(chunk.toString())
            if (first !== undefined) resolve(first)
          }),
        )
        bridge.stdin.write(encodeLine({ id: 1, op: 'status' }))
        expect(JSON.parse(await line)).toEqual({
          id: 1,
          ok: true,
          value: { version: agentHostVersion(bytes), running: 0 },
        })
        bridge.stdin.end()
      } finally {
        serving.kill()
        rmSync(folder, { recursive: true, force: true })
      }
    })
  },
)
