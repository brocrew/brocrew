import type { ProviderProgram, ProviderVersion } from '../../../shared/runtime-ipc'
import { standingOf } from '../program-policy'
import { runVersionInItsOwnHome } from '../program-version-run'
import { OPENCODE_SETUP_URL, type OpencodeProgram } from './program'

/** The version this build was tried with, over ACP. */
export const OPENCODE_TESTED = { oldest: '2.4.5', newest: '2.4.5' } as const

const HELP = { label: 'Installing and updating OpenCode', url: OPENCODE_SETUP_URL }

export function opencodeVersionReader(
  program: () => OpencodeProgram,
  printed: (path: string) => Promise<string> = (path) =>
    runVersionInItsOwnHome(path, 'brobot-opencode-version-', () => ({})),
): () => Promise<ProviderVersion> {
  return async () => {
    const facts = { tested: OPENCODE_TESTED, help: HELP, others: [], updatedFrom: null }
    let found: OpencodeProgram
    try {
      found = program()
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error)
      const missing: ProviderProgram = {
        ...facts,
        standing: 'missing',
        from: null,
        path: null,
        version: null,
        update: null,
        said,
      }
      return { version: null, reason: said, program: missing }
    }
    const at = {
      ...facts,
      from: found.from,
      path: found.path,
      update: found.update,
      installerLabel: found.from === 'native-installer' ? 'OpenCode’s installer' : undefined,
    }
    let version: string | null = null
    try {
      version = /(\d+\.\d+\.\d+)/.exec(await printed(found.path))?.[1] ?? null
    } catch (error) {
      console.warn(`could not ask OpenCode its version: ${String(error)}`)
    }
    if (version === null) {
      const said = `OpenCode at ${found.path} did not say which version it is.`
      return {
        version: null,
        reason: said,
        program: { ...at, standing: 'unreadable', version: null, said },
      }
    }
    return {
      version,
      program: {
        ...at,
        standing: standingOf(version, OPENCODE_TESTED),
        version,
        said: `OpenCode ${version}, at ${found.path}. Tested with ${OPENCODE_TESTED.newest}.`,
      },
    }
  }
}
