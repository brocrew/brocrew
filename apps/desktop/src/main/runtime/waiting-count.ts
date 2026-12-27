import type { DesktopAttentionTarget } from '../../shared/desktop-attention'
import type { WaitingCountReading } from '../../shared/attention-signals'

export interface CountedWaiting extends WaitingCountReading {
  /** How many of them a person is asked: one that comes as other work moves on is still new. */
  readonly asked: number
  readonly unread: number
  readonly requests?: readonly DesktopAttentionTarget[]
}

/**
 * A count holds the window's reader for a while. It starts this long after the move, so what the
 * person's own act still reads, as an answer does, comes before it.
 */
const AFTER_A_MOVE_MS = 150

/**
 * 731 · **How much waits on the person, kept in the main process** — one number with one owner, read
 * by the Dock and by every window, with or without a window open.
 *
 * ⚑ The host composes it ({@link RuntimeHost.waitingOnAPerson}) from what it already holds; this class
 * only says *when*: a move of the person's queue marks it, and one read tells the composition root
 * if the number changed. Reads the window worker serves start `apartMs` apart, so many agents at
 * work don't keep it busy; what a person is asked, and their answer, is counted at once. The last
 * move is always counted. ⛔ It keeps no second copy: the number is what the last read said.
 */
export class WaitingCount {
  private last: CountedWaiting | null = null
  private armed: ReturnType<typeof setImmediate> | null = null
  /** The next read, waiting until it is due. */
  private later: ReturnType<typeof setTimeout> | null = null
  private laterAt = 0
  private readFrom = Number.NEGATIVE_INFINITY
  /** Something moved that may not wait for its turn. */
  private atOnce = false
  private closed = false
  /** A read served by the window worker is in flight; a move meanwhile reads once more after it. */
  private reading = false
  private readAgain = false
  /** One more try after a failed served read, until the next move: a failure stays failed a while. */
  private retried = false
  /** Nothing is read before the first tell, which waits for the first window to load. */
  private started = false

  constructor(
    private readonly read: () => CountedWaiting | Promise<CountedWaiting>,
    private readonly moved: (reading: CountedWaiting) => void,
    private readonly apartMs: () => number = () => 0,
    private readonly requestsRead?: (requests: readonly DesktopAttentionTarget[]) => void,
  ) {}

  /**
   * The person's queue (or what it is read from) moved: read a moment later once the next read is
   * due, or without waiting for that when `atOnce`.
   */
  mayHaveMoved(atOnce = false): void {
    this.retried = false
    if (this.closed || !this.started) return
    if (atOnce) this.atOnce = true
    this.readWhenDue()
  }

  private readWhenDue(): void {
    if (this.armed !== null) return
    const apart = this.apartMs()
    if (apart === 0) {
      this.armed = setImmediate(() => {
        this.armed = null
        this.tell()
      })
      return
    }
    const now = performance.now()
    const due = Math.max(now + AFTER_A_MOVE_MS, this.atOnce ? 0 : this.readFrom + apart)
    if (this.later !== null && this.laterAt <= due) return
    this.forgetTheLaterRead()
    this.laterAt = due
    this.later = setTimeout(() => {
      this.later = null
      this.tell()
    }, due - now)
  }

  private forgetTheLaterRead(): void {
    if (this.later !== null) clearTimeout(this.later)
    this.later = null
  }

  /** The number now, read once, and told if it, or the rows it could not read, are not as last told. */
  tell(): number | null {
    if (this.closed) return this.last?.count ?? null
    this.started = true
    if (this.reading) {
      this.readAgain = true
      return this.last?.count ?? null
    }
    this.atOnce = false
    this.readFrom = performance.now()
    let read: CountedWaiting | Promise<CountedWaiting>
    try {
      read = this.read()
    } catch (error) {
      console.warn(`runtime host could not count what waits on a person: ${String(error)}`)
      return this.last?.count ?? null
    }
    if (!('then' in read)) return this.settle(read)
    // Card 359 · served by the window worker: the number is told when the read settles, and the
    // last one stands meanwhile. A failed read keeps it and tries once more in its turn, not in a loop.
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
        this.readWhenDue()
      })
    return this.last?.count ?? null
  }

  private settle(reading: CountedWaiting): number {
    if (reading.requests !== undefined) this.requestsRead?.(reading.requests)
    const last = this.last
    if (
      last === null ||
      reading.count !== last.count ||
      reading.asked !== last.asked ||
      reading.unread !== last.unread ||
      Object.keys(reading.byConversation).length !== Object.keys(last.byConversation).length ||
      Object.entries(reading.byConversation).some(
        ([id, count]) => last.byConversation[id] !== count,
      )
    ) {
      this.last = reading
      this.moved(reading)
    }
    return reading.count
  }

  close(): void {
    this.closed = true
    if (this.armed !== null) clearImmediate(this.armed)
    this.armed = null
    this.forgetTheLaterRead()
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

interface Walked<Row extends { readonly piece: string }> {
  readonly rows: readonly Row[]
  readonly rowsUnread: number
  readonly ledgersSkipped?: number
}

/** The work list's other pieces beside its incidents, each once, and what none of the reads could read. */
export function theWorkListsPieces<Row extends { readonly piece: string }>(
  incidents: Walked<{ readonly piece: string }>,
  ...others: readonly Walked<Row>[]
) {
  const listed = new Set(incidents.rows.map((one) => one.piece))
  const undriven = others.flatMap(({ rows }) =>
    rows.filter(({ piece }) => {
      if (listed.has(piece)) return false
      listed.add(piece)
      return true
    }),
  )
  const unread = [incidents, ...others].reduce(
    (sum, walk) => sum + walk.rowsUnread + (walk.ledgersSkipped ?? 0),
    0,
  )
  return { undriven, unread }
}
