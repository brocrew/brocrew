export interface PollOptions {
  /** Pause between looks. */
  intervalMs?: number
  /** Give up after this many looks, when no `timeoutMs` is given. */
  attempts?: number
  /** Give up once this many milliseconds have passed, instead of counting looks. */
  timeoutMs?: number
}

/** Looks at the predicate until it holds, then gives up with `timed out waiting for <what>`. */
export async function pollUntil(
  predicate: () => boolean,
  what: string,
  { intervalMs = 10, attempts = 400, timeoutMs }: PollOptions = {},
): Promise<void> {
  const pause = () => new Promise((resolve) => setTimeout(resolve, intervalMs))
  if (timeoutMs === undefined) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (predicate()) return
      await pause()
    }
  } else {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (predicate()) return
      await pause()
    }
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** Waits until the predicate holds, polling every 10 ms for up to 4 seconds. */
export function waitFor(predicate: () => boolean, what: string): Promise<void> {
  return pollUntil(predicate, what)
}

/** Long enough for every pump and every flush a row arms to have run. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 2; round++) {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
}

/** A promise a test settles by hand. */
export function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
