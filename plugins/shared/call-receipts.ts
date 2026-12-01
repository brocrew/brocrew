export const CALL_RECEIPT_TOOL = '__brocrew_call_ended'
export const CALL_RECEIPT_META = 'brocrewCallId'
export const CALL_RECEIPT_CAPABILITY = 'brocrew-call-ended'
const CALL_ID = /^[a-f0-9]{32}$/

interface Pending {
  ended: Promise<void>
  finish(): void
  queried: boolean
}

/** A receipt is issued only after the tool callback's finally block has run. */
export class CallReceipts {
  private readonly calls = new Map<string, Pending>()

  begin(id: unknown, signal: AbortSignal): () => void {
    if (typeof id !== 'string' || !CALL_ID.test(id) || this.calls.has(id)) return () => {}
    let finish!: () => void
    const ended = new Promise<void>((resolve) => {
      finish = resolve
    })
    const pending = { ended, finish, queried: false }
    this.calls.set(id, pending)
    return () => {
      finish()
      if (!signal.aborted && !pending.queried) this.calls.delete(id)
    }
  }

  async ended(id: unknown): Promise<boolean> {
    if (typeof id !== 'string' || !CALL_ID.test(id)) return false
    const pending = this.calls.get(id)
    if (!pending) return false
    pending.queried = true
    await pending.ended
    if (this.calls.get(id) === pending) this.calls.delete(id)
    return true
  }
}
