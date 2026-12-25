import { shallowReactive } from 'vue'
import {
  HELD_MESSAGES_PER_READ,
  heldMessageState,
  type HeldMessage,
  type HeldMessageFate,
  type HeldMessageState,
} from '../../../shared/held-messages'
import { oneReadAtATime } from './one-read-at-a-time'
import { readOrNull } from './read-or-null'

export interface HeldMessages {
  /** What became of it, as last read; undefined until an answer lands. */
  fateOf(messageId: string): HeldMessageFate | undefined
  /** Asks about a message while a row shows it. Returns how to stop. */
  follow(message: HeldMessage): () => void
  /** A held message somewhere may have gone out or ended. */
  mayHaveMoved(): void
}

const SETTLED: ReadonlySet<HeldMessageState | undefined> = new Set<HeldMessageState | undefined>([
  'sent',
  'not-sent',
  'maybe-sent',
])

/**
 * The sender's row holds only that its message was held; what became of it is in the receiver's
 * rows. Asked for the rows on screen together, and never again once a message has gone or ended.
 */
export function createHeldMessages(
  read: (messages: readonly HeldMessage[]) => Promise<readonly HeldMessageFate[]>,
): HeldMessages {
  const fates = shallowReactive(new Map<string, HeldMessageFate>())
  const shown = new Map<string, { readonly message: HeldMessage; rows: number }>()

  const reread = oneReadAtATime(async () => {
    // Rows drawn together are asked about together.
    await Promise.resolve()
    const open = [...shown.values()]
      .map((one) => one.message)
      .filter((message) => !SETTLED.has(heldMessageState(fates.get(message.messageId))))
    for (let at = 0; at < open.length; at += HELD_MESSAGES_PER_READ) {
      const asked = open.slice(at, at + HELD_MESSAGES_PER_READ)
      const answer = await readOrNull(() => read(asked))
      // One that did not answer is asked again when something moves.
      asked.forEach(({ messageId }, index) => {
        const fate = answer?.[index]
        if (fate !== undefined) fates.set(messageId, fate)
      })
    }
  })

  return {
    fateOf: (messageId) => fates.get(messageId),
    follow(message) {
      const one = shown.get(message.messageId) ?? { message, rows: 0 }
      one.rows += 1
      shown.set(message.messageId, one)
      if (!SETTLED.has(heldMessageState(fates.get(message.messageId)))) void reread()
      return () => {
        one.rows -= 1
        if (one.rows === 0) shown.delete(message.messageId)
      }
    },
    mayHaveMoved() {
      if (shown.size > 0) void reread()
    },
  }
}
