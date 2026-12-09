/**
 * Tracks server-initiated requests by id. respond takes and deletes the resolver
 * synchronously so one response wins; reserve does not overwrite a pending id; settleAll
 * safe-rejects whatever is pending. One broker per response kind, each with its own
 * safe-reject.
 */

/**
 * Publish an actionable card only when accepted, so a duplicate id cannot surface a
 * second card that answers the original request.
 */
export interface Reservation<T> {
  readonly accepted: boolean
  /** The winning response when `accepted`; an already-resolved safe-reject otherwise. */
  readonly response: Promise<T>
}

export class RequestBroker<T> {
  private readonly pending = new Map<string, (value: T) => void>()
  private readonly answered = new Set<string>()

  constructor(
    /** True once the session is closing/closed — new requests are safe-rejected. */
    private readonly isClosing: () => boolean,
    /** The protocol-safe default response (deny / reject). */
    private readonly safeReject: () => T,
    /**
     * Told when a request's own signal settled it while it still awaited its response: the
     * provider withdrew it. Not told for a request an answer or {@link settleAll} settled first.
     */
    private readonly onWithdrawn?: (id: string) => void,
  ) {}

  /**
   * Refused (accepted:false, already-resolved safe-reject) when closing, the signal is
   * already aborted, the id is pending, or it was settled since the last retireSettled.
   */
  reserve(id: string, signal?: AbortSignal): Reservation<T> {
    if (this.isClosing() || signal?.aborted || this.pending.has(id) || this.answered.has(id)) {
      return { accepted: false, response: Promise.resolve(this.safeReject()) }
    }
    const response = new Promise<T>((resolve) => {
      this.pending.set(id, resolve)
      // Not yet aborted (guarded above) — settle if it aborts while we wait. Bound to this
      // reservation: a late abort of an earlier request's signal must not settle a later one that
      // reuses its id.
      signal?.addEventListener('abort', () => this.forceReject(id, resolve), { once: true })
    })
    return { accepted: true, response }
  }

  /** For callers that do not gate publishing on acceptance (the test fake). */
  register(id: string, signal?: AbortSignal): Promise<T> {
    return this.reserve(id, signal).response
  }

  /** False when id is not pending; take and delete are synchronous so only one response wins. */
  respond(id: string, value: T): boolean {
    const resolve = this.pending.get(id)
    if (!resolve) return false
    this.pending.delete(id)
    this.answered.add(id)
    resolve(value)
    return true
  }

  private forceReject(id: string, owner: (value: T) => void): void {
    const resolve = this.pending.get(id)
    if (resolve !== owner) return
    this.pending.delete(id)
    this.answered.add(id)
    resolve(this.safeReject())
    this.onWithdrawn?.(id)
  }

  /** `answer` replaces the default reason where it would be false: a Stop is not a close. */
  settleAll(answer: () => T = this.safeReject): void {
    for (const [id, resolve] of this.pending) {
      this.answered.add(id)
      resolve(answer())
    }
    this.pending.clear()
  }

  /**
   * Clears answered tombstones; callers do this at turn end. Safe because respond consults
   * only pending.
   */
  retireSettled(): string[] {
    const retired = [...this.answered]
    this.answered.clear()
    return retired
  }

  has(id: string): boolean {
    return this.pending.has(id)
  }

  get pendingCount(): number {
    return this.pending.size
  }

  get answeredCount(): number {
    return this.answered.size
  }
}
