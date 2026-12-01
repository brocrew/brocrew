export const CALL_RECEIPT_TOOL = '__brocrew_cancel_and_wait'
export const CALL_RECEIPT_META = 'brocrewCallReceipt'
export const CALL_RECEIPT_CAPABILITY = 'brocrew-call-receipt-v2'
export const CALL_SLOTS = 64

export interface CallTicket {
  slot: number
  generation: number
}

type Terminal = 'ended' | 'never-started'
interface Running {
  generation: number
  controller: AbortController
  waiter?: (state?: Terminal) => void
}
type Entry = Running | { generation: number; state: Terminal }

function ticket(value: unknown): CallTicket {
  const id = value as Partial<CallTicket> | undefined
  if (
    !id ||
    typeof id.slot !== 'number' ||
    !Number.isInteger(id.slot) ||
    id.slot < 0 ||
    id.slot >= CALL_SLOTS ||
    typeof id.generation !== 'number' ||
    !Number.isSafeInteger(id.generation) ||
    id.generation < 1
  )
    throw new Error('Invalid call receipt')
  return { slot: id.slot, generation: id.generation }
}

export function confirmsCall(value: unknown, expected: CallTicket): boolean {
  const receipt = value as { id?: Partial<CallTicket>; state?: unknown } | null
  return (
    receipt?.id?.slot === expected.slot &&
    receipt.id.generation === expected.generation &&
    (receipt.state === 'ended' || receipt.state === 'never-started')
  )
}

/** Shared by every MCP connection to this physical plugin run. */
export class CallReceipts {
  private readonly slots: Entry[] = []

  async dispatch<T>(
    id: CallTicket,
    signal: AbortSignal,
    execute: (signal: AbortSignal) => Promise<T>,
  ) {
    const previous = this.slots[id.slot]
    if (previous && (previous.generation >= id.generation || 'controller' in previous))
      throw new Error('Call is no longer admitted')
    const running: Running = { generation: id.generation, controller: new AbortController() }
    this.slots[id.slot] = running
    try {
      return await execute(AbortSignal.any([signal, running.controller.signal]))
    } finally {
      this.slots[id.slot] = { generation: id.generation, state: 'ended' }
      running.waiter?.('ended')
    }
  }

  async cancel(id: CallTicket, signal: AbortSignal): Promise<Terminal> {
    const previous = this.slots[id.slot]
    if (!previous || ('state' in previous && previous.generation < id.generation)) {
      this.slots[id.slot] = { generation: id.generation, state: 'never-started' }
      return 'never-started'
    }
    if (previous.generation !== id.generation) throw new Error('Stale call receipt')
    if ('state' in previous) return previous.state
    previous.controller.abort()
    signal.throwIfAborted()
    // Replace a lost connection's waiter without retaining a chain on a long-running callback.
    previous.waiter?.()
    return new Promise<Terminal>((resolve, reject) => {
      const disconnected = () => finish()
      const finish = (state?: Terminal) => {
        signal.removeEventListener('abort', disconnected)
        if (previous.waiter === finish) delete previous.waiter
        if (state) resolve(state)
        else reject(new Error('Receipt connection closed'))
      }
      previous.waiter = finish
      signal.addEventListener('abort', disconnected, { once: true })
    })
  }
}

export async function withCallReceipt<T>(
  receipts: CallReceipts | undefined,
  params: { name: string; arguments?: Record<string, unknown>; _meta?: Record<string, unknown> },
  signal: AbortSignal,
  execute: (signal: AbortSignal) => Promise<T>,
) {
  if (receipts && params.name === CALL_RECEIPT_TOOL) {
    const id = ticket(params.arguments?.id)
    const state = await receipts.cancel(id, signal)
    return { content: [{ type: 'text' as const, text: JSON.stringify({ id, state }) }] }
  }
  const id = params._meta?.[CALL_RECEIPT_META]
  return receipts && id !== undefined
    ? receipts.dispatch(ticket(id), signal, execute)
    : execute(signal)
}
