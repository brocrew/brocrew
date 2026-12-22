import { EventEmitter } from 'node:events'
import type { ReaderWorker } from '../../src/main/db/reader-worker-lifetime'
import type {
  LimitsReadInput,
  LimitsReadResult,
} from '../../src/main/database/limits-read-protocol'

/**
 * A limits reader's worker that runs nothing: it says ready once it is listened to (again after an
 * exit, so a test may hand the same one back as the replacement), keeps each read it is sent, and
 * answers the last one when told. With `exitsWhenClosed`, a close message ends it at once; without
 * `saysReady`, it plays a worker whose database would not open.
 */
export class FakeLimitsWorker extends EventEmitter implements ReaderWorker {
  readonly calls: LimitsReadInput[] = []
  closes = 0
  private asked: number | undefined
  private answered = 0
  private exited = false
  private saidReady = false

  constructor(
    private readonly exitsWhenClosed = true,
    saysReady = true,
  ) {
    super()
    this.on('newListener', (event) => {
      if (event !== 'message' || !saysReady || this.saidReady) return
      this.saidReady = true
      this.exited = false
      queueMicrotask(() => this.emit('message', { type: 'ready' }))
    })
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
    this.saidReady = false
    this.emit('exit', code)
  }
}

/** A reading of nothing, answering `input`. */
export function aReadingFor(input: LimitsReadInput): LimitsReadResult {
  const walk = {
    walk: 'every-provider-wall-recently-recorded' as const,
    rows: [],
    ledgers: 0,
    rowsUnread: 0,
  }
  return {
    operation: input.operation,
    databaseEpoch: input.databaseEpoch,
    signInEpoch: input.signInEpoch,
    inputCapturedAt: input.capturedAt,
    readStartedAt: 11,
    snapshotPinStartedAt: 11,
    snapshotPinnedAt: 12,
    evaluatedAt: 13,
    readFinishedAt: 14,
    canonical: walk,
    display: walk,
    measured: { rows: 0, bytes: 0, statements: 1 },
  }
}
