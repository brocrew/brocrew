/**
 * 731 · **How much waits on the person, kept in the main process** — one number with one owner, read
 * by the Dock and by every window, with or without a window open.
 *
 * ⚑ The host composes it ({@link RuntimeHost.waitingOnAPerson}) from what it already holds; this class
 * only says *when*: a move of the person's queue marks it, and one read per turn of the loop tells
 * the composition root if the number changed. ⛔ It never reads on a clock, and it keeps no
 * second copy: the number is what the last read said.
 */
export class WaitingCount {
  private last: number | null = null
  private lastUnread = 0
  private armed: ReturnType<typeof setImmediate> | null = null
  private closed = false
  /** Nothing is read before the first tell, which waits for the first window to load. */
  private started = false

  constructor(
    private readonly read: () => number,
    private readonly moved: (count: number, unread: number) => void,
    /** How many rows the number just read could not read: zero for a complete read. */
    private readonly rowsUnread: () => number = () => 0,
  ) {}

  /** The person's queue (or what it is read from) moved: read once the loop has finished. */
  mayHaveMoved(): void {
    if (this.closed || !this.started || this.armed !== null) return
    this.armed = setImmediate(() => {
      this.armed = null
      this.tell()
    })
  }

  /** The number now, read once, and told if it, or the rows it could not read, are not as last told. */
  tell(): number | null {
    if (this.closed) return this.last
    this.started = true
    let count: number
    let unread: number
    try {
      count = this.read()
      unread = this.rowsUnread()
    } catch (error) {
      console.warn(`runtime host could not count what waits on a person: ${String(error)}`)
      return this.last
    }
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
  }
}

/** The pieces of the number, each from a read the host already makes. */
export interface WaitingParts {
  /** The queue's questions and decisions, the instruction asks, the server requests and the replies. */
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
