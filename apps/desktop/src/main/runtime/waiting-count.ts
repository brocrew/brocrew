/** The wait after the last move of a burst before it is read. */
const QUIET_MS = 250
/** A burst is read no later than this after its first move, so moves that never stop are still read. */
const LONGEST_WAIT_MS = 1_000

/**
 * 731 · **How much waits on the person, kept in the main process** — one number with one owner, read
 * by the Dock and by every window, with or without a window open.
 *
 * ⚑ The host composes it ({@link RuntimeHost.waitingOnAPerson}) from what it already holds; this class
 * only says *when*: a move of the person's queue marks it, and one read per turn of the loop tells
 * the composition root if the number changed. ⛔ It never reads on a clock, only for a move, and it
 * keeps no second copy: the number is what the last read said.
 *
 * A read of what waits is a whole incidents read in the window worker, which answers one heavy read
 * at a time, and a new conversation moves the queue three or four times in under a second. So a
 * move after a quiet spell is read at once, and moves that follow within a read, or right after
 * one, are read once when they have gone quiet.
 */
export class WaitingCount {
  private last: number | null = null
  private lastUnread = 0
  private armed: ReturnType<typeof setImmediate> | null = null
  /** The read a burst of moves waits for, and when that burst began. */
  private quiet: ReturnType<typeof setTimeout> | null = null
  private burstBeganAt = 0
  private lastReadAt = Number.NEGATIVE_INFINITY
  private closed = false
  /** A read served by the window worker is in flight; a move meanwhile reads once more after it. */
  private reading = false
  private readAgain = false
  /** One more try after a failed served read, until the next move: a failure stays failed a while. */
  private retried = false
  /** Nothing is read before the first tell, which waits for the first window to load. */
  private started = false

  constructor(
    private readonly read: () => number | Promise<number>,
    private readonly moved: (count: number, unread: number) => void,
    /** How many rows the number just read could not read: zero for a complete read. */
    private readonly rowsUnread: () => number = () => 0,
  ) {}

  /** The person's queue (or what it is read from) moved: read once the loop has finished. */
  mayHaveMoved(): void {
    this.retried = false
    if (this.closed || !this.started) return
    if (this.reading || this.quiet !== null || Date.now() - this.lastReadAt < QUIET_MS) {
      this.readWhenQuiet()
      return
    }
    if (this.armed !== null) return
    this.armed = setImmediate(() => {
      this.armed = null
      this.tell()
    })
  }

  private readWhenQuiet(): void {
    const now = Date.now()
    if (this.quiet === null) this.burstBeganAt = now
    else clearTimeout(this.quiet)
    const wait = Math.min(QUIET_MS, this.burstBeganAt + LONGEST_WAIT_MS - now)
    this.quiet = setTimeout(
      () => {
        this.quiet = null
        this.tell()
      },
      Math.max(0, wait),
    )
  }

  /** The number now, read once, and told if it, or the rows it could not read, are not as last told. */
  tell(): number | null {
    if (this.closed) return this.last
    this.started = true
    if (this.reading) {
      this.readAgain = true
      return this.last
    }
    let read: number | Promise<number>
    try {
      read = this.read()
    } catch (error) {
      console.warn(`runtime host could not count what waits on a person: ${String(error)}`)
      return this.last
    }
    if (typeof read === 'number') {
      this.lastReadAt = Date.now()
      return this.settle(read)
    }
    // Card 359 · served by the window worker: the number is told when the read settles, and the
    // last one stands meanwhile. A failed read keeps it and tries once more, never in a loop.
    this.reading = true
    read
      .then(
        (count) => {
          if (!this.closed) this.settle(count)
        },
        (error: unknown) => {
          console.warn(`runtime host could not count what waits on a person: ${String(error)}`)
          if (this.retried) return
          this.retried = true
          this.readAgain = true
        },
      )
      .finally(() => {
        this.reading = false
        this.lastReadAt = Date.now()
        if (!this.readAgain || this.closed) return
        this.readAgain = false
        this.tell()
      })
    return this.last
  }

  private settle(count: number): number {
    const unread = this.rowsUnread()
    if (count !== this.last || unread !== this.lastUnread) {
      this.last = count
      this.lastUnread = unread
      this.moved(count, unread)
    }
    return count
  }

  close(): void {
    this.closed = true
    if (this.armed !== null) clearImmediate(this.armed)
    if (this.quiet !== null) clearTimeout(this.quiet)
    this.armed = null
    this.quiet = null
  }
}

/** The pieces of the number, each from a read the host already makes. */
export interface WaitingParts {
  /** The queue's questions and decisions, the instruction asks, and the server requests. */
  readonly queue: number
  /** Work that needs a person's look. */
  readonly incidents: number
  /** Other pieces the work list draws: stalled with nobody told, and stopped by the person. */
  readonly undriven: number
  /** Agents whose provider the person must choose. */
  readonly providers: number
  /** Cards a running conversation holds that this app never routed, so no read lists them. */
  readonly unrouted: number
}

export function waitingTotal(parts: WaitingParts): number {
  return parts.queue + parts.incidents + parts.undriven + parts.providers + parts.unrouted
}

interface Walked {
  readonly rows: readonly { readonly piece: string }[]
  readonly rowsUnread: number
  readonly ledgersSkipped?: number
}

/** The work list's other pieces beside its incidents, each once, and what none of the reads could read. */
export function theWorkListsPieces(incidents: Walked, ...others: readonly Walked[]) {
  const listed = new Set(incidents.rows.map((one) => one.piece))
  const undriven = new Set(
    others.flatMap((walk) => walk.rows.map((one) => one.piece)).filter((one) => !listed.has(one)),
  )
  const unread = [incidents, ...others].reduce(
    (sum, walk) => sum + walk.rowsUnread + (walk.ledgersSkipped ?? 0),
    0,
  )
  return { undriven: undriven.size, unread }
}
