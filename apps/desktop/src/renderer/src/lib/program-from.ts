import type { ProviderVersion } from '../../../shared/runtime-ipc'

type Program = NonNullable<Extract<ProviderVersion, { program?: unknown }>['program']>

/** Where the program that runs was installed from, in words. */
export function programFrom(program: Program): string | null {
  const from = program.from
  if (!from) return null
  return {
    given: 'Given to this launch',
    'development-checkout': 'Development checkout',
    'native-installer': program.installerLabel ?? from,
    homebrew: 'Homebrew',
    winget: 'WinGet',
    npm: 'npm',
    path: 'PATH',
    carried: 'Comes with BroCrew',
  }[from]
}
