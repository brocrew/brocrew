import type { UserTurnEvent } from '../../../shared/conversation-events'
import type { HandedPath } from '../../../shared/attachment-contracts'
import { rowOfHeldMessage, type QueuedMessage } from '../queued-message'
import type { HeldQueue } from './held-queue'
import type { HostedSession } from './hosted-session'
import type { SendBlock } from './send-block'
import type { WakeUpRuns } from './wake-up-runs'
import { aPersonsOwn } from './whose-words'

/** Said of a person's words that did not arrive, beside the way to put them back in the box. */
const THE_LINK_WAS_LOST_FIRST = 'the link to the server was lost first'

/** Said to whoever sent words that may have arrived, while this app finds out. */
export const HELD_UNTIL_THE_SERVER_SAYS =
  'The link to that server broke while this was being sent. BroCrew holds it and will settle it ' +
  "when the server is back. Don't send it again."

type OriginalAskPart = (
  facts: Pick<QueuedMessage, 'asks'>,
) => Pick<UserTurnEvent, 'originalOpening'>

interface UnsettledSendsHost {
  publishOurs: SendBlock['publishOurs']
  heldQueue(): Pick<HeldQueue, 'takeQueued' | 'endItUnsent'>
  originalAskPart: OriginalAskPart
  tellGiverOfItsUnstartedBrief: WakeUpRuns['tellGiverOfItsUnstartedBrief']
}

/** The turn held messages opened, alone or together, with the words and paths that went. */
export function theTurnTheyOpened(
  went: readonly {
    readonly queued: QueuedMessage
    readonly words: string
    readonly paths: readonly HandedPath[]
  }[],
  originalAskPart: OriginalAskPart,
): UserTurnEvent {
  const parts = went.map(({ queued, words, paths }) => ({
    text: words,
    ...(paths.length > 0 ? { attachments: [...paths] } : {}),
    ...queued.authorship,
    ...originalAskPart(queued),
    ...(queued.piece === undefined || queued.label === undefined
      ? {}
      : { piece: queued.piece, label: queued.label }),
    ...(queued.drives === undefined ? {} : { drives: queued.drives }),
  }))
  const [alone] = parts
  return {
    type: 'user_turn',
    ...(parts.length === 1 && alone !== undefined
      ? alone
      : {
          humanInitiated: went.some(({ queued }) => queued.authorship.humanInitiated === true),
          text: went.map(({ words }) => words).join('\n\n'),
          parts,
        }),
    ...(went.some(({ queued }) => queued.interrupting !== undefined)
      ? { askedForTheStop: true }
      : {}),
  }
}

/**
 * Messages held under the number they were on their way to a server with when the link to it was
 * lost. The server was asked: `took` is the number it took last, null for none, and absent when it
 * does not know. What arrived is recorded as sent. What did not goes back to the person who wrote
 * it, or, an agent's or this app's, into the queue once more.
 */
export function settleUnsettledSends(
  session: HostedSession,
  took: string | null | undefined,
  host: UnsettledSendsHost,
): void {
  const unsettled = session.mailbox.filter(({ sentAs }) => sentAs !== undefined)
  const arrived = unsettled.filter(({ sentAs }) => sentAs === took)
  if (arrived.length > 0) {
    for (const queued of arrived) host.heldQueue().takeQueued(session, queued)
    const went = arrived.map((queued) => ({
      queued,
      words: queued.text,
      paths: queued.attachments,
    }))
    const endings = arrived.map(({ id, text }) => ({
      type: 'message_unqueued' as const,
      messageId: id,
      reason: 'sent' as const,
      text,
    }))
    const turn = theTurnTheyOpened(went, host.originalAskPart)
    host.publishOurs(session, turn, undefined, undefined, undefined, undefined, endings)
  }
  for (const queued of unsettled) {
    if (arrived.includes(queued)) continue
    if (took === undefined) {
      host.heldQueue().endItUnsent(session, queued, { reason: 'handover' })
      host.tellGiverOfItsUnstartedBrief(session.id, queued, queued.id, 'handoff-unconfirmed')
    } else if (aPersonsOwn(queued)) {
      const detail = THE_LINK_WAS_LOST_FIRST
      host.heldQueue().endItUnsent(session, queued, { reason: 'abandoned', detail })
    } else {
      delete queued.sentAs
      queued.sendInProgress = false
      host.publishOurs(session, rowOfHeldMessage(queued))
    }
  }
}
