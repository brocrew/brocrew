import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { ProviderProgramFrom, ProviderProgramUpdate } from '../../../shared/runtime-ipc'
import { realPathSaid, runsHere } from '../program-version-run'
import { unixCandidates } from '../unix-programs'
import { windowsCandidates } from '../windows-programs'

export const OPENCODE_SETUP_URL = 'https://opencode.ai/docs/'

export class OpencodeUnavailableError extends Error {}

export interface OpencodeProgram {
  readonly path: string
  readonly from: ProviderProgramFrom
  readonly update: ProviderProgramUpdate | null
}

export interface OpencodeProgramContext {
  readonly platform: NodeJS.Platform
  readonly homedir: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly runs?: (path: string) => boolean
  readonly realpath?: (path: string) => string
  readonly readText?: (path: string) => string | null
  readonly list?: (folder: string) => readonly string[]
}

/**
 * The installed OpenCode: its installer's folder, then on Windows npm's folder and `PATH`; elsewhere
 * where Homebrew and npm put programs, then `PATH` ({@link unixCandidates}). Not cached.
 */
export function findOpencodeProgram(context: OpencodeProgramContext): OpencodeProgram {
  const windows = context.platform === 'win32'
  const path = windows ? win32 : posix
  const name = windows ? 'opencode.exe' : 'opencode'
  const onPath = (context.env['PATH'] ?? context.env['Path'] ?? '')
    .split(path.delimiter)
    .filter((folder) => folder !== '' && path.isAbsolute(folder))
  const candidates: { path: string; from: ProviderProgramFrom }[] = [
    { path: path.join(context.homedir, '.opencode', 'bin', name), from: 'native-installer' },
    ...(windows
      ? [
          ...windowsCandidates(context.env['APPDATA'], onPath, {
            exe: name,
            npmPackage: ['@opencode', 'cli'],
          }),
          // The package OpenCode had before, looked for last: it reads as too old, not as absent.
          ...windowsCandidates(context.env['APPDATA'], onPath, {
            exe: name,
            npmPackage: ['opencode-ai'],
          }).filter((one) => one.from === 'npm'),
        ]
      : unixCandidates(context, onPath, name)),
  ]
  const found = candidates.find((one) => (context.runs ?? runsHere)(one.path))
  if (found === undefined) {
    throw new OpencodeUnavailableError(
      "BroCrew found no OpenCode. If it's updating, try again in a moment. If not, install it " +
        `from ${OPENCODE_SETUP_URL}.`,
    )
  }
  const from =
    windows || found.from === 'native-installer' ? found.from : fromWhere(found, context.realpath)
  const command =
    from === 'native-installer'
      ? `${found.path} upgrade`
      : from === 'homebrew'
        ? 'brew upgrade opencode'
        : from === 'npm'
          ? 'npm install -g @opencode/cli@latest'
          : null
  return { path: found.path, from, update: command === null ? null : { command } }
}

/**
 * Read from the real path: npm's global install also lands in Homebrew's folder, where `brew upgrade`
 * would not touch it. Otherwise the place it was found in answers.
 */
function fromWhere(
  found: { readonly path: string; readonly from: ProviderProgramFrom },
  realpath: OpencodeProgramContext['realpath'],
): ProviderProgramFrom {
  const real = realPathSaid(found.path, realpath)
  // Homebrew first: its own build of OpenCode may hold `node_modules` of its own.
  if (real.includes('/cellar/') || real.includes('/caskroom/')) return 'homebrew'
  if (real.includes('/node_modules/@opencode/cli/') || real.includes('/node_modules/opencode-ai/'))
    return 'npm'
  return found.from
}

export function findOpencodeProgramHere(): OpencodeProgram {
  return findOpencodeProgram({
    platform: process.platform,
    homedir: homedir(),
    env: {
      PATH: process.env['PATH'] ?? process.env['Path'],
      APPDATA: process.env['APPDATA'],
      NVM_DIR: process.env['NVM_DIR'],
    },
  })
}
