import { execFile } from 'node:child_process'
import { accessSync, constants, mkdtempSync, realpathSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VERSION_TIMEOUT_MS } from './program-policy'

/**
 * What a program prints for `--version`, run in a home of its own that is removed afterwards, so a
 * person's own settings are never read or changed. `homeEnv` names the provider's home variables.
 */
export async function runVersionInItsOwnHome(
  path: string,
  prefix: string,
  homeEnv: (home: string) => Readonly<Record<string, string>>,
): Promise<string> {
  let home: string | null = null
  try {
    const own = mkdtempSync(join(tmpdir(), prefix))
    home = own
    return await new Promise<string>((resolve, reject) => {
      execFile(
        path,
        ['--version'],
        {
          env: {
            HOME: own,
            ...homeEnv(own),
            PATH: process.platform === 'win32' ? (process.env.PATH ?? '') : '/usr/bin:/bin',
            ...(process.platform === 'win32'
              ? { USERPROFILE: own, SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' }
              : {}),
          },
          // ⚑ F072 — no console window flashes on Windows.
          windowsHide: true,
          timeout: VERSION_TIMEOUT_MS,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
        },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      )
    })
  } finally {
    // A folder still held after the retries (Windows) must not cost the answer.
    if (home !== null)
      await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}

/** A regular file this process may run. On Windows `X_OK` only checks that it exists. */
export function runsHere(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * A program's real path, lower-cased with forward slashes, to read where the copy came from; empty
 * where it has none, so no folder name matches it.
 */
export function realPathSaid(
  path: string,
  realpath: (path: string) => string = realpathSync,
): string {
  try {
    return realpath(path).replaceAll('\\', '/').toLowerCase()
  } catch {
    return ''
  }
}
