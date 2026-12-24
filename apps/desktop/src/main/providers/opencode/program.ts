import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { ProviderProgramFrom, ProviderProgramUpdate } from '../../../shared/runtime-ipc'
import { runsHere } from '../program-version-run'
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
}

/**
 * The installed OpenCode: its installer's folder, then on Windows npm's folder and `PATH`; elsewhere
 * Homebrew's and `/usr/local/bin` (npm's and an Intel Mac's Homebrew), then `PATH`. A
 * Finder-launched app has launchd's short `PATH`, so the folders are named. Not cached.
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
      : [
          { path: '/opt/homebrew/bin/opencode', from: 'homebrew' as const },
          { path: '/usr/local/bin/opencode', from: 'path' as const },
          ...onPath.map((folder) => ({ path: path.join(folder, name), from: 'path' as const })),
        ]),
  ]
  const found = candidates.find((one) => (context.runs ?? runsHere)(one.path))
  if (found === undefined) {
    throw new OpencodeUnavailableError(
      "BroCrew found no OpenCode. If it's updating, try again in a moment. If not, install it " +
        `from ${OPENCODE_SETUP_URL}.`,
    )
  }
  const command =
    found.from === 'native-installer'
      ? `${found.path} upgrade`
      : found.from === 'homebrew'
        ? 'brew upgrade opencode'
        : found.from === 'npm'
          ? 'npm install -g @opencode/cli@latest'
          : null
  return { ...found, update: command === null ? null : { command } }
}

export function findOpencodeProgramHere(): OpencodeProgram {
  return findOpencodeProgram({
    platform: process.platform,
    homedir: homedir(),
    env: {
      PATH: process.env['PATH'] ?? process.env['Path'],
      APPDATA: process.env['APPDATA'],
    },
  })
}
