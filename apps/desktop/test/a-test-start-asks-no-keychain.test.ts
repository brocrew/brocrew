import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { machineLoginHeld } from '../src/main/connections/claude/subscription'
import { HIDDEN_LAUNCH_SWITCH } from '../src/main/launch-presentation'
import { keepATestStartFromTheKeychain, MOCK_KEYCHAIN_SWITCH } from '../src/main/test-start'

/**
 * On a Mac, this app and Claude Code ask for the sign-in with macOS's `security`, by name. A test
 * start is answered that there is none; a person's start is left exactly as it was.
 */

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'a-test-start-'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const startedWith = (...switches: string[]) => ({
  getPath: () => join(root, 'data'),
  commandLine: { hasSwitch: (name: string) => switches.includes(name) },
})

const FINDERS_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

/** Who answers when a program asks for `security` by name, as the app and Claude Code do. */
const asked = (env: NodeJS.ProcessEnv) =>
  spawnSync('security', ['find-generic-password', '-s', 'A made-up entry', '-w'], {
    env,
    encoding: 'utf8',
  })

describe.skipIf(process.platform === 'win32')('a test start on a Mac', () => {
  it.each([HIDDEN_LAUNCH_SWITCH, MOCK_KEYCHAIN_SWITCH])(
    'with --%s, asking for a sign-in finds none',
    (given) => {
      const env: NodeJS.ProcessEnv = { PATH: `/opt/made-up/bin:${FINDERS_PATH}` }
      keepATestStartFromTheKeychain(startedWith(given), env, 'darwin')
      expect(env['PATH']).toBe(
        `/opt/made-up/bin:${join(root, 'data', 'test-start')}:${FINDERS_PATH}`,
      )
      expect(asked(env)).toMatchObject({ status: 44, stdout: '' })
    },
  )

  it('a made-up sign-in the test brought along still answers', () => {
    const own = join(root, 'security')
    writeFileSync(own, '#!/bin/sh\necho made-up\n')
    chmodSync(own, 0o755)
    const env: NodeJS.ProcessEnv = { PATH: `${root}${delimiter}${FINDERS_PATH}` }
    keepATestStartFromTheKeychain(startedWith(MOCK_KEYCHAIN_SWITCH), env, 'darwin')
    expect(asked(env)).toMatchObject({ status: 0, stdout: 'made-up\n' })
  })

  it.each(['/usr/bin/:/bin', '/bin', undefined])('it holds with PATH %s', (path) => {
    const env: NodeJS.ProcessEnv = path === undefined ? {} : { PATH: path }
    keepATestStartFromTheKeychain(startedWith(HIDDEN_LAUNCH_SWITCH), env, 'darwin')
    expect(asked(env).status).toBe(44)
  })
})

describe.skipIf(process.platform === 'win32')('whether a sign-in is there at all', () => {
  it.each([
    [0, true],
    [44, false],
  ])('is answered by the same program: exit %i, held %s', (exit, held) => {
    writeFileSync(join(root, 'security'), `#!/bin/sh\nexit ${String(exit)}\n`)
    chmodSync(join(root, 'security'), 0o755)
    vi.stubEnv('PATH', `${root}${delimiter}${FINDERS_PATH}`)
    expect(machineLoginHeld('darwin')).toBe(held)
  })
})

describe('everybody else', () => {
  it('a person’s start is left as it was', () => {
    const env = { PATH: FINDERS_PATH }
    keepATestStartFromTheKeychain(startedWith('user-data-dir'), env, 'darwin')
    expect(env).toEqual({ PATH: FINDERS_PATH })
  })

  it.each(['linux', 'win32'] as const)('%s has no keychain program to stand in for', (platform) => {
    const env = { PATH: FINDERS_PATH }
    keepATestStartFromTheKeychain(startedWith(HIDDEN_LAUNCH_SWITCH), env, platform)
    expect(env).toEqual({ PATH: FINDERS_PATH })
  })

  it('the app does it once its data folder is known, before it starts anything', () => {
    const index = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    const at = index.indexOf('  keepATestStartFromTheKeychain(app)\n')
    expect(at).toBeGreaterThan(index.indexOf('pinTheDataFolder(app, '))
    expect(at).toBeLessThan(index.indexOf('const pluginController = '))
  })
})
