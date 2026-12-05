import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { claudeCredentialsFilePath } from '@brobot2/runtime/claude'

type MetadataChild = {
  once(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'close', listener: (code: number | null) => void): unknown
  kill(signal: NodeJS.Signals): boolean
}
type MetadataSpawn = (
  file: string,
  args: readonly string[],
  options: { stdio: 'ignore'; windowsHide: true },
) => MetadataChild

const PRESENCE_TIMEOUT_MS = 1_500
const SECURITY = '/usr/bin/security'
const PRESENCE_ARGS = ['find-generic-password', '-s', 'Claude Code-credentials']
/** What `security` exits with when the item is not there. */
const NO_SUCH_ITEM = 44

const A_MOMENT_MS = 2_000

/** The same answer for a moment: one read of a screen asks the question several times. */
export function askedOnceAMoment(ask: () => boolean, now: () => number = Date.now): () => boolean {
  let held: { readonly answer: boolean; readonly until: number } | undefined
  return () => {
    const at = now()
    if (held === undefined || at >= held.until) held = { answer: ask(), until: at + A_MOMENT_MS }
    return held.answer
  }
}

/** Whether a Claude Code login is here, answered at once. Only a definite absence says no. */
export function machineLoginHeld(
  platform: NodeJS.Platform = process.platform,
  spawnFor: typeof spawnSync = spawnSync,
): boolean {
  if (platform !== 'darwin') return existsSync(claudeCredentialsFilePath())
  const asked = spawnFor(SECURITY, PRESENCE_ARGS, {
    stdio: 'ignore',
    windowsHide: true,
    timeout: PRESENCE_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  })
  return asked.status !== NO_SUCH_ITEM
}

/** Item presence only: no password flag, no output retained, and no promise about login validity. */
export function machineLoginPresence(
  signal?: AbortSignal,
  spawnFor: MetadataSpawn = spawn,
): Promise<boolean | undefined> {
  if (signal?.aborted) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    let child: MetadataChild
    try {
      child = spawnFor(SECURITY, PRESENCE_ARGS, { stdio: 'ignore', windowsHide: true })
    } catch {
      resolve(undefined)
      return
    }
    let stopped = false
    let failed = false
    let closed = false
    const stop = (): void => {
      if (stopped || closed) return
      stopped = true
      try {
        child.kill('SIGKILL')
      } catch {
        failed = true
      }
    }
    const timer = setTimeout(stop, PRESENCE_TIMEOUT_MS)
    child.once('error', () => {
      failed = true
    })
    child.once('close', (code) => {
      // Release ownership on close so the child never outlives its check.
      closed = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      resolve(
        stopped || failed
          ? undefined
          : code === 0
            ? true
            : code === NO_SUCH_ITEM
              ? false
              : undefined,
      )
    })
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) stop()
  })
}
