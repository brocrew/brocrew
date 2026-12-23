import { mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type { Provider } from '@brobot2/shared'
import type { StartOptions } from '@brobot2/runtime'
import { agentFoldersOver } from '../main/agent-folders'
import {
  FolderNotThere,
  prepareForTheWire,
  readAfterStart,
  type WirePrepareRequest,
} from '../main/prepare-agent'

/** The portable folder implementation bound to this connection's own server state. */
export function agentHostFolders(root: string, accountHome = homedir()) {
  const profiles = join(root, 'profiles')
  const methods = (profile: string) => join(profiles, profile, 'runbooks')
  const folders = agentFoldersOver({
    root,
    providerHomes: profiles,
    savedMethodsFolder: methods,
    resolveCwd: (_profile, requested) => {
      const asked =
        requested === '~' ? '' : requested?.startsWith('~/') ? requested.slice(2) : requested
      const cwd = resolve(accountHome, asked ?? '')
      try {
        if (statSync(cwd).isDirectory()) return cwd
      } catch {
        /* The start reports the same missing-folder answer. */
      }
      throw new FolderNotThere('That folder isn’t on the server. Pick another.')
    },
    // The app sends its one verified skill catalogue and bodies with prepare.
    shipped: () => {
      throw new Error('The app sent no built-in skills.')
    },
    readTextPack: () => ({ kind: 'none' }),
  })
  const homeOf = (provider: Provider, profile: string) => {
    const home = join(profiles, profile, provider)
    mkdirSync(home, { recursive: true })
    return home
  }
  return {
    prepare: (raw: unknown) => prepareForTheWire(folders, homeOf, raw as WirePrepareRequest),
    afterStart: (provider: Provider, options: StartOptions) => ({
      ...readAfterStart(folders, provider, options.providerHome),
      savedMethods: folders.readSavedMethodsFor?.(
        basename(dirname(options.providerHome)),
        Date.now(),
      ),
    }),
  }
}
