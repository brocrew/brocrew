import { type RuntimeEventSink } from '../conversation-caller'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { ListingReadFloor } from '../../database/index'
import type { WorkOutOf } from '../work-records'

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

function handBackTheMainProcess(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

interface CardReads {
  readonly roster: readonly AgentIdentity[]
  readonly askingForRules: ReadonlySet<string>
  /** Rows of the asks against agents' rules the read could not take: a reading that skipped any is short. */
  readonly asksUnread: number
  readonly nameOf?: (conversation: string) => string
  /** What each card's conversation gave that is still open, read once for the whole answer. */
  readonly given?: WorkOutOf
}

interface OneLook {
  readonly sink: RuntimeEventSink
  /** The same window's look this one took the place of, until this one's page is drawn. */
  before?: OneLook
  /** It failed: never put back in the place of a look that fails after it. */
  failed?: true
}

export { type CardReads, handBackTheMainProcess, type ListingReadFloor, notedInBoth, type OneLook }
