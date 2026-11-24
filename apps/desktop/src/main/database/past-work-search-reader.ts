import type { Worker } from 'node:worker_threads'
import type { Exchange, TranscriptRead, TranscriptTurn } from '../../shared/last-exchange'
import {
  pastWorkSearchResult,
  type PastWorkSearchResult,
  type PastWorkSource,
} from '../../shared/past-work-search'

interface AgentTranscriptSnapshot {
  readonly readAt: number
  readonly lastExchange: Exchange
  readonly turns: readonly TranscriptTurn[]
  readonly older: boolean
  readonly matched: number
}

export class PastWorkSearchReader {
  private readonly closing = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  private worker: Worker | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private exited: Promise<void> = Promise.resolve()
  private retiring: Promise<void> = Promise.resolve()
  private closeError: { error: unknown } | undefined
  private closed = false
  private queued = 0
  private serial = 0
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly start: (file: string, closing: SharedArrayBuffer) => Worker) {}

  read(source: PastWorkSource, caller: string, words: string): Promise<PastWorkSearchResult> {
    if (this.closed || this.queued >= 8)
      return Promise.resolve({ ok: false, reason: 'unavailable' })
    this.queued++
    return this.enqueue(() =>
      this.run(
        source.file,
        { source, caller, words },
        (result) => {
          const parsed = pastWorkSearchResult.safeParse(result)
          return parsed.success ? parsed.data : undefined
        },
        // A backstop for a worker that hangs without exiting: far above any search; its exit or
        // error ends the search sooner.
        180_000,
      ),
    )
      .catch(() => ({ ok: false, reason: 'unavailable' }) as const)
      .finally(() => {
        this.queued--
      })
  }

  readTranscript(
    file: string,
    session: string,
    query: TranscriptRead,
  ): Promise<AgentTranscriptSnapshot> {
    return this.enqueue(() =>
      this.run(file, { type: 'transcript', file, session, query }, (result) =>
        typeof result === 'object' && result !== null && 'lastExchange' in result
          ? (result as AgentTranscriptSnapshot)
          : undefined,
      ),
    )
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.tail.then(job)
    this.tail = result.catch(() => undefined)
    return result
  }

  private async run<T>(
    file: string,
    request: Readonly<Record<string, unknown>>,
    accept: (result: unknown) => T | undefined,
    deadlineMs?: number,
  ): Promise<T> {
    await this.retiring
    if (this.closed) throw new Error('The workspace reader is closed.')
    if (this.worker === undefined) {
      const opened = this.start(file, this.closing.buffer)
      this.worker = opened
      this.exited = new Promise<void>((resolve) => opened.once('exit', () => resolve()))
      opened.on('error', () => {
        this.retiring = this.exited
        this.requestClose(opened)
      })
      opened.once('exit', () => {
        if (this.worker === opened) this.worker = undefined
      })
    }
    const worker = this.worker
    const id = ++this.serial
    return await new Promise((resolve, reject) => {
      let finished = false
      const finish = (result?: T) => {
        if (finished) return
        finished = true
        clearTimeout(this.timer)
        worker.off('message', message)
        worker.off('error', failed)
        worker.off('exit', exited)
        if (result === undefined) reject(new Error('The workspace reader did not answer.'))
        else resolve(result)
      }
      const exited = () => {
        if (this.worker === worker) this.worker = undefined
        finish()
      }
      const failed = () => {
        this.retiring = this.exited
        finish()
        this.requestClose(worker)
      }
      const message = (value: unknown) => {
        if (
          typeof value !== 'object' ||
          value === null ||
          !('id' in value) ||
          value.id !== id ||
          !('result' in value)
        ) {
          failed()
          return
        }
        const result = accept(value.result)
        if (result === undefined) {
          failed()
          return
        }
        finish(result)
      }
      if (deadlineMs !== undefined) this.timer = setTimeout(failed, deadlineMs)
      worker.on('message', message)
      worker.once('error', failed)
      worker.once('exit', exited)
      try {
        worker.postMessage({ id, ...request })
      } catch {
        failed()
      }
    })
  }

  async close(): Promise<void> {
    this.closed = true
    Atomics.store(this.closing, 0, 1)
    const worker = this.worker
    if (worker !== undefined) {
      clearTimeout(this.timer)
      this.requestClose(worker)
      await this.exited
      if (this.worker === worker) this.worker = undefined
    }
    await this.tail
    if (this.closeError) throw this.closeError.error
  }

  private requestClose(worker: Worker): void {
    try {
      worker.postMessage({ type: 'close' })
    } catch (error) {
      this.closeError = { error }
    }
  }
}
