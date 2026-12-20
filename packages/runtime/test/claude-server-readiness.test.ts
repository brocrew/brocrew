import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { claudeServerReadiness } from '../src/claude'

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
    `#!/bin/sh\nprintf "%s\\n" "$*" >> "$HOME/calls"\nif [ "$1" = auth ]; then printf '%s\\n' '${status}'; exit ${statusExit}; fi\nprintf "stand-in Claude\\n"\n`,
    { mode: 0o755 },
  )

unixIt('is ready when the account’s PATH Claude runs and says it is signed in', async () => {
  standIn('{"loggedIn": true, "authMethod": "claude.ai"}')
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'ready',
    reason: 'Claude is signed in.',
  })
  expect(readFileSync(join(folder, 'calls'), 'utf8')).toBe('--version\nauth status\n')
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
    })
  },
)

unixIt('quotes the sign-in command’s program path for the server’s shell', async () => {
  const spaced = join(folder, 'my tools')
  mkdirSync(spaced)
  writeFileSync(
    join(spaced, 'claude'),
    `#!/bin/sh\nif [ "$1" = auth ]; then printf '{"loggedIn": false}\\n'; fi\n`,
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
  })
})

unixIt(
  'says Claude is unavailable when it is absent from PATH, without installing it',
  async () => {
    expect(await claudeServerReadiness({ env: environment() })).toEqual({
      state: 'cannot-connect',
      reason:
        "Claude isn't available on the server. Install Claude Code on the server, then Check again.",
    })
    expect(readdirSync(folder)).toEqual([])
  },
)

unixIt('does not call an installed Claude ready when its version command fails', async () => {
  writeFileSync(join(folder, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'cannot-connect',
    reason: 'Claude could not run on the server.',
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
      reason: 'Claude could not run on the server.',
    })
  },
)

unixIt('says unavailable when the PATH launcher has no interpreter', async () => {
  writeFileSync(join(folder, 'claude'), '#!/missing-claude-interpreter\n', { mode: 0o755 })
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'cannot-connect',
    reason:
      "Claude isn't available on the server. Install Claude Code on the server, then Check again.",
  })
})

unixIt.each(['stdout', 'stderr'])('keeps Claude’s own error from %s', async (stream) => {
  writeFileSync(
    join(folder, 'claude'),
    `#!/bin/sh\nprintf 'version could not load\\n' ${stream === 'stderr' ? '>&2' : ''}\nexit 1\n`,
    { mode: 0o755 },
  )
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'cannot-connect',
    reason: 'Claude could not run on the server: version could not load',
  })
})
