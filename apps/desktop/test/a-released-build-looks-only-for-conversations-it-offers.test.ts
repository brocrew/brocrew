import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { discoverUserHomeSessions, userProviderHomes } from '../src/main/adopt/user-homes'

/** Every module here loads as a released build's main process does. */
vi.hoisted(() => Object.assign(globalThis, { __BROCREW_RELEASE_BUILD__: true }))

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'released homes '))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('says nothing of OpenCode conversations on a computer where OpenCode was used', () => {
  const env = {
    CLAUDE_CONFIG_DIR: join(dir, 'claude'),
    CODEX_HOME: join(dir, 'codex'),
    XDG_DATA_HOME: join(dir, 'data'),
  }
  for (const home of [env.CLAUDE_CONFIG_DIR, env.CODEX_HOME, join(env.XDG_DATA_HOME, 'opencode')])
    mkdirSync(home, { recursive: true })
  writeFileSync(join(env.XDG_DATA_HOME, 'opencode', 'opencode.db'), '')

  const homes = userProviderHomes(env)
  expect(homes.map(({ provider }) => provider)).toEqual(['claude', 'codex'])
  expect(discoverUserHomeSessions(homes)).toEqual({ found: [], skipped: [] })
})
