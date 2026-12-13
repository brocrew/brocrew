import '../helpers/runtimes-with-no-host'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeRuntime, type ClaudeQuery } from '../../src/claude'
import type { RuntimeEvent } from '../../src/index'
import { AsyncQueue } from '../../src/internal/async-queue'

export class FakeQuery implements ClaudeQuery {
  private readonly messages = new AsyncQueue<SDKMessage>()
  emit(message: Record<string, unknown>): void {
    this.messages.push(message as unknown as SDKMessage)
  }
  end(): void {
    this.messages.close()
  }
  async interrupt(): Promise<unknown> {
    return undefined
  }
  close(): void {
    this.messages.close()
  }
  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.messages[Symbol.asyncIterator]()
  }
}

/**
 * A Claude session over a {@link FakeQuery}: starts it, collects its events, sends `firstFrame`
 * and waits until the adapter has read it, then hands back the options the adapter built.
 */
export async function startedOnAFakeQuery(firstFrame: Record<string, unknown>): Promise<{
  fq: FakeQuery
  options: Options
  events: RuntimeEvent[]
  consumer: Promise<void>
  handle: { close(): Promise<void> }
}> {
  const fq = new FakeQuery()
  let captured: Options | undefined
  const runtime = new ClaudeRuntime(
    (params) => {
      captured = params.options
      return fq
    },
    async () => true,
  )
  const handle = await runtime.start({ cwd: '/tmp/x', providerHome: '/tmp/x/home' })
  const events: RuntimeEvent[] = []
  const consumer = (async () => {
    for await (const event of handle.events()) events.push(event)
  })()
  fq.emit(firstFrame)
  // The first frame has to be consumed before a hook is driven, or the empty level races the
  // payload and the ORDER a test asserts becomes a coin toss.
  await new Promise((resolve) => setTimeout(resolve, 20))
  if (!captured) throw new Error('query factory never called')
  return { fq, options: captured, events, consumer, handle }
}
