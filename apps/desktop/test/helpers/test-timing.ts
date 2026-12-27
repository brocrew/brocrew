export interface PollOptions {
  /** Pause between looks. */
  intervalMs?: number
  /** Give up after this many looks, when no `timeoutMs` is given. */
  attempts?: number
  /** Give up once this many milliseconds have passed, instead of counting looks. */
  timeoutMs?: number
}

/**
 * Looks at the predicate until it holds, then gives up with `timed out waiting for <what>`. It
 * looks once more before giving up: a stall (a loaded runner) can carry the clock past the limit
 * while the thing waited for has already happened, and a wait that gives up then reports a failure
 * the predicate would not have. The predicate may be asynchronous, and `what` may be a function
 * read only on failure (a trace worth building only then).
 */
export async function pollUntil(
  predicate: () => boolean | Promise<boolean>,
  what: string | (() => string),
  { intervalMs = 10, attempts = 400, timeoutMs }: PollOptions = {},
): Promise<void> {
  const pause = () => new Promise((resolve) => setTimeout(resolve, intervalMs))
  if (timeoutMs === undefined) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (await predicate()) return
      await pause()
    }
  } else {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await predicate()) return
      await pause()
    }
  }
  if (await predicate()) return
  throw new Error(`timed out waiting for ${typeof what === 'string' ? what : what()}`)
}

/** Waits until the predicate holds, polling every 10 ms for up to 4 seconds. */
export function waitFor(predicate: () => boolean, what: string): Promise<void> {
  return pollUntil(predicate, what)
}

/** Waits until the predicate holds, looking every 5 ms for up to `timeoutMs` of clock time. */
export function waitWithin(
  predicate: () => boolean,
  what: string,
  timeoutMs = 3_000,
): Promise<void> {
  return pollUntil(predicate, what, { intervalMs: 5, timeoutMs })
}

/**
 * A wait that ends when the thing happens, not when a clock says time is up. Whoever waits is woken
 * by `somethingHappened()`, which the test calls where its world records something (a sink, a
 * ledger append, a launch), and looks at its predicate then. A deadline counted on the clock does
 * not: a runner that stalls the process for the length of the deadline ends the wait before it
 * looks again, with the event already there (cards 1576, 1584). The long time allowed is only for
 * an event that never comes, and then the message names what was awaited.
 */
export function waitsOnEvents(neverCameAfterMs = 30_000): {
  waitFor: (predicate: () => boolean, what: string) => Promise<void>
  somethingHappened: () => void
} {
  const wakers = new Set<() => void>()
  return {
    somethingHappened: () => {
      for (const wake of [...wakers]) wake()
    },
    waitFor: (predicate, what) =>
      new Promise((resolve, reject) => {
        if (predicate()) return resolve()
        const stop = (): void => {
          wakers.delete(wake)
          clearTimeout(giveUp)
        }
        const wake = (): void => {
          if (!predicate()) return
          stop()
          resolve()
        }
        const giveUp = setTimeout(() => {
          stop()
          // One last look, as `pollUntil` takes: a wake-up that was missed is not a time-out.
          try {
            if (predicate()) resolve()
            else reject(new Error(`timed out waiting for ${what}`))
          } catch (error) {
            reject(error)
          }
        }, neverCameAfterMs)
        wakers.add(wake)
      }),
  }
}

/** Each round lets five immediates run, then waits `delayMs` on a timer. */
export async function settleTurns(rounds: number, delayMs: number): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
}

/** Long enough for every pump and every flush a row arms to have run. */
export function settle(): Promise<void> {
  return settleTurns(2, 30)
}

/** A promise a test settles by hand. */
export function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/** `waited`, or an error that says what never came, ahead of the whole test's own limit. */
export function comes<T>(what: string, waited: Promise<T>, withinMs = 8_000): Promise<T> {
  let giveUp: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    giveUp = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), withinMs)
  })
  return Promise.race([waited, late]).finally(() => clearTimeout(giveUp))
}

/** A promise a test lets go by hand with `release()`, for the callers that name the verb. */
export function deferredRelease(): { promise: Promise<void>; release: () => void } {
  const { promise, resolve } = deferred<void>()
  return { promise, release: () => resolve() }
}

export interface SettleTicksOptions {
  /** How many times to pause and flush the framework's next tick. */
  rounds?: number
  /** The pause in each round: a timer of this many milliseconds. */
  timerMs?: number
  /** Pause on a resolved promise (a microtask) instead of a timer. */
  microtask?: boolean
  /** Flush the framework's next tick before the pause instead of after it. */
  tickFirst?: boolean
}

/**
 * Lets a component draw: each round pauses (a timer, or a microtask) and flushes `nextTick`, in the
 * order the caller asks for. `nextTick` is passed in so this module needs no framework import.
 */
export async function settleTicks(
  nextTick: () => Promise<void>,
  { rounds = 1, timerMs = 0, microtask = false, tickFirst = false }: SettleTicksOptions = {},
): Promise<void> {
  const pause = () =>
    microtask ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, timerMs))
  for (let round = 0; round < rounds; round++) {
    if (tickFirst) {
      await nextTick()
      await pause()
    } else {
      await pause()
      await nextTick()
    }
  }
}

/**
 * ⛔ **Whether a promise has settled after a real interval** — and the interval is what makes this a
 * measurement rather than a tautology. It counts a fulfilment and a rejection alike.
 *
 * 🔴 **The first version of this raced the promise against `Promise.resolve(sentinel)` and could
 * not fail for ANY implementation.** A verb that returned immediately still takes several microtask
 * ticks to travel back through `guarded`, the tool's `call` and `callOn`, so the sentinel won that
 * race either way and *"still pending"* was true of a verb that held nothing. ⚑ **A macrotask tick
 * is the difference**: an immediate implementation has certainly settled by the next timer, and a
 * held one certainly has not.
 */
export async function settledAfterAnInterval(promise: Promise<unknown>): Promise<boolean> {
  const pending = Symbol('pending')
  let outcome: unknown = pending
  void promise.then(
    (value) => {
      outcome = value
    },
    (error: unknown) => {
      outcome = error
    },
  )
  await new Promise((resolve) => setTimeout(resolve, 50))
  return outcome !== pending
}
