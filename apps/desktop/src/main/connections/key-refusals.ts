/** What a turn or a check said of a saved key. */
export type KeyAnswer = 'unpaid' | 'rejected' | 'worked'

/**
 * Which saved key each connection was last refused, by the key's `setAt`, so a key saved since is
 * never the one refused. Kept only while the app runs: after a restart a key reads as ready until a
 * turn or a check refuses it again.
 */
export class KeyRefusals {
  /** Refused because its account can't pay, and when. */
  private readonly unpaid = new Map<string, { readonly setAt: number; readonly at: number }>()
  private readonly rejected = new Map<string, number>()

  /** Records an answer about the key saved at `setAt`; says whether the standing changed. */
  note(connectionId: string, setAt: number, answer: KeyAnswer, at: number): boolean {
    if (answer === 'worked') return this.forget(connectionId)
    if (answer === 'rejected') {
      if (this.rejected.get(connectionId) === setAt) return false
      this.rejected.set(connectionId, setAt)
      return true
    }
    const held = this.unpaid.get(connectionId)
    this.unpaid.set(connectionId, { setAt, at })
    return held?.setAt !== setAt
  }

  /** Whether any refusal is held for this connection. */
  holds(connectionId: string): boolean {
    return this.unpaid.has(connectionId) || this.rejected.has(connectionId)
  }

  /** What is held against the key saved at `setAt`. */
  against(
    connectionId: string,
    setAt: number | null,
  ): { readonly rejected: boolean; readonly unpaidAt?: number } {
    const unpaid = this.unpaid.get(connectionId)
    return {
      rejected: setAt !== null && this.rejected.get(connectionId) === setAt,
      ...(unpaid !== undefined && unpaid.setAt === setAt ? { unpaidAt: unpaid.at } : {}),
    }
  }

  /** The provider takes the key again; says whether it had been rejected. */
  accepted(connectionId: string): boolean {
    return this.rejected.delete(connectionId)
  }

  /** Lets go of what is held; says whether anything was. */
  forget(connectionId: string): boolean {
    const unpaid = this.unpaid.delete(connectionId)
    const rejected = this.rejected.delete(connectionId)
    return unpaid || rejected
  }
}
