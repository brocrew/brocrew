import { changeCodexKeyInHome, createSpawnTransportFactory } from '@brobot2/runtime/codex'
import type { CodexConnectionSeams } from './by-connection'
import type { CodexKeySeam, CodexSavedKey } from './key-login'

export interface CodexConnectionDesktopSeams {
  readonly transportFactory?: typeof createSpawnTransportFactory
  readonly changeKey?: typeof changeCodexKeyInHome
}

/** What the Codex connections take from the app; `command` finds the program at each use. */
export function codexConnectionInputs(
  context: {
    readonly keys: {
      current(provider: 'codex', connectionId?: string): Promise<CodexSavedKey | null>
      status(provider: 'codex'): { readonly set: boolean }
    }
  },
  command: () => string,
  seams: CodexConnectionDesktopSeams = {},
): CodexConnectionSeams {
  const key: CodexKeySeam = {
    current: (connectionId) => context.keys.current('codex', connectionId),
    isSaved: () => context.keys.status('codex').set,
    change: (home) => {
      const transports = (seams.transportFactory ?? createSpawnTransportFactory)(command())
      return (seams.changeKey ?? changeCodexKeyInHome)(transports, home)
    },
  }
  return { home: { key }, auth: { key, command } }
}
