const MINUTE = 60_000
/** The first moment it looks for a quiet minute: this long before the login ends. */
const AHEAD = 10 * MINUTE
/** Too late to renew with any use: a renewal this close to the end has nothing to save. */
const TOO_LATE = 2 * MINUTE
/** The renewer does not try the same login again sooner than this. */
const AFTER_A_TRY = 5 * MINUTE

/** What the keeper reads and does in the app, each only when it is called. */
interface LoginKeeperHost {
  /** A Claude turn or its background work is running somewhere. */
  busy(): boolean
  withProviderLaunch<T>(what: string, run: () => Promise<T>): Promise<T>
  now(): number
  log(line: string): void
}

/** A login's end, and the renewal ahead of it, as a provider's renewal operations give them. */
interface LoginKept {
  ends(): Promise<number | null>
  renewEarly(): Promise<string>
}

/**
 * A running Claude process never refreshes the access token it was started with, so it fails when
 * the login ends. This renews the login a little before, when no Claude turn is running; an idle
 * conversation then moves to the new login at its next send, as it does when the person renews
 * theirs. A login with no quiet moment before its end is left to the renewal after a refusal.
 */
export class LoginKeeper {
  private watching: LoginKept | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private lastTry = Number.NEGATIVE_INFINITY

  constructor(private readonly host: LoginKeeperHost) {}

  /** One login is kept: every Claude launch shares the one renewer. */
  watch(keep: LoginKept): void {
    if (this.watching !== undefined) return
    this.watching = keep
    void this.look(keep)
  }

  stop(): void {
    this.watching = undefined
    clearTimeout(this.timer)
  }

  private async look(keep: LoginKept): Promise<void> {
    let wait = AFTER_A_TRY
    try {
      const ends = await keep.ends()
      if (ends !== null) wait = await this.step(keep, ends)
    } catch (error) {
      const what = error instanceof Error ? error.name : 'an error'
      console.warn(`Claude login renewal ahead of its end failed: ${what}`)
    }
    if (this.watching !== keep) return
    this.timer = setTimeout(() => void this.look(keep), wait)
    this.timer.unref?.()
  }

  /** How long to wait before looking again. */
  private async step(keep: LoginKept, ends: number): Promise<number> {
    const left = ends - this.host.now()
    if (left > AHEAD) return left - AHEAD
    if (left <= TOO_LATE) return AFTER_A_TRY
    if (this.host.busy() || this.host.now() - this.lastTry < AFTER_A_TRY) return MINUTE
    this.lastTry = this.host.now()
    this.host.log(
      await this.host.withProviderLaunch('Claude login renewal ahead of its end', keep.renewEarly),
    )
    return MINUTE
  }
}
