interface Waiter<T> {
  resolve: (result: IteratorResult<T>) => void
  reject: (error: unknown) => void
}

/** Default cap on buffered items before a slow consumer trips the overflow policy. */
const DEFAULT_HIGH_WATER_MARK = 16_384

/**
 * Push-based queue with a single for-await consumer. Delivery depends on buffer length, so
 * falsy items, undefined included, are real values. fail() makes the consumer throw after
 * the buffer drains. Ending the iterator early closes the queue; later pushes are ignored.
 * Buffering more than highWaterMark items fails the queue instead of growing.
 */
export class AsyncQueue<T> implements AsyncIterable<T> {
  private readonly buffer: T[] = []
  private readonly waiters: Waiter<T>[] = []
  /** Ended = closed OR failed OR consumer-cancelled — no further values are produced. */
  private ended = false
  private failure: { error: unknown } | null = null

  constructor(private readonly highWaterMark: number = DEFAULT_HIGH_WATER_MARK) {}

  push(value: T): void {
    if (this.ended) return
    const waiter = this.waiters.shift()
    if (waiter) {
      waiter.resolve({ value, done: false })
      return
    }
    this.buffer.push(value)
    if (this.buffer.length > this.highWaterMark) {
      this.fail(
        new Error(
          `AsyncQueue overflow: buffered more than ${this.highWaterMark} items (consumer too slow)`,
        ),
      )
    }
  }

  fail(error: unknown): void {
    if (this.ended) return
    this.ended = true
    this.failure = { error }
    for (const waiter of this.waiters.splice(0)) waiter.reject(error)
  }

  /** It fails now, and what still waits in it is not given out any more. */
  abandon(error: unknown): void {
    this.buffer.length = 0
    this.ended = false
    this.fail(error)
  }

  /** The normal end: iteration finishes once the buffer drains. */
  close(): void {
    if (this.ended) return
    this.ended = true
    for (const waiter of this.waiters.splice(0)) waiter.resolve({ value: undefined, done: true })
  }

  /**
   * An explicit iterator, not an async generator: a generator parked at an await cannot run
   * return() until the await settles, so cancelling a parked consumer would hang.
   */
  [Symbol.asyncIterator](): AsyncIterator<T> {
    const FINISHED: IteratorResult<T> = { value: undefined, done: true }
    /** Every waiter parked by this iterator, so return() settles concurrent next() calls. */
    const parked = new Set<Waiter<T>>()
    let done = false

    const next = (): Promise<IteratorResult<T>> => {
      if (done) return Promise.resolve(FINISHED)
      if (this.buffer.length > 0) {
        return Promise.resolve({ value: this.buffer.shift() as T, done: false })
      }
      if (this.failure) {
        done = true
        return Promise.reject(this.failure.error)
      }
      if (this.ended) {
        done = true
        return Promise.resolve(FINISHED)
      }
      // this.waiters is FIFO, so concurrent next() calls are served in call order.
      let waiter!: Waiter<T>
      return new Promise<IteratorResult<T>>((resolve, reject) => {
        waiter = { resolve, reject }
        parked.add(waiter)
        this.waiters.push(waiter)
      }).then(
        (result) => {
          parked.delete(waiter)
          if (result.done) done = true
          return result
        },
        (error) => {
          parked.delete(waiter)
          done = true
          throw error
        },
      )
    }

    /**
     * Settles every parked next() synchronously, so a parked consumer cancels at once, then
     * closes the queue. Idempotent.
     */
    const returnIteration = (): Promise<IteratorResult<T>> => {
      done = true
      for (const waiter of parked) {
        parked.delete(waiter)
        const i = this.waiters.indexOf(waiter)
        if (i >= 0) this.waiters.splice(i, 1)
        waiter.resolve(FINISHED)
      }
      this.close()
      return Promise.resolve(FINISHED)
    }

    const iterator: AsyncIterableIterator<T> = {
      next,
      return: returnIteration,
      [Symbol.asyncIterator]: () => iterator,
    }
    return iterator
  }
}
