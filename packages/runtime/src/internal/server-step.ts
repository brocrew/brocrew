import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import type { Provider } from '@brobot2/shared'
import { AGENT_HOST_STEP_LIMIT_MS } from '@brobot2/shared/remote-server'
import { StartRefused } from '../runtime'

/** A provider whose program is gone from the server; Check again on its row puts it back. */
export function programNotOnTheServer(provider: Provider, program: string): StartRefused {
  return new StartRefused(
    provider,
    'its program',
    `${program} isn’t on the server. Press Check again on its row in Settings → Providers.`,
    { cause: undefined, isOurWords: true },
  )
}

/** Runs one step of a provider's set-up on the server, as long as any server step may take. */
export function runServerStep(
  file: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) =>
    execFile(
      file,
      [...args],
      { env: { ...process.env, ...env }, timeout: AGENT_HOST_STEP_LIMIT_MS },
      (error, stdout, stderr) =>
        resolve({
          code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1,
          output: `${stdout}${stderr}${error !== null && stdout + stderr === '' ? error.message : ''}`,
        }),
    ),
  )
}

/** What a server says of a saved sign-in its provider refused, above the command to sign in again. */
export const SIGN_IN_REFUSED_HERE = 'The sign-in on this server was refused. Sign in again.'

/** Tells one saved file from the next without reading it; null when none can be found. */
export function savedFile(path: string): string | null {
  try {
    const { mtimeMs, size } = statSync(path)
    return `${mtimeMs} ${size}`
  } catch {
    return null
  }
}
