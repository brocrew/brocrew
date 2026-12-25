import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ClaudeQuery } from '@brobot2/runtime/claude'
import { BufferedClaudeQuery } from '../../../../packages/runtime/test/buffered-claude-query'
import { TheCliAnswersInOrder } from '../../../../packages/runtime/test/the-cli-answers-in-order'

/** The SDK's frame that starts a session in a folder. */
export const sdkInit = (id: string, cwd: string): SDKMessage =>
  ({ type: 'system', subtype: 'init', session_id: id, cwd }) as unknown as SDKMessage

/** The SDK's frame that ends a turn that went well. */
export const sdkResult = (): SDKMessage =>
  ({ type: 'result', subtype: 'success', is_error: false }) as unknown as SDKMessage

/** The SDK's frame for the assistant saying some text. */
export const sdkSays = (text: string): SDKMessage =>
  ({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  }) as unknown as SDKMessage

// A scripted stream with the same lifecycle controls used by the compaction fixtures.
export function scriptedClaudeQuery(
  wire: Pick<ClaudeQuery, 'close' | typeof Symbol.asyncIterator>,
  controls: Partial<
    Pick<ClaudeQuery, 'interrupt' | 'setPermissionMode' | 'supportedCommands'>
  > = {},
): ClaudeQuery {
  return {
    setPermissionMode: async () => {},
    interrupt: async () => {},
    ...controls,
    close: () => wire.close(),
    [Symbol.asyncIterator]: () => wire[Symbol.asyncIterator](),
  }
}

/**
 * A buffered stand-in for the Claude SDK's query. It counts each Stop and keeps every permission
 * mode the adapter asked for.
 */
export class ClaudeQueryDouble extends BufferedClaudeQuery {
  /** How many times the adapter asked the provider to stop — the proof a Stop is not a no-op. */
  interrupts = 0
  /** Every mode the adapter asked the SDK for — so "we told the provider" is checkable. */
  readonly modes: string[] = []
  /**
   * ⚑ F080: it reads what the adapter sends, says that it took it, and each `result` names the
   * message it answers.
   */
  readonly cli = new TheCliAnswersInOrder((frame) => this.emit(frame))

  async interrupt(): Promise<void> {
    this.interrupts += 1
  }
  async setPermissionMode(mode: string): Promise<void> {
    this.modes.push(mode)
  }

  override [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.cli.over(this.frames())
  }
}
