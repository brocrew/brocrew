/**
 * Owns every provider launch from before the spawn until its process is confirmed gone.
 * A launch is not a session: model probes and sign-ins spawn too. A session slot owns an id,
 * a launch owns a process, and a session start holds both (see RuntimeHost.reserve).
 */

/** One thing the host has asked a provider for that can become — or still be — a process. */
export interface Launch {
  /** What to call it in a warning. Not an identity; two launches may read the same. */
  readonly what: string
  /**
   * The session this launch belongs to, or null for one with none (a probe, a sign-in).
   * Null rather than a made-up id, so such a launch never blocks a real session in refuse.
   */
  readonly subject: string | null
  /** Aborting it can reach a provider whose handle has not arrived yet. */
  readonly signal: AbortSignal
  /**
   * Resolves once the launch is finished and any termination passed to finish has settled.
   * Never rejects: shutdown awaits it.
   */
  readonly settled: Promise<void>
}

export interface LaunchRegistry {
  /**
   * Take ownership of a launch before the spawn. Throws once the registry is closed, or while
   * any launch still holds subject, including a finished one whose termination has not settled.
   */
  open(what: string, subject?: string | null): Launch
  /**
   * Why `subject` cannot be launched right now, or null.
   *
   * Separate from {@link open} so a caller with its own reservation (a session slot) can ask the
   * question without taking a launch, and phrase the refusal in its own vocabulary.
   */
  refuse(subject: string): string | null
  /**
   * Settles when no launch holds `subject` any more, or null when none holds it now. Never rejects.
   * Lets a reopen wait out a provider whose stop is not yet confirmed instead of being refused.
   */
  released(subject: string): Promise<void> | null
  /**
   * Give a launch back. `terminated`, when given, is what the registry waits for before letting the
   * launch go — so a bounded caller may stop waiting while ownership does not. Omit it only when
   * nothing is left running: no process was made, or its handle is now someone else's to close.
   *
   * Idempotent: the first call decides.
   */
  finish(launch: Launch, terminated?: PromiseLike<unknown>): void
  /**
   * Let go of the finished launches that still hold `subject`, when something other than their own
   * termination proves nothing of theirs runs: a server saying it runs nothing under their key. A
   * launch still in flight keeps it.
   */
  letGo(subject: string): void
  /** Abort one launch's signal; it stays owned until finish. */
  cancel(launch: Launch): void
  /**
   * Refuse every new launch and abort every launch in flight; a launch admitted after
   * shutdown has read the registry would have nobody left to stop it.
   */
  closeAdmission(): void
  /** Cancel every launch no conversation holds (a model list, a sign-in), leaving admission open. */
  endWhatNoConversationHolds(): void
  /**
   * Every subject a launch still holds, including one whose termination is pending, so
   * RuntimeHost.workInFlight can tell other hosts. The same entries refuse walks.
   */
  subjects(): Iterable<string>
  /** Whether {@link closeAdmission} has been called. */
  readonly closed: boolean
  /** Everything still owned, so a shutdown can wait for it. Never rejects; may be empty. */
  pending(): Promise<void>
  /** How many launches are still owned. */
  readonly size: number
}

interface Entry {
  readonly launch: Launch
  readonly abort: AbortController
  readonly release: () => void
  finished: boolean
}

export function createLaunchRegistry(): LaunchRegistry {
  const entries = new Set<Entry>()
  let closed = false

  const refuse = (subject: string): string | null => {
    if (closed) return 'BroCrew is shutting down'
    for (const entry of entries) {
      if (entry.launch.subject === subject) {
        // Not "already open": there is no session to close, only a provider not confirmed gone
        // (see RuntimeHost.handBack).
        return 'its provider has not confirmed it stopped'
      }
    }
    return null
  }

  return {
    open(what, subject = null) {
      const why = subject === null ? (closed ? 'BroCrew is shutting down' : null) : refuse(subject)
      if (why !== null) throw new Error(`${what} was refused: ${why}`)
      const abort = new AbortController()
      let release!: () => void
      const settled = new Promise<void>((resolve) => {
        release = resolve
      })
      const entry: Entry = {
        launch: { what, subject, signal: abort.signal, settled },
        abort,
        release,
        finished: false,
      }
      entries.add(entry)
      return entry.launch
    },

    refuse,

    released(subject) {
      const held = [...entries].filter((entry) => entry.launch.subject === subject)
      if (held.length === 0) return null
      return Promise.all(held.map((entry) => entry.launch.settled)).then(() => undefined)
    },

    finish(launch, terminated) {
      for (const entry of entries) {
        if (entry.launch !== launch) continue
        if (entry.finished) return
        entry.finished = true
        // Delete BEFORE the receipt resolves: whoever waits on `settled` must find the id free.
        const letGo = (): void => {
          entries.delete(entry)
          entry.release()
        }
        if (terminated === undefined) {
          letGo()
          return
        }
        // Ownership outlives a bounded wait: the entry stays, so refuse and pending still count it,
        // until the real termination settles, whether it succeeds or fails.
        void Promise.resolve(terminated).then(letGo, letGo)
        return
      }
    },

    letGo(subject) {
      for (const entry of [...entries]) {
        if (!entry.finished || entry.launch.subject !== subject) continue
        entries.delete(entry)
        entry.release()
      }
    },

    subjects() {
      const held: string[] = []
      for (const entry of entries) {
        if (entry.launch.subject !== null) held.push(entry.launch.subject)
      }
      return held
    },

    cancel(launch) {
      for (const entry of entries) {
        if (entry.launch === launch) {
          entry.abort.abort()
          return
        }
      }
    },

    closeAdmission() {
      closed = true
      // A copy, because aborting can synchronously finish a launch and delete its entry.
      for (const entry of [...entries]) entry.abort.abort()
    },

    endWhatNoConversationHolds() {
      for (const entry of [...entries]) if (entry.launch.subject === null) entry.abort.abort()
    },

    get closed(): boolean {
      return closed
    },

    pending() {
      return Promise.all([...entries].map((entry) => entry.launch.settled)).then(() => undefined)
    },

    get size(): number {
      return entries.size
    },
  }
}
