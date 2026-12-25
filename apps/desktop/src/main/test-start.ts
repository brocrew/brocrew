import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HIDDEN_LAUNCH_SWITCH } from './launch-presentation'

/** Chromium's switch for a keychain of its own in memory, which test starts with a window pass. */
export const MOCK_KEYCHAIN_SWITCH = 'use-mock-keychain'

const APPLES_PROGRAMS = '/usr/bin'

/** Answers every question as macOS's `security` does when the item is not there. */
const FINDS_NOTHING = '#!/bin/sh\nexit 44\n'

/**
 * A test start does not depend on the sign-in of the machine it runs on. On a Mac this app and
 * Claude Code ask for one with `security`, by name, so a test start puts a program of that name that
 * finds nothing just ahead of macOS's own on its PATH, which the programs it starts inherit. A
 * login shell may put macOS's folders first again. A test with a made-up sign-in brings a `security`
 * earlier on its PATH, and that one answers.
 *
 * Called before anything is started. It throws when the program cannot be written, so that a test
 * start never goes on without it.
 */
export function keepATestStartFromTheKeychain(
  app: {
    getPath(name: 'userData'): string
    readonly commandLine: { hasSwitch(name: string): boolean }
  },
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform !== 'darwin') return
  if (![HIDDEN_LAUNCH_SWITCH, MOCK_KEYCHAIN_SWITCH].some((name) => app.commandLine.hasSwitch(name)))
    return
  const folder = join(app.getPath('userData'), 'test-start')
  mkdirSync(folder, { recursive: true })
  const program = join(folder, 'security')
  writeFileSync(program, FINDS_NOTHING)
  chmodSync(program, 0o755)
  const path = (env['PATH'] ?? `${APPLES_PROGRAMS}:/bin`).split(':')
  const apples = path.findIndex((each) => resolve(each) === APPLES_PROGRAMS)
  path.splice(apples === -1 ? path.length : apples, 0, folder)
  env['PATH'] = path.join(':')
}
