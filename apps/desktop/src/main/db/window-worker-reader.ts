import type { Worker } from 'node:worker_threads'
import {
  takesAFoldToken,
  wholeFoldsMade,
  windowReadQuery,
  windowReadResult,
  type WindowReadQuery,
  type WindowReadResult,
  type WindowStoreReader,
} from '../database/window-read-protocol'
import {
  WINDOW_READ_BOUNDS,
  WindowReadUnavailable,
  windowReadFailure,
} from '../database/window-reads'
import { isPlainRecord } from '@brobot2/runtime/wire-values'
import { ReceivedAnswers } from '../../shared/answer-repeats'
import { aPersonIsAsking } from '../window-read-askers'

const monotonicUs = () => Number(process.hrtime.bigint() / 1_000n)

type ReadTiming = {
  readonly enqueuedUs: number
  phase: 'enqueued' | 'posted' | 'start' | 'end'
  cancelled: boolean
}

type TimingPhase = 'enqueue' | 'post' | 'start' | 'end' | 'cancel' | 'release' | 'busy'
export type TimingReport = (phase: TimingPhase, facts: Record<string, unknown>) => void

type Pending = {
  readonly kind: WindowReadQuery['kind']
  readonly resolve: (result: WindowReadResult) => void
  readonly reject: (error: unknown) => void
  readonly cleanUp: () => void
  readonly cancel: () => void
  readonly timing?: ReadTiming
}

/**
 * The reads that take the worker a good part of a second: the rest take tens of milliseconds. One
 * of these kept waiting here, while another is sent, lets a small read asked meanwhile go ahead of
 * it.
 */
const HEAVY_WINDOW_READS: ReadonlySet<WindowReadQuery['kind']> = new Set([
  'incidents',
  'listing',
  'open-requests',
  'routes',
])

/** The worker operations used by the reader; subscribing does not use the fluent return value. */
export interface WindowReadWorker {
  on(event: 'message', listener: (message: unknown) => void): void
  on(event: 'error', listener: (error: Error) => void): void
  on(event: 'exit', listener: (code: number) => void): void
  postMessage: Worker['postMessage']
  terminate: Worker['terminate']
}

/** Owns one worker until confirmed exit, with a bounded queue and no synchronous fallback. */
export class WindowWorkerReader implements WindowStoreReader {
  private readonly ready: Promise<void>
  private resolveReady!: () => void
  private rejectReady!: (error: unknown) => void
  private readonly exited: Promise<void>
  private resolveExit!: () => void
  private readonly pending = new Map<number, Pending>()
  /** The last listing, routes and incidents answers, whose rows the next one may name. */
  private readonly received = new ReceivedAnswers()
  /** The heavy reads sent and not yet answered. */
  private readonly heavyInWorker = new Set<number>()
  /** Heavy reads kept back while one is sent, in the order they were asked. */
  private readonly heavyKeptBack: { readonly id: number; readonly send: () => void }[] = []
  /**
   * The worker runs one read at a time, so the reads sent wait here, not in its message queue, and
   * one a person's window or phone asked for goes ahead of every other that has not started.
   */
  private readonly toWorker: {
    readonly id: number
    readonly forThePerson: boolean
    readonly post: () => void
  }[] = []
  /** The read the worker is running. */
  private inWorker: number | undefined
  private nextId = 0
  private closed = false
  private failed = false
  private failureCause: string | undefined
  private closeError: { error: unknown } | undefined
  private terminating = false
  private readonly reportTiming?: TimingReport

  constructor(
    private readonly worker: WindowReadWorker,
    reportTiming?: TimingReport,
  ) {
    if (reportTiming !== undefined) {
      this.reportTiming = (phase, facts) => {
        try {
          reportTiming(phase, facts)
        } catch {
          // Debug output must never change a read's outcome.
        }
      }
    }
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve
      this.rejectReady = reject
    })
    void this.ready.catch(() => {})
    this.exited = new Promise((resolve) => {
      this.resolveExit = resolve
    })
    worker.on('message', (message: unknown) => this.receive(message))
    worker.on('error', (error) => this.fail(error.message))
    worker.on('exit', (code) => {
      this.failureCause ??= `The window reader exited with code ${code}.`
      this.failed = true
      this.rejectReady(new WindowReadUnavailable('unavailable', undefined, this.failureCause))
      for (const [id, one] of this.pending) {
        one.cleanUp()
        one.reject(new WindowReadUnavailable('unavailable', undefined, this.failureCause))
        this.reportTiming?.('release', { id, kind: one.kind, atUs: monotonicUs(), outcome: 'exit' })
      }
      this.pending.clear()
      this.resolveExit()
    })
  }

  get whenExited(): Promise<void> {
    return this.exited
  }

  async read(input: WindowReadQuery, signal?: AbortSignal): Promise<WindowReadResult> {
    if (this.closed || this.failed)
      throw new WindowReadUnavailable('unavailable', undefined, this.failureCause)
    if (this.pending.size >= WINDOW_READ_BOUNDS.pending) {
      if (this.reportTiming !== undefined) {
        const atUs = monotonicUs()
        const owners = [...this.pending].map(([id, { kind, timing }]) => ({
          id,
          kind,
          phase: timing?.phase,
          cancelled: timing?.cancelled,
          ageUs: timing === undefined ? undefined : atUs - timing.enqueuedUs,
        }))
        this.reportTiming('busy', { atUs, owners })
      }
      throw new WindowReadUnavailable('busy')
    }
    const query = windowReadQuery.parse(input)
    if (signal?.aborted)
      throw new WindowReadUnavailable('unavailable', undefined, this.failureCause)
    if (!Number.isSafeInteger(this.nextId + 1))
      throw new WindowReadUnavailable('unavailable', undefined, this.failureCause)
    const id = ++this.nextId
    const forThePerson = aPersonIsAsking()
    const timing: ReadTiming | undefined =
      this.reportTiming === undefined
        ? undefined
        : { enqueuedUs: monotonicUs(), phase: 'enqueued', cancelled: false }
    // The caller can set this flag while the worker is inside synchronous SQLite.
    const flag = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
    let posted = false
    const cleanUp = () => signal?.removeEventListener('abort', abandoned)
    const abandoned = () => {
      Atomics.store(flag, 0, 1)
      if (timing !== undefined && !timing.cancelled) {
        timing.cancelled = true
        this.reportTiming?.('cancel', { id, kind: query.kind, atUs: monotonicUs(), posted })
      }
      // Only an unposted job releases its permit here; a native job must first answer or exit.
      if (!posted) {
        const pending = this.pending.get(id)
        this.pending.delete(id)
        const keptBack = this.heavyKeptBack.findIndex((one) => one.id === id)
        if (keptBack >= 0) this.heavyKeptBack.splice(keptBack, 1)
        const sent = this.toWorker.findIndex((one) => one.id === id)
        if (sent >= 0) this.toWorker.splice(sent, 1)
        cleanUp()
        pending?.reject(new WindowReadUnavailable('unavailable', undefined, this.failureCause))
        if (pending !== undefined)
          this.reportTiming?.('release', {
            id,
            kind: query.kind,
            atUs: monotonicUs(),
            outcome: 'cancelled-unposted',
          })
        if (this.heavyInWorker.has(id)) this.heavyAnswered(id)
      }
    }
    const result = new Promise<WindowReadResult>((resolve, reject) => {
      this.pending.set(id, {
        kind: query.kind,
        resolve,
        reject,
        cleanUp,
        cancel: abandoned,
        timing,
      })
    })
    if (timing !== undefined)
      this.reportTiming?.('enqueue', {
        id,
        kind: query.kind,
        atUs: timing.enqueuedUs,
        // Whether a read that may reuse kept folds was sent with its token (1514).
        ...(takesAFoldToken(query) ? { token: query.reuse !== undefined } : {}),
      })
    void result.catch(() => {})
    signal?.addEventListener('abort', abandoned, { once: true })
    const post = () => {
      posted = true
      this.inWorker = id
      const postUs = timing === undefined ? undefined : monotonicUs()
      this.worker.postMessage({
        type: 'read',
        id,
        query,
        cancellation: flag.buffer,
      })
      if (timing !== undefined) {
        timing.phase = 'posted'
        this.reportTiming?.('post', { id, kind: query.kind, atUs: postUs })
      }
    }
    const send = () => {
      if (HEAVY_WINDOW_READS.has(query.kind)) this.heavyInWorker.add(id)
      const behindThePersons = this.toWorker.findIndex((one) => !one.forThePerson)
      this.toWorker.splice(
        forThePerson && behindThePersons >= 0 ? behindThePersons : this.toWorker.length,
        0,
        { id, forThePerson, post },
      )
      this.sendNext()
    }
    void this.ready
      .then(() => {
        if (!this.pending.has(id)) return
        if (this.closed || this.failed)
          throw new WindowReadUnavailable('unavailable', undefined, this.failureCause)
        if (HEAVY_WINDOW_READS.has(query.kind) && this.heavyInWorker.size > 0 && !forThePerson)
          this.heavyKeptBack.push({ id, send })
        else send()
      })
      .catch((error: unknown) => {
        if (!this.closed) this.fail(error instanceof Error ? error.message : String(error))
      })
    return result
  }

  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true
      for (const one of this.pending.values()) one.cancel()
      this.rejectReady(new WindowReadUnavailable('unavailable', undefined, this.failureCause))
      this.retire()
    }
    await this.exited
    if (this.closeError) throw this.closeError.error
  }

  private receive(incoming: unknown): void {
    if (!isPlainRecord(incoming)) {
      this.fail()
      return
    }
    const message = incoming
    if (this.reportTiming !== undefined && message.type === 'debug-window-read-timing') {
      const { id, phase, atUs } = message
      if (
        typeof id !== 'number' ||
        typeof atUs !== 'number' ||
        !Number.isSafeInteger(atUs) ||
        atUs < 0 ||
        (phase !== 'start' && phase !== 'end')
      )
        return
      const pending = this.pending.get(id)
      if (pending?.timing === undefined) return
      if (pending.timing.phase !== (phase === 'start' ? 'posted' : 'start')) return
      pending.timing.phase = phase
      const whole = phase === 'end' ? wholeFoldsMade.safeParse(message.whole) : undefined
      this.reportTiming(phase, {
        id,
        kind: pending.kind,
        atUs,
        ...(whole?.success === true
          ? {
              whole: {
                folds: whole.data.folds,
                ms: whole.data.ms,
                top: whole.data.top.map(([kind, sessionId, ms]) => `${kind} ${sessionId} ${ms} ms`),
              },
            }
          : {}),
      })
      return
    }
    if (message.type === 'ready') {
      if (!this.closed && !this.failed) this.resolveReady()
      return
    }
    if (message.type === 'unavailable') {
      this.fail(typeof message.cause === 'string' ? message.cause : undefined)
      return
    }
    if (typeof message.id !== 'number') {
      this.fail()
      return
    }
    const receivedUs = this.reportTiming === undefined ? undefined : monotonicUs()
    // The worker is free: the next read goes to it before this answer is taken in.
    if (message.id === this.inWorker) {
      this.inWorker = undefined
      this.sendNext()
    }
    const pending = this.pending.get(message.id)
    // A numbered answer is taken in even when nobody waits for it any more: the next may name its
    // rows (1516). Only the rows posted are validated; those put back were when they came (1586).
    const taking =
      message.type === 'read' &&
      !this.failed &&
      (pending !== undefined || message.seq !== undefined)
    const parsed = taking ? windowReadResult.safeParse(message.result) : undefined
    const answer = parsed?.success
      ? this.received.restore(parsed.data, message.seq, message.repeats)
      : undefined
    if (answer !== undefined) this.received.received(answer, message.seq)
    if (pending === undefined || this.failed) {
      // An answer that could not be put back leaves the next ones unreadable: start again.
      if (taking && answer === undefined) this.fail()
      return
    }
    if (message.type === 'failed') {
      this.pending.delete(message.id)
      pending.cleanUp()
      const failure = windowReadFailure.safeParse(message.reason)
      pending.reject(
        new WindowReadUnavailable(
          'failed',
          failure.success ? failure.data : 'worker-read-failed',
          typeof message.cause === 'string' ? message.cause : undefined,
        ),
      )
      this.reportTiming?.('release', {
        id: message.id,
        kind: pending.kind,
        atUs: monotonicUs(),
        receivedUs,
        outcome: 'failed',
      })
      this.heavyAnswered(message.id)
      return
    }
    if (message.type !== 'read' || answer === undefined || answer.kind !== pending.kind) {
      this.fail()
      return
    }
    this.pending.delete(message.id)
    pending.cleanUp()
    if (this.closed)
      pending.reject(new WindowReadUnavailable('unavailable', undefined, this.failureCause))
    else pending.resolve(answer as WindowReadResult)
    this.reportTiming?.('release', {
      id: message.id,
      kind: pending.kind,
      atUs: monotonicUs(),
      receivedUs,
      outcome: 'read',
    })
    this.heavyAnswered(message.id)
  }

  /**
   * A heavy read was answered: the next one kept back is sent, after every small read sent
   * meanwhile and before any asked later, so it waits for one heavy read and no more.
   */
  private heavyAnswered(id: number): void {
    this.heavyInWorker.delete(id)
    while (this.heavyInWorker.size === 0) {
      const next = this.heavyKeptBack.shift()
      if (next === undefined) return
      if (!this.pending.has(next.id) || this.closed || this.failed) continue
      next.send()
    }
  }

  private sendNext(): void {
    while (this.inWorker === undefined && !this.closed && !this.failed) {
      const next = this.toWorker.shift()
      if (next === undefined) return
      if (!this.pending.has(next.id)) continue
      try {
        next.post()
      } catch (error) {
        this.fail(error instanceof Error ? error.message : String(error))
        return
      }
    }
  }

  private fail(cause?: string): void {
    this.failureCause ??= cause
    this.failed = true
    this.rejectReady(new WindowReadUnavailable('unavailable', undefined, this.failureCause))
    for (const pending of this.pending.values()) {
      pending.cancel()
      pending.reject(new WindowReadUnavailable('unavailable', undefined, this.failureCause))
    }
    this.retire()
  }

  private retire(): void {
    if (this.terminating) return
    this.terminating = true
    try {
      this.worker.postMessage({ type: 'close' })
    } catch (error) {
      this.closeError = { error }
    }
  }
}

/** A failed reader may be replaced once, after exit proves its native connection is gone. */
export class WindowReaderLifetime implements WindowStoreReader {
  private owned: WindowWorkerReader | undefined
  private closed = false
  private created = 0
  private lastCause: string | undefined

  constructor(private readonly start: () => WindowWorkerReader) {}

  async read(input: WindowReadQuery, signal?: AbortSignal): Promise<WindowReadResult> {
    const query = windowReadQuery.parse(input)
    if (this.closed) throw new WindowReadUnavailable()
    if (this.owned === undefined) {
      if (this.created >= 2) throw new WindowReadUnavailable('restart', undefined, this.lastCause)
      this.created++
      let reader: WindowWorkerReader
      try {
        reader = this.start()
      } catch (error) {
        this.lastCause = error instanceof Error ? error.message : String(error)
        throw new WindowReadUnavailable(
          'unavailable',
          undefined,
          error instanceof Error ? error.message : String(error),
        )
      }
      this.owned = reader
      void reader.whenExited.then(() => {
        if (this.owned === reader) this.owned = undefined
      })
    }
    try {
      return await this.owned.read(query, signal)
    } catch (error) {
      if (error instanceof WindowReadUnavailable) this.lastCause = error.readCause ?? error.message
      throw error
    }
  }

  async close(): Promise<void> {
    this.closed = true
    await this.owned?.close()
  }
}
