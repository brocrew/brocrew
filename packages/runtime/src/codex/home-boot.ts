import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * One `codex app-server` boots on a home at a time: two creating sqlite state there at once
 * can make one exit with "failed to initialize sqlite state runtime". Held from before the
 * spawn until `initialize` answers, within this process. Fails open after BOOT_WAIT_MS.
 */

/** How long a launch waits for the app-servers ahead of it before booting anyway. */
const BOOT_WAIT_MS = 15_000

/** `gave-up` is the fail-open and proceeds like `ahead-done`; `abandoned` must not spawn. */
type WaitOutcome = 'ahead-done' | 'gave-up' | 'abandoned'

/** Thrown when the caller's signal aborts while the boot is queued, so nothing is spawned. */
export class CodexHomeBootAbandoned extends Error {
  constructor(providerHome: string) {
    super(`the codex boot queue for ${providerHome} was abandoned before this launch reached it`)
    this.name = 'CodexHomeBootAbandoned'
  }
}

/**
 * Home → every boot that has taken a slot and not yet released it. Each promise resolves on its
 * own release and never rejects; the set is deleted when the last of them lets go.
 */
const booting = new Map<string, Set<Promise<void>>>()

/** Canonical path, so `/var/...` and `/private/var/...` are one home. */
function homeKey(providerHome: string): string {
  try {
    return realpathSync(providerHome)
  } catch {
    return resolve(providerHome)
  }
}

/** `ahead` never rejects (booting promises are only resolved), so no rejection handler. */
function waitAtMost(
  ahead: Promise<void>,
  waitMs: number,
  signal?: AbortSignal,
): Promise<WaitOutcome> {
  return new Promise<WaitOutcome>((done) => {
    const finish = (why: WaitOutcome): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      done(why)
    }
    const onAbort = (): void => finish('abandoned')
    // Unref'd so a queued boot cannot keep the process alive.
    const timer = setTimeout(() => finish('gave-up'), waitMs)
    timer.unref?.()
    if (signal?.aborted === true) {
      finish('abandoned')
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    void ahead.then(() => finish('ahead-done'))
  })
}

/**
 * Resolves to the release: run it once `initialize` has answered, or when the launch fails.
 * It is idempotent, so a `finally` backstop can run it again.
 */
export async function beginCodexHomeBoot(
  providerHome: string,
  opts: { waitMs?: number; signal?: AbortSignal } = {},
): Promise<() => void> {
  const home = homeKey(providerHome)
  const live = booting.get(home) ?? new Set<Promise<void>>()
  booting.set(home, live)
  // Snapshot before joining: this boot waits for everyone already here; later arrivals wait for it.
  const ahead = [...live]
  let release!: () => void
  const mine = new Promise<void>((settled) => {
    release = settled
  })
  live.add(mine)
  let done = false
  const settle = (): void => {
    if (done) return
    done = true
    release()
    live.delete(mine)
    // Re-read so a release from before a reset does not delete a newer set for the home.
    if (live.size === 0 && booting.get(home) === live) booting.delete(home)
  }
  if (ahead.length > 0) {
    const why = await waitAtMost(
      Promise.all(ahead).then(() => {}),
      opts.waitMs ?? BOOT_WAIT_MS,
      opts.signal,
    )
    // Drop this boot's entry before throwing so later arrivals do not wait on it.
    // An abort outside the wait is for the caller's `cancelWith`.
    if (why === 'abandoned') {
      settle()
      throw new CodexHomeBootAbandoned(providerHome)
    }
  }
  return settle
}

/** Test seam: forget every home's queue. */
export function resetCodexHomeBoots(): void {
  booting.clear()
}
