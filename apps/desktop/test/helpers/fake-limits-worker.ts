import { EventEmitter } from 'node:events'
import type { ReaderWorker } from '../../src/main/db/reader-worker-lifetime'
import type {
  LimitsReadInput,
  LimitsReadResult,
} from '../../src/main/database/limits-read-protocol'

/**
 * A limits reader's worker that runs nothing: it says ready, keeps each read it is sent, and
 * answers the last one when told. With `exitsWhenClosed`, a close message ends it at once; without
 * `saysReady`, it plays a worker whose database would not open.
 */
export class FakeLimitsWorker extends EventEmitter implements ReaderWorker {
  readonly calls: LimitsReadInput[] = []
  closes = 0
  private asked: number | undefined
  private answered = 0
  private exited = false

  constructor(
    private readonly exitsWhenClosed = true,
    saysReady = true,
  ) {
    super()
    if (saysReady) queueMicrotask(() => this.emit('message', { type: 'ready' }))
  }

  postMessage(message: { type: string; id?: number; request?: LimitsReadInput }): void {
    if (message.type === 'close') {
      this.closes++
      if (this.exitsWhenClosed) this.died(0)
      return
    }
    this.asked = message.id
    this.calls.push(message.request!)
  }

  readonly terminate = async () => 0

  /** The read it was sent and has not answered yet. */
  get pending(): LimitsReadInput | null {
    return this.calls.length > this.answered ? this.calls.at(-1)! : null
  }

  /** Answers the read it was sent last, with a reading or the engine's refusal. */
  answer(result: LimitsReadResult | { readonly refused: 'overflow' | 'failed' }): void {
    this.answered = this.calls.length
    this.emit('message', { type: 'read', id: this.asked, result })
  }

  died(code = 1): void {
    if (this.exited) return
    this.exited = true
    this.emit('exit', code)
  }
}
