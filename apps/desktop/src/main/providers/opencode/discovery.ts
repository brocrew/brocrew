import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { EMPTY, type Discovery } from '../../adopt/discovery-types'

/**
 * Outside conversations are not imported. A folder holding OpenCode's database says so; a profile's
 * own provider home keeps its database further down, and its conversations are recorded here.
 */
function discover(home: string): Discovery {
  if (!existsSync(home) || !readdirSync(home).some((name) => name.endsWith('.db'))) return EMPTY
  return {
    found: [],
    skipped: [
      {
        provider: 'opencode',
        path: home,
        reason: 'BroCrew doesn’t import OpenCode conversations.',
      },
    ],
  }
}

export const discovery = {
  discover,
  userHome: (env: NodeJS.ProcessEnv, defaultHome: () => string): string =>
    join(env['XDG_DATA_HOME'] || join(defaultHome(), '.local', 'share'), 'opencode'),
}
