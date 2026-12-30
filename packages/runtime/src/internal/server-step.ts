import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import type { Provider } from '@brobot2/shared'
import { AGENT_HOST_STEP_LIMIT_MS, type ServerState } from '@brobot2/shared/remote-server'
import { StartRefused } from '../runtime'
import { whatItPrinted } from './what-it-printed'

/** A provider whose program is gone from the server; Check again on its row puts it back. */
export function programNotOnTheServer(provider: Provider, program: string): StartRefused {
  return new StartRefused(
    provider,
    'its program',
    `${program} isn’t on the server. Press Check again on its row in Settings → Providers.`,
    { cause: undefined, isOurWords: true },
  )
}

/**
 * How curl waits for a download: as long as it moves, however slowly. It gives up when it cannot
 * connect within half a minute, or when nothing has come for a whole one.
 */
export const WHILE_IT_MOVES = '--connect-timeout 30 --speed-limit 1 --speed-time 60'

/** Runs one step of a provider's set-up on the server, as long as any server step may take. */
export function runServerStep(
  file: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  timeout = AGENT_HOST_STEP_LIMIT_MS,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) =>
    execFile(
      file,
      [...args],
      { env: { ...process.env, ...env }, timeout },
      (error, stdout, stderr) =>
        resolve({
          code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1,
          output: `${stdout}${stderr}${error !== null && stdout + stderr === '' ? error.message : ''}`,
        }),
    ),
  )
}

/** What a person reads of a Linux that the programs downloaded for it do not run on. */
export const NOT_THIS_LINUX = "BroCrew doesn't run on this server's Linux."

/** What stopped a step on a server and what a person does about it, where its output leaves no doubt. */
const CAUSES: readonly (readonly [RegExp, string])[] = [
  [
    /No space left on device|ENOSPC/,
    "The server's disk is full. Free some space, then check again.",
  ],
  // Curl's 18 and 92 are an answer that broke off; the others may come before one or during it.
  [
    /curl: \((18|28|56|92)\)|\b(ECONNRESET|ETIMEDOUT)\b/,
    "The download on the server didn't finish. Check again.",
  ],
  [
    /curl: \((5|6|7|35)\)|\b(EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH)\b/,
    "The server couldn't download what it needs. Check its internet connection.",
  ],
  [
    // Node names the call, and npm does on a line of its own: a refused connection is no such case.
    /^(mkdir|mktemp|touch|tar|mv): .*(Permission denied|Read-only file system)|\b(EACCES|EROFS)(: [\w -]+, |\n.*syscall )(open|mkdir|mkdtemp|rename|copyfile|symlink|link|unlink|rmdir)\b/m,
    "The server's account can't write in its home folder. Allow it, then check again.",
  ],
  [
    /version `GLIBC\S* not found|bin\/node: (.*required file )?not found|Exec format error/,
    NOT_THIS_LINUX,
  ],
  [/\bcurl: (command )?not found/, 'Install curl on the server, then check again.'],
  [
    /systemctl: (command )?not found|Failed to (connect to bus|get D-Bus connection)/,
    "BroCrew needs systemd, which isn't running for this account on the server.",
  ],
]

/** A step on a server that failed: the cause where it is certain, else `otherwise`. */
export function serverStepFailed(output: string, otherwise: string): ServerState {
  const printed = whatItPrinted(output)
  return {
    state: 'cannot-connect',
    reason: CAUSES.find(([says]) => says.test(output))?.[1] ?? otherwise,
    ...(printed === undefined ? {} : { printed }),
  }
}

/** What a server says of a saved sign-in its provider refused, above the command to sign in again. */
export const SIGN_IN_REFUSED_HERE = 'The sign-in on this server was refused.'
export const NOT_SIGNED_IN_HERE = 'Not signed in on this server.'
export const PROVIDERS_SHOWS_HOW_TO_SIGN_IN = 'Settings → Providers shows how to sign in.'

/** Tells one saved file from the next without reading it; null when none can be found. */
export function savedFile(path: string): string | null {
  try {
    const { mtimeMs, size } = statSync(path)
    return `${mtimeMs} ${size}`
  } catch {
    return null
  }
}
