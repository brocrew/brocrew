import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  CALL_RECEIPT_CAPABILITY,
  CALL_SLOTS,
  CALL_RECEIPT_TOOL,
  confirmsCall,
  type CallTicket,
} from '../../../../../plugins/shared/call-receipts'

export function supportsCallReceipts(client: Client): boolean {
  return client.getServerCapabilities()?.experimental?.[CALL_RECEIPT_CAPABILITY] !== undefined
}

interface Slot {
  generation: number
  ticket?: CallTicket
  retry?: () => void
  closeWitness?: () => void
}

export class ReceiptSlots {
  private readonly slots: Slot[] = []
  private readonly exit = new AbortController()
  get signal() {
    return this.exit.signal
  }

  acquire(): CallTicket {
    this.signal.throwIfAborted()
    let slot = this.slots.findIndex((one) => !one.ticket)
    if (slot < 0) {
      if (this.slots.length === CALL_SLOTS) throw new Error('Plugin busy')
      slot = this.slots.push({ generation: 0 }) - 1
    }
    const entry = this.slots[slot]!
    entry.closeWitness?.()
    return (entry.ticket = { slot, generation: ++entry.generation })
  }

  release(id: CallTicket) {
    const slot = this.slots[id.slot]
    if (slot?.ticket === id) {
      delete slot.ticket
      delete slot.retry
    }
  }

  unreachable(id: CallTicket, retry: () => void) {
    const slot = this.slots[id.slot]
    if (slot?.ticket === id) slot.retry = retry
  }

  hasUnreachableReceipt() {
    return this.slots.some((slot) => !!slot.retry)
  }

  reconcile() {
    for (const slot of this.slots) {
      const retry = slot.retry
      if (retry) {
        delete slot.retry
        retry()
      }
    }
  }

  retireWitness(id: CallTicket, witness: Client, transport: StreamableHTTPClientTransport) {
    const entry = this.slots[id.slot]
    const close = () => {
      if (entry?.closeWitness === close) delete entry.closeWitness
      void witness.close().catch(() => undefined)
    }
    if (entry?.ticket !== id) return close()
    entry.closeWitness?.()
    entry.closeWitness = close
    // A lost session DELETE cannot hold positive callback evidence. Reuse or run exit
    // also closes the client if the peer never answers the cleanup request.
    void transport
      .terminateSession()
      .catch(() => undefined)
      .finally(close)
  }

  stopped() {
    this.exit.abort()
    for (const entry of this.slots) entry.closeWitness?.()
    this.slots.length = 0
  }
}

const physicalRuns = new WeakMap<Promise<void>, ReceiptSlots>()

export function receiptsForRun(exited: Promise<void>): ReceiptSlots {
  const prior = physicalRuns.get(exited)
  if (prior) return prior
  const slots = new ReceiptSlots()
  physicalRuns.set(exited, slots)
  void exited.then(
    () => slots.stopped(),
    () => undefined,
  )
  return slots
}

export async function queryCallReceipt(
  url: URL,
  credential: string,
  id: CallTicket,
  slots: ReceiptSlots,
) {
  const signal = slots.signal
  const witness = new Client({ name: 'brocrew-plugin-call-receipt', version: '2' })
  witness.onerror = () => undefined
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${credential}` }, redirect: 'error' },
  })
  try {
    await witness.connect(transport, { signal })
    const reply = await witness.callTool(
      { name: CALL_RECEIPT_TOOL, arguments: { id } },
      undefined,
      { signal },
    )
    const content = reply.content
    if (
      reply.isError ||
      !Array.isArray(content) ||
      content.length !== 1 ||
      content[0]?.type !== 'text' ||
      typeof content[0].text !== 'string'
    )
      return false
    return confirmsCall(JSON.parse(content[0].text), id)
  } catch {
    return false
  } finally {
    slots.retireWitness(id, witness, transport)
  }
}
