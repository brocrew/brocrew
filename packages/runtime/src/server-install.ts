import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { lastLineOf, SERVER_STEP_LIMIT_MS, type ServerState } from '@brobot2/shared/remote-server'
import { withProviderHomeLock } from './internal/provider-home'

/** A provider's program as BroCrew installs it on a server: a pinned npm package in its folder. */
export interface PinnedProgram {
  /** The provider's name, as a person reads it. */
  readonly name: string
  /** The npm package and its pinned version. */
  readonly spec: string
  /** The folder it is installed into. */
  readonly prefix: string
  /** The program inside that folder. */
  readonly binary: string
  /** What the program needs set to run, such as BroCrew's own folder for it. */
  readonly env: Readonly<Record<string, string>>
}

/** What installing needs from the server it runs on. */
export interface InstallSeams {
  /** BroCrew's folder on the server; npm's cache lives in it. */
  readonly root: string
  /** The folder with the server program's own `node` and `npm`. */
  readonly nodeFolder: string
  readonly run: (
    file: string,
    args: readonly string[],
    env: Readonly<Record<string, string | undefined>>,
  ) => Promise<{ code: number; output: string }>
}

/** Written once npm has finished and the program ran: a cut-off install can leave its file. */
const installedMark = (prefix: string): string => join(prefix, 'installed')

/** Whether the pinned program is installed in its folder. */
export function isInstalled(program: Pick<PinnedProgram, 'prefix'>): boolean {
  return existsSync(installedMark(program.prefix))
}

/**
 * Installs the pinned program unless it is already there; null once it is, or what stopped it.
 * One install at a time, whichever check or connection's service asks: the others wait for it.
 */
export async function installPinned(
  seams: InstallSeams,
  program: PinnedProgram,
): Promise<ServerState | null> {
  if (isInstalled(program)) return null
  return withProviderHomeLock(
    program.prefix,
    () => (isInstalled(program) ? null : installAfresh(seams, program)),
    { timeoutMs: SERVER_STEP_LIMIT_MS },
  )
}

async function installAfresh(
  seams: InstallSeams,
  program: PinnedProgram,
): Promise<ServerState | null> {
  rmSync(program.prefix, { recursive: true, force: true })
  const install = await seams.run(
    join(seams.nodeFolder, 'npm'),
    [
      'install',
      '--prefix',
      program.prefix,
      '--cache',
      join(seams.root, 'npm-cache'),
      '--no-audit',
      '--no-fund',
      '--loglevel=error',
      program.spec,
    ],
    { PATH: `${seams.nodeFolder}:${process.env['PATH'] ?? ''}` },
  )
  if (install.code !== 0) {
    return {
      state: 'cannot-connect',
      reason: `${program.name} did not install: ${lastLineOf(install.output)}`,
    }
  }
  // npm counts a program's own package as optional and finishes without it if that fails, so
  // the install counts only once the program itself runs.
  if ((await seams.run(program.binary, ['--version'], program.env)).code !== 0) {
    return {
      state: 'cannot-connect',
      reason: `${program.name} did not install: its program does not run.`,
    }
  }
  writeFileSync(installedMark(program.prefix), '')
  return null
}
