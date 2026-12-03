import { type RuntimeEventSink } from '../conversation-caller'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { ListingReadFloor } from '../../database/window-read-cache'

/**
 * `own`, whose notes also reach `answer`: a read that decides from what it alone could not read,
 * and is part of an answer that says how much it could not read.
 */
function notedInBoth(own: RowsUnread, answer: RowsUnread): RowsUnread {
  return {
    in: (sessionId) => {
      const mine = own.in(sessionId)
      const theirs = answer.in(sessionId)
      return (ordinal) => {
        mine(ordinal)
        theirs(ordinal)
      }
    },
    get count() {
      return own.count
    },
    get ledgersSkipped() {
      return own.ledgersSkipped
    },
  }
}

/**
 * ⚑ **D-037 · hand the main process back** between pages of a search — `setImmediate` and not
 * `await null`, `sweep.ts`'s reason: a resolved promise runs before anything else waiting does.
 */
function handBackTheMainProcess(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * ⚑ **D-017 · R11 — what every card in one answer is read against** — see
 * `RuntimeHost.cardReads`: the roster that names each conversation, and the conversations whose
 * asks against their rules wait on a person.
 */
interface CardReads {
  readonly roster: readonly AgentIdentity[]
  readonly askingForRules: ReadonlySet<string>
  /** Rows of the asks against agents' rules the read could not take: a reading that skipped any is short. */
  readonly asksUnread: number
  readonly nameOf?: (conversation: string) => string
}

/**
 * ⚑ **One window's look at a conversation nothing runs** — see {@link RuntimeHost.lookingAtItsRecord}.
 * A look takes back only its own, so it is an object of its own even for the same window.
 */
interface OneLook {
  readonly sink: RuntimeEventSink
  /** The same window's look this one took the place of, until this one's page is drawn. */
  before?: OneLook
  /** It failed: never put back in the place of a look that fails after it. */
  failed?: true
}

export { type CardReads, handBackTheMainProcess, type ListingReadFloor, notedInBoth, type OneLook }
