/** A spaced read with no time of its own starts at most once per this: the queue's look tick. */
const SPACE_MS = 5_000

function readCompletion() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/**
 * Coalesce a burst into one in-flight read and one follow-up that sees its last change.
 *
 * A `spaced` read waits before a read asked only by `ask(true)` until its space, {@link SPACE_MS}
 * or the milliseconds given, after the last read started, and at least as long as that read took
 * (at most its space after it ended), so a stream of asks cannot keep the reader busy. The last ask
 * is still read. Any other ask ends the wait and reads now, except that `ask('scheduled')`, which
 * carries no change of its own, rides on a read already in flight. An action waits for the round
 * owned by its ask.
 */
export function oneReadAtATime(
  read: () => Promise<void>,
  options: { readonly spaced?: true | number } = {},
) {
  const space = options.spaced === true ? SPACE_MS : options.spaced
  let running: Promise<void> | null = null
  let nextAction: ReturnType<typeof readCompletion> | null = null
  let owed: 'patient' | 'urgent' | null = null
  let endWait: (() => void) | null = null
  let reading = false
  let lastStarted: number | null = null
  let lastEnded = 0

  const waitOut = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => endWait?.(), ms)
      endWait = () => {
        clearTimeout(timer)
        endWait = null
        resolve()
      }
    })

  const drain = async (): Promise<void> => {
    try {
      let failed: { readonly error: unknown } | null = null
      while (owed !== null) {
        if (space !== undefined && owed === 'patient' && lastStarted !== null) {
          const took = lastEnded - lastStarted
          const ready = Math.max(lastStarted + space, lastEnded + Math.min(took, space))
          const left = ready - performance.now()
          if (left > 0) await waitOut(left)
        }
        owed = null
        failed = null
        const action = nextAction
        nextAction = null
        lastStarted = performance.now()
        reading = true
        try {
          await read()
        } catch (error) {
          failed = { error }
        }
        reading = false
        lastEnded = performance.now()
        if (failed === null) action?.resolve()
        else action?.reject(failed.error)
      }
      if (failed !== null) throw failed.error
    } finally {
      running = null
    }
  }

  return (patient?: boolean | 'scheduled' | 'action'): Promise<void> => {
    const action = patient === 'action' ? (nextAction ??= readCompletion()) : null
    if (patient === 'scheduled' && reading && running !== null) return running
    // Only an explicit `true` may wait; an event object handed in by a listener must not.
    owed = patient === true ? (owed ?? 'patient') : 'urgent'
    if (patient !== true) endWait?.()
    if (running !== null) return action?.promise ?? running
    // ⛔ **`running` is set BEFORE the first read is called.** `read()` runs synchronously up to
    // its first `await`, and an ask made inside that stretch — a listener the read itself wakes —
    // must find a read in flight, not start a second one beside it. Found by this module's own
    // test: calling `drain()` and assigning its promise afterwards left exactly that gap.
    const { promise: mine, resolve, reject } = readCompletion()
    running = mine
    void drain().then(resolve, reject)
    // ⚠️ **`mine`, not `running`** (`672` review): a read that throws before its first `await`
    // makes `drain()` finish INSIDE the call above — its `finally` has already set `running` back
    // to `null`, and returning that would hand the caller no promise at all and leave the rejection
    // with nobody holding it.
    if (action === null) return mine
    void mine.catch(() => {})
    return action.promise
  }
}
