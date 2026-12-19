const MINUTE = 60_000
/** It looks for a quiet minute from this long before the login ends. */
const AHEAD = 10 * MINUTE
/** A renewal this close to the end has little left to save. */
const TOO_LATE = 2 * MINUTE
/** The renewer does not try the same login again sooner than this. */
const AFTER_A_TRY = 5 * MINUTE

/** What the keeper reads and does in the app, each only when it is called. */
interface LoginKeeperHost {
  /** A Claude turn or its work is running somewhere. */
  busy(): boolean
  withProviderLaunch<T>(what: string, run: () => Promise<T>): Promise<T>
  now(): number
  log(line: string): void
}

/**
 * A running Claude process never refreshes the access token it was started with, so it fails when
 * the login ends. This renews the login a little before, when no Claude turn is running; an idle
 * conversation then moves to the new login at its next send. Returns what stops it.
 */
export function keepTheLogin(
  host: LoginKeeperHost,
  keep: { ends(): Promise<number | null>; renewEarly(): Promise<string> },
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const look = async (): Promise<void> => {
    let wait = AFTER_A_TRY
    try {
      const left = ((await keep.ends()) ?? Number.NEGATIVE_INFINITY) - host.now()
      if (left > AHEAD) wait = left - AHEAD
      else if (left > TOO_LATE && host.busy()) wait = MINUTE
      else if (left > TOO_LATE)
        host.log(
          await host.withProviderLaunch('Claude login renewal ahead of its end', keep.renewEarly),
        )
    } catch (error) {
      const what = error instanceof Error ? error.name : 'an error'
      console.warn(`Claude login renewal ahead of its end failed: ${what}`)
    }
    if (stopped) return
    timer = setTimeout(() => void look(), wait)
    timer.unref?.()
  }
  void look()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
