import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

/**
 * The buffered stream every Claude query double shares: `emit` queues a frame for the adapter's
 * reader, which waits when none is queued, and `end` (or `close`) finishes the stream.
 */
export class BufferedClaudeQuery {
  private resolve: ((value: IteratorResult<SDKMessage>) => void) | null = null
  private readonly buffer: SDKMessage[] = []
  private done = false

  emit(message: SDKMessage): void {
    if (this.resolve) {
      const resolve = this.resolve
      this.resolve = null
      resolve({ value: message, done: false })
      return
    }
    this.buffer.push(message)
  }

  end(): void {
    this.done = true
    if (this.resolve) {
      const resolve = this.resolve
      this.resolve = null
      resolve({ value: undefined as never, done: true })
    }
  }

  /** ⚑ Every frame was read, and the adapter is waiting for the next. */
  get drained(): boolean {
    return this.buffer.length === 0 && this.resolve !== null
  }

  close(): void {
    this.end()
  }

  protected frames(): AsyncIterator<SDKMessage> {
    return {
      next: (): Promise<IteratorResult<SDKMessage>> => {
        const queued = this.buffer.shift()
        if (queued) return Promise.resolve({ value: queued, done: false })
        if (this.done) return Promise.resolve({ value: undefined as never, done: true })
        return new Promise((resolve) => {
          this.resolve = resolve
        })
      },
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.frames()
  }
}
