import type { Readable, Writable } from 'node:stream'
import { encodeLine, LineReader, type AgentHostReply, type AgentHostRequest } from './remote-server'

export type RemoteOperation = (args: unknown, link: RemoteLink) => unknown

/** What a link that closed without a reason of its own says. */
export const LINK_INTERRUPTED = 'The server link was interrupted.'

export class RemoteCallError extends Error {
  constructor(
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

/** The existing request/reply envelope, in both directions on one bridge. */
export class RemoteLink {
  private nextId = 0
  private answered = false
  private readonly pending = new Map<
    number,
    {
      resolve(value: unknown): void
      reject(error: Error): void
    }
  >()
  private readonly operations = new Map<string, RemoteOperation>()
  private failure: Error | undefined
  private readonly closing = new Set<(error: Error) => void>()
  private closedResolve!: (error: Error) => void
  readonly closed = new Promise<Error>((resolve) => {
    this.closedResolve = resolve
  })

  constructor(
    input: Readable,
    private readonly output: Writable,
  ) {
    const lines = new LineReader()
    input.setEncoding('utf8')
    input.on('data', (chunk: string) => {
      for (const line of lines.push(chunk)) this.receive(line)
    })
    input.once('end', () => this.close())
    input.once('error', (error) => this.close(error))
    output.once('error', (error) => this.close(error))
  }

  handle(op: string, operation: RemoteOperation): () => void {
    this.operations.set(op, operation)
    return () => {
      // Its own answer only: the name may have been taken again since.
      if (this.operations.get(op) === operation) this.operations.delete(op)
    }
  }

  onClose(listener: (error: Error) => void): () => void {
    if (this.failure) listener(this.failure)
    else this.closing.add(listener)
    return () => {
      this.closing.delete(listener)
    }
  }

  /** Whether this connection has returned a reply to one of its calls. */
  get hasAnswered(): boolean {
    return this.answered
  }

  /** Whether it has ended, so nothing asked on it from now on leaves. */
  get isOver(): boolean {
    return this.failure !== undefined
  }

  /** Whether a call failed because this link was lost, not because the other end refused it. */
  lost(error: unknown): boolean {
    return this.failure !== undefined && error === this.failure
  }

  ask<T = unknown>(op: string, args?: unknown, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.failure) return Promise.reject(this.failure)
    const id = ++this.nextId
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        this.pending.delete(id)
        reject(signal?.reason)
      }
      signal?.addEventListener('abort', abort, { once: true })
      this.pending.set(id, {
        resolve: (value) => {
          signal?.removeEventListener('abort', abort)
          resolve(value as T)
        },
        reject: (error) => {
          signal?.removeEventListener('abort', abort)
          reject(error)
        },
      })
      this.output.write(encodeLine({ id, op, args }), (error) => {
        if (error) this.close(error)
      })
    })
  }

  /** Events need no waiter; their replies carry no result to retain. */
  tell(op: string, args?: unknown): void {
    if (!this.failure) this.output.write(encodeLine({ id: ++this.nextId, op, args }))
  }

  close(error = new Error(LINK_INTERRUPTED)): void {
    if (this.failure) return
    this.failure = error
    for (const waiting of this.pending.values()) waiting.reject(error)
    this.pending.clear()
    for (const listener of this.closing) listener(error)
    this.closing.clear()
    this.closedResolve(error)
    this.output.end()
  }

  private receive(line: string): void {
    let message: AgentHostRequest | AgentHostReply
    try {
      message = JSON.parse(line) as AgentHostRequest | AgentHostReply
      if (message === null || typeof message !== 'object') return
    } catch {
      return // SSH login scripts may write a greeting before the bridge starts.
    }
    if ('op' in message) {
      const { id, op, args } = message
      void Promise.resolve()
        .then(() => this.operations.get(op)!(args, this))
        .then(
          (value) => this.write({ id, ok: true, value }),
          (error: unknown) =>
            this.write({
              id,
              ok: false,
              error: error instanceof Error ? error.message : String(error),
              details: error instanceof RemoteCallError ? error.details : undefined,
            }),
        )
    } else {
      const waiting = this.pending.get(message.id)
      if (!waiting) return
      this.pending.delete(message.id)
      this.answered = true
      if (message.ok) waiting.resolve(message.value)
      else waiting.reject(new RemoteCallError(message.error, message.details))
    }
  }

  private write(message: Parameters<typeof encodeLine>[0]): void {
    if (!this.failure) this.output.write(encodeLine(message))
  }
}
