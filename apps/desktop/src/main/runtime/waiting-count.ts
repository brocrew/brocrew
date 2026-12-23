/** The least time between the reads a turn's start or queued words ask for. */
export const WAITING_COUNT_SPACING_MS = 15_000

/** `spaced`: the change can have nothing to take off the number, so its read may wait. */
export type CountMove = 'at-once' | 'spaced'

/**
 * 731 · **How much waits on the person, kept in the main process** — one number with one owner, read
 * by the Dock and by every window, with or without a window open.
 *
 * ⚑ The host composes it ({@link RuntimeHost.waitingOnAPerson}) from what it already holds; this class
 * only says *when*: a move of the person's queue marks it, and one read per turn of the loop tells
 * the composition root if the number changed. A `spaced` move reads at once unless a read has
 * succeeded in the last {@link WAITING_COUNT_SPACING_MS}; then it reads once that time is up, unless
 * another read came first.
 * ⛔ It never reads with nothing moved, and it keeps no second copy: the number is what the last
 * read said.
 */
export class WaitingCount {
  private last: number | null = null
  private lastUnread = 0
  private armed: ReturnType<typeof setImmediate> | null = null
  /** Runs for the spacing after each read that succeeded; none runs while one is read. */
  private spacing: ReturnType<typeof setTimeout> | null = null
  /** A spaced move since that read waits for the spacing to end. */
  private movedMeanwhile = false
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
  mayHaveMoved(when: CountMove = 'at-once'): void {
    this.retried = false
    if (this.closed || !this.started || this.armed !== null) return
    if (when === 'spaced' && this.spacing !== null) {
      this.movedMeanwhile = true
      return
    }
    this.armed = setImmediate(() => {
      this.armed = null
      this.tell()
    })
  }

  /** The number now, read once, and told if it, or the rows it could not read, are not as last told. */
  tell(): number | null {
    if (this.closed) return this.last
    this.started = true
    if (this.reading) {
      this.readAgain = true
      return this.last
    }
    this.stopSpacing()
    let read: number | Promise<number>
    try {
      read = this.read()
    } catch (error) {
      console.warn(`runtime host could not count what waits on a person: ${String(error)}`)
      return this.last
    }
    if (typeof read === 'number') return this.settle(read)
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
        if (!this.readAgain || this.closed) return
        this.readAgain = false
        this.tell()
      })
    return this.last
  }

  private stopSpacing(): void {
    this.movedMeanwhile = false
    if (this.spacing !== null) clearTimeout(this.spacing)
    this.spacing = null
  }

  private spaceTheNext(): void {
    this.spacing = setTimeout(() => {
      this.spacing = null
      if (this.movedMeanwhile) this.tell()
    }, WAITING_COUNT_SPACING_MS)
    this.spacing.unref()
  }

  private settle(count: number): number {
    this.spaceTheNext()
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
    this.armed = null
    this.stopSpacing()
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
