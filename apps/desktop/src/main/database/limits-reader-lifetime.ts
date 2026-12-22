import { LimitsReadDemand } from '../db/limits-read-demand'
import { ReaderWorkerLifetime, type ReaderWorker } from '../db/reader-worker-lifetime'
import {
  limitsReadResult,
  LimitsReadUnavailable,
  type LimitsReadInput,
  type LimitsReadResult,
} from './limits-read-protocol'

type Context = Pick<LimitsReadInput, 'capturedAt' | 'signInChangedAt' | 'usage' | 'accountLives'>
/** A worker's answer: the reading, the engine's refusal, or why the worker gave none. */
type Answer =
  | LimitsReadResult
  | { readonly refused: 'overflow' | 'failed' }
  | { readonly unavailable: 'closed' | 'cancelled' | 'worker' | 'busy' }
type Change = {
  readonly why: 'scope' | 'unavailable' | 'closed'
  readonly databaseEpoch: number
  readonly signInEpoch: number
}

export interface LimitsReadObserver {
  before(input: LimitsReadInput): unknown
  completed(input: LimitsReadInput, result: LimitsReadResult, token: unknown): void
  scopeChanged?(change: Change): void
}

/** One worker per database lifetime, and one replacement; a new file is read once the old worker exits. */
export class LimitsReaderLifetime {
  private readonly demand: LimitsReadDemand
  private reader: ReaderWorkerLifetime<LimitsReadInput, null, Answer>
  private retiring: Promise<void> = Promise.resolve()
  private closed = false
  private operation = 0
  private databaseEpoch = 1
  private signInEpoch = 1
  private observer: LimitsReadObserver | undefined

  constructor(
    private file: string,
    private readonly start: (file: string) => ReaderWorker,
    private readonly changed: (change: Change) => void = () => {},
  ) {
    this.demand = new LimitsReadDemand((input) => this.execute(input))
    this.reader = this.aReader()
  }

  get scope() {
    return { databaseEpoch: this.databaseEpoch, signInEpoch: this.signInEpoch }
  }

  observeReads(observer: LimitsReadObserver): void {
    if (this.observer !== undefined || this.operation !== 0 || this.closed)
      throw new Error('Limits reader observation must be installed before its first demand')
    this.observer = observer
  }

  read(context: Context, signal?: AbortSignal, deadlineMs?: number): Promise<LimitsReadResult> {
    if (this.closed) return Promise.reject(new LimitsReadUnavailable('closed'))
    if (!Number.isSafeInteger(this.operation + 1))
      return Promise.reject(new LimitsReadUnavailable('failed'))
    return this.demand.read(
      { ...context, ...this.scope, operation: ++this.operation },
      signal,
      deadlineMs,
    )
  }

  signInChanged(): void {
    if (this.closed) return
    this.signInEpoch++
    this.demand.changeScope()
    this.notify('scope')
  }

  restore(file: string, replace: () => Promise<void> = async () => {}): Promise<void> {
    if (this.closed) return Promise.reject(new LimitsReadUnavailable('closed'))
    this.databaseEpoch++
    this.file = file
    this.demand.changeScope()
    this.notify('scope')
    const retired = this.retire()
    this.reader = this.aReader()
    this.retiring = retired.then(replace)
    return this.retiring
  }

  close(): Promise<void> {
    if (!this.closed) {
      this.closed = true
      this.demand.close()
      this.notify('closed')
    }
    return this.retire()
  }

  private aReader(): ReaderWorkerLifetime<LimitsReadInput, null, Answer> {
    const file = this.file
    return new ReaderWorkerLifetime<LimitsReadInput, null, Answer>(
      () => this.start(file),
      Date.now,
      () => undefined,
      {
        // The first worker and one replacement; after that every read fails until a restore.
        bounds: { restarts: 1, restartWindowMs: Infinity },
        unavailable: (cause) => ({ unavailable: cause }),
        replaces: () => false,
        accept: (result, input) => {
          if (typeof result === 'object' && result !== null && 'refused' in result)
            return result.refused === 'overflow' || result.refused === 'failed'
              ? { refused: result.refused }
              : undefined
          const parsed = limitsReadResult.safeParse(result)
          return parsed.success &&
            parsed.data.operation === input.operation &&
            parsed.data.databaseEpoch === input.databaseEpoch &&
            parsed.data.signInEpoch === input.signInEpoch &&
            parsed.data.inputCapturedAt === input.capturedAt
            ? parsed.data
            : undefined
        },
        failure: () => this.notify('unavailable'),
      },
    )
  }

  private matches(input: LimitsReadInput): boolean {
    return (
      !this.closed &&
      input.databaseEpoch === this.databaseEpoch &&
      input.signInEpoch === this.signInEpoch
    )
  }

  private async execute(input: LimitsReadInput): Promise<LimitsReadResult> {
    await this.retiring
    if (!this.matches(input)) throw new LimitsReadUnavailable('changed')
    let token: unknown
    try {
      token = this.observer?.before(input)
    } catch {
      token = undefined
    }
    const answer = await this.reader.read(input, null)
    if ('unavailable' in answer)
      throw new LimitsReadUnavailable(answer.unavailable === 'closed' ? 'closed' : 'failed')
    if ('refused' in answer) throw new LimitsReadUnavailable(answer.refused)
    const result = answer
    if (!this.matches(input)) throw new LimitsReadUnavailable('changed')
    try {
      if (this.demand.hasLiveSubscribers) this.observer?.completed(input, result, token)
    } catch {
      // A refused authority preparation cannot turn a completed display read into a failure.
    }
    return result
  }

  /** Resolves once the current worker has exited; a failed close message still waits for it. */
  private retire(): Promise<void> {
    const closing = this.reader.close().catch(() => {})
    this.retiring = Promise.all([this.retiring, closing]).then(() => {})
    return this.retiring
  }

  private notify(why: Change['why']): void {
    try {
      if (why !== 'unavailable') this.observer?.scopeChanged?.({ why, ...this.scope })
    } catch {
      // Display scope notification still follows a failed optional authority observer.
    }
    this.changed({ why, ...this.scope })
  }
}
