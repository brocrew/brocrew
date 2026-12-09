/** Live command output, held per session for on-demand reads. */

/** Per-command tail length, in code points. */
export const MAX_COMMAND_TAIL = 8_000

/** Evict by last write so reading an old tail cannot move it ahead of active output. */
export const MAX_COMMAND_TAILS = 32

/** A null read means no tail is held for that command; it says nothing about what it printed. */
export interface CommandTail {
  /** At most the last MAX_COMMAND_TAIL code points received, oldest first. */
  readonly text: string
  /** Code points cut off the front: a count, so the renderer can say how much is missing. */
  readonly dropped: number
  /**
   * Set when the provider reports the command ended, not inferred from silence; a later write
   * clears it.
   */
  readonly closed: boolean
}

export class CommandTails {
  private readonly tails = new Map<string, { text: string; dropped: number; closed: boolean }>()

  /** Sliced by code point so the cut cannot split a surrogate pair. */
  write(id: string, delta: string): void {
    if (id === '' || delta === '') return
    const held = this.tails.get(id)
    // Re-inserted rather than mutated in place, so the key moves to the back of the eviction order.
    if (held !== undefined) this.tails.delete(id)
    const joined = (held?.text ?? '') + delta
    const points = [...joined]
    const over = Math.max(0, points.length - MAX_COMMAND_TAIL)
    this.tails.set(id, {
      text: over === 0 ? joined : points.slice(over).join(''),
      dropped: (held?.dropped ?? 0) + over,
      // A delta after close reopens the tail: the provider is still producing.
      closed: false,
    })
    this.evict()
  }

  /** Keeps the tail readable after the end. Creates nothing for a command that never streamed. */
  close(id: string): void {
    const held = this.tails.get(id)
    if (held === undefined) return
    held.closed = true
  }

  read(id: string): CommandTail | null {
    const held = this.tails.get(id)
    return held === undefined
      ? null
      : { text: held.text, dropped: held.dropped, closed: held.closed }
  }

  clear(): void {
    this.tails.clear()
  }

  /** Read by tests. */
  get size(): number {
    return this.tails.size
  }

  private evict(): void {
    while (this.tails.size > MAX_COMMAND_TAILS) {
      const oldest = this.tails.keys().next()
      if (oldest.done === true) return
      this.tails.delete(oldest.value)
    }
  }
}
