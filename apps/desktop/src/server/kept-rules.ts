import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { providerRecord } from '@brobot2/shared'
import type { ServerRulesRequest } from '@brobot2/shared/remote-server'
import {
  accountsOwnFolders,
  projectRuleFiles,
  readKeptRules,
  removeKeptRule,
  type WhereRulesAreKept,
} from '../main/kept-rules'
import type { Operations } from './listen'

/**
 * The rules an *Always allow* kept on this server, for one connection: read, and one removed.
 * `root` is the connection's own folder.
 */
export function serverKeptRules(root: string, env = process.env, home = homedir): Operations {
  const where = ({ provider, folders }: ServerRulesRequest): WhereRulesAreKept => {
    const profiles = join(root, 'profiles')
    return {
      projectFiles: {
        ...providerRecord(() => []),
        [provider]: projectRuleFiles(provider, folders),
      },
      homes: (existsSync(profiles) ? readdirSync(profiles) : []).map((profile) => ({
        provider,
        path: join(profiles, profile, provider),
      })),
      personsOwn: accountsOwnFolders(env, home),
    }
  }
  return {
    keptRules: (args) => {
      const request = args as ServerRulesRequest
      return readKeptRules(where(request))[request.provider]
    },
    removeKeptRule: (args) => {
      const request = args as ServerRulesRequest & { file: string; kept: string }
      return removeKeptRule(where(request), request)
    },
  }
}
