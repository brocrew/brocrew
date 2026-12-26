import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { claudeServerReadiness, CLAUDE_SERVER_INSTALL } from '../src/claude'

const unixIt = it.skipIf(process.platform === 'win32')
let folder: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'claude-server-'))
})

afterEach(() => rmSync(folder, { recursive: true, force: true }))

const environment = () => ({ PATH: folder, HOME: folder })

/** A stand-in Claude that records each call and answers `auth status` with the given words. */
const standIn = (status: string, statusExit = 0): void =>
  writeFileSync(
    join(folder, 'claude'),
    `#!/bin/sh\nprintf "%s\\n" "$*" >> "$HOME/calls"\ncase "$*" in *"auth status") printf '%s\\n' '${status}'; exit ${statusExit} ;; esac\nprintf "2.1.200 (Claude Code)\\n"\n`,
    { mode: 0o755 },
  )

unixIt('is ready when the account’s PATH Claude runs and says it is signed in', async () => {
  standIn('{"loggedIn": true, "authMethod": "claude.ai"}')
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'ready',
    reason: 'Claude is signed in.',
    version: '2.1.200',
  })
  expect(readFileSync(join(folder, 'calls'), 'utf8')).toBe(
    '--version\n--setting-sources= auth status\n',
  )
  expect(readdirSync(folder).sort()).toEqual(['calls', 'claude'])
})

unixIt(
  'says Claude is not signed in on the server, with the command to sign in there',
  async () => {
    standIn('{"loggedIn": false, "authMethod": "none"}', 1)
    expect(await claudeServerReadiness({ env: environment() })).toEqual({
      state: 'not-signed-in',
      reason: 'Not signed in on the server.',
      command: `${join(folder, 'claude')} auth login`,
      version: '2.1.200',
    })
  },
)

unixIt(
  'does not count a sign-in that stands only in a settings file, as agents never read one',
  async () => {
    // As Claude Code answers for a key in its own settings.json: signed in, unless told to read none.
    writeFileSync(
      join(folder, 'claude'),
      `#!/bin/sh\ncase "$*" in\n"auth status") printf '{"loggedIn": true}\\n' ;;\n"--setting-sources= auth status") printf '{"loggedIn": false}\\n'; exit 1 ;;\n*) printf "2.1.200 (Claude Code)\\n" ;;\nesac\n`,
      { mode: 0o755 },
    )
    expect(await claudeServerReadiness({ env: environment() })).toMatchObject({
      state: 'not-signed-in',
      command: `${join(folder, 'claude')} auth login`,
    })
  },
)

unixIt('stays ready on a key when the account signed in there was refused', async () => {
  standIn('{"loggedIn": true, "authMethod": "api_key"}')
  expect(await claudeServerReadiness({ env: environment() }, true)).toMatchObject({
    state: 'ready',
  })
})

unixIt('gives the sign-in command for an account sign-in that was refused', async () => {
  standIn('{"loggedIn": true, "authMethod": "claude.ai"}')
  expect(await claudeServerReadiness({ env: environment() }, true)).toEqual({
    state: 'not-signed-in',
    reason: 'The sign-in on this server was refused. Sign in again.',
    command: `${join(folder, 'claude')} auth login`,
    version: '2.1.200',
  })
})

unixIt('quotes the sign-in command’s program path for the server’s shell', async () => {
  const spaced = join(folder, 'my tools')
  mkdirSync(spaced)
  writeFileSync(
    join(spaced, 'claude'),
    `#!/bin/sh\ncase "$*" in *"auth status") printf '{"loggedIn": false}\\n' ;; esac\n`,
    { mode: 0o755 },
  )
  expect(await claudeServerReadiness({ env: { PATH: spaced, HOME: folder } })).toMatchObject({
    state: 'not-signed-in',
    command: `'${join(spaced, 'claude')}' auth login`,
  })
})

unixIt('stays ready when the server’s Claude cannot say whether it is signed in', async () => {
  standIn('unknown command auth', 1)
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'ready',
    reason: 'Claude is installed.',
    version: '2.1.200',
  })
})

/** An install that records it ran and, unless told not to, puts a signed-out stand-in Claude on PATH. */
const anInstall = (
  result: { code: number; output: string } = { code: 0, output: '' },
  places = true,
) => {
  const ran: string[] = []
  return {
    ran,
    install: () => {
      ran.push('install')
      if (places) standIn('{"loggedIn": false}')
      return Promise.resolve(result)
    },
  }
}

it('installs with Anthropic’s own public installer, as a person runs it', () => {
  expect(CLAUDE_SERVER_INSTALL).toBe('curl -fsSL https://claude.ai/install.sh | bash')
})

unixIt('waits for each download of the installer as long as it moves', async () => {
  // A stand-in for the server's curl: it answers with an installer that downloads with curl too.
  writeFileSync(
    join(folder, 'new'),
    `#!/bin/sh\n[ "$1" = auth ] && echo '{"loggedIn": true}'\ntrue\n`,
  )
  writeFileSync(
    join(folder, 'curl'),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$HOME/curls"
case "$*" in *install.sh) echo 'curl -fsSL -o "$HOME/claude" https://downloads.example.test/claude' ;;
*) cp "$HOME/new" "$HOME/claude"; chmod 755 "$HOME/claude" ;; esac
`,
    { mode: 0o755 },
  )
  const env = { PATH: `${folder}:/usr/bin:/bin`, HOME: folder }
  expect((await claudeServerReadiness({ env })).state).toBe('ready')
  const patience = '--connect-timeout 30 --speed-limit 1 --speed-time 60'
  expect(readFileSync(join(folder, 'curls'), 'utf8').trim().split('\n')).toEqual([
    `${patience} -fsSL https://claude.ai/install.sh`,
    `${patience} -fsSL -o ${join(folder, 'claude')} https://downloads.example.test/claude`,
  ])
})

unixIt('installs Claude when the server has none, then asks it for its sign-in', async () => {
  const { ran, install } = anInstall()
  expect(await claudeServerReadiness({ env: environment(), install })).toEqual({
    state: 'not-signed-in',
    reason: 'Not signed in on the server.',
    command: `${join(folder, 'claude')} auth login`,
    version: '2.1.200',
  })
  expect(ran).toEqual(['install'])
  expect(readFileSync(join(folder, 'calls'), 'utf8')).toBe(
    '--version\n--setting-sources= auth status\n',
  )
})

unixIt('says why when the install fails, with what the installer printed beside it', async () => {
  const { install } = anInstall(
    { code: 1, output: 'curl: (6) Could not resolve host: claude.ai\n' },
    false,
  )
  expect(await claudeServerReadiness({ env: environment(), install })).toEqual({
    state: 'cannot-connect',
    reason: "The server couldn't download what it needs. Check its internet connection.",
    printed: 'curl: (6) Could not resolve host: claude.ai',
  })
})

unixIt('does not call Claude installed when the install leaves no program that runs', async () => {
  const { install } = anInstall({ code: 0, output: '' }, false)
  expect(await claudeServerReadiness({ env: environment(), install })).toEqual({
    state: 'cannot-connect',
    reason: "Couldn't install Claude on the server.",
  })
})

unixIt('never installs over a Claude the server already has', async () => {
  standIn('{"loggedIn": true}')
  const { ran, install } = anInstall()
  expect(await claudeServerReadiness({ env: environment(), install })).toEqual({
    state: 'ready',
    reason: 'Claude is signed in.',
    version: '2.1.200',
  })
  expect(ran).toEqual([])
})

unixIt('does not call an installed Claude ready when its version command fails', async () => {
  writeFileSync(join(folder, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'cannot-connect',
    reason: "Claude doesn't run on this server.",
  })
  expect(readdirSync(folder)).toEqual(['claude'])
})

unixIt.each([false, true])(
  'ends an overdue version probe (ignores TERM: %s)',
  async (ignoresTerm) => {
    writeFileSync(
      join(folder, 'claude'),
      `#!/bin/sh\n${ignoresTerm ? "trap '' TERM\n" : ''}exec /bin/sleep 1\n`,
      { mode: 0o755 },
    )
    expect(await claudeServerReadiness({ env: environment(), timeoutMs: 20 })).toEqual({
      state: 'cannot-connect',
      reason: "Claude doesn't run on this server.",
    })
  },
)

unixIt(
  'leaves a PATH launcher with no interpreter alone and says Claude could not run',
  async () => {
    writeFileSync(join(folder, 'claude'), '#!/missing-claude-interpreter\n', { mode: 0o755 })
    const { ran, install } = anInstall()
    expect(await claudeServerReadiness({ env: environment(), install })).toEqual({
      state: 'cannot-connect',
      reason: "Claude doesn't run on this server.",
    })
    expect(ran).toEqual([])
  },
)

unixIt.each(['stdout', 'stderr'])('keeps Claude’s own error from %s', async (stream) => {
  writeFileSync(
    join(folder, 'claude'),
    `#!/bin/sh\nprintf 'version could not load\\n' ${stream === 'stderr' ? '>&2' : ''}\nexit 1\n`,
    { mode: 0o755 },
  )
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'cannot-connect',
    reason: "Claude doesn't run on this server.",
    printed: 'version could not load',
  })
})
