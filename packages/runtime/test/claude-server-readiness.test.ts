import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

unixIt('is ready when the account’s PATH Claude runs, without checking its sign-in', async () => {
  writeFileSync(
    join(folder, 'claude'),
    '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/arguments"\nprintf "stand-in Claude\\n"\n',
    { mode: 0o755 },
  )
  expect(await claudeServerReadiness({ env: environment() })).toEqual({
    state: 'ready',
    reason: 'Claude is installed.',
  })
  expect(readFileSync(join(folder, 'arguments'), 'utf8')).toBe('--version\n')
  expect(readdirSync(folder).sort()).toEqual(['arguments', 'claude'])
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
