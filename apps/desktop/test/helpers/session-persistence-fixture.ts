import { RecordingSink as WindowSink } from '../lib/host-fixture'
import { sinkOwnerId } from '../../src/main/runtime/window-caller'
import type { RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import type { PromptUpdateBaseline } from '../../src/shared/human-answer-contracts'

/**
 * The window sink, the typed turn and the wait that the `session-persistence` test files share,
 * split from `session-persistence.test.ts` (1,384 lines).
 */
export function typedTurn(text: string, baseline?: PromptUpdateBaseline) {
  return {
    type: 'user_turn',
    text,
    humanInitiated: true,
    promptUpdates: {
      'memory:claude:': 'seen',
      'memory:codex:': 'seen',
      'memory:opencode:': 'seen',
      'memory-nudge': 'checked',
      ...baseline,
    },
  }
}

/** Records what the renderer was told, and when — so ordering against the DB is checkable. */
export class RecordingSink extends WindowSink {
  constructor(
    // The host uses the owner ID to recognise a window and attribute its turns to the person.
    ownerId = sinkOwnerId({ id: 1 }),
    private readonly log: string[] = [],
  ) {
    super(ownerId)
  }

  override send(message: RuntimeEventMessage): void {
    super.send(message)
    this.log.push(`publish:${message.ordinal}`)
  }
}

export async function waitFor(
  predicate: () => boolean,
  what: string,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${what}`)
}
