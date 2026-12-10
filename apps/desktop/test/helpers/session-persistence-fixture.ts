import { onTestFailed } from 'vitest'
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

/**
 * Waits until `predicate` holds, however long a slow machine takes: no deadline of its own, which
 * a loaded runner can outlast. A wait that never ends is ended by the test's own timeout, and the
 * failure says what it was waiting for.
 */
export async function waitFor(predicate: () => boolean, what: string): Promise<void> {
  let waiting = true
  onTestFailed(() => {
    if (waiting) console.error(`the test ended while waiting for ${what}`)
  })
  while (!predicate()) await new Promise((resolve) => setTimeout(resolve, 5))
  waiting = false
}
