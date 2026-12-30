import type { TranscriptEvent } from './conversation-events'
import type { PieceFold } from './piece-fold'
import type { PieceRows } from './piece-rows'
import { A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON } from './stalled-work'
import type { PieceRow, StoppedOnALimit, StoppedOnALogin, TaskStallCause } from './task-contracts'

type EndWithWorkOpen = (
  piece: string,
  cause: TaskStallCause,
  at: number,
  by: PieceRow['stalledBy'],
  stopped?: readonly string[],
  limit?: StoppedOnALimit,
  login?: StoppedOnALogin,
  aPersonWroteIt?: boolean,
  since?: number,
) => void

/** Holds a drive's ending while a queued message or a background command can carry it on. */
export function pieceHolds(
  from: PieceFold | undefined,
  pieceRows: PieceRows,
  backgroundWakesIt: boolean,
  endedWithItOpen: EndWithWorkOpen,
) {
  // Restore when a piece first waited on the person if their queued reply is taken back.
  const waitsOnWhoWroteSince = new Map(from?.waitsOnWhoWroteSince)
  /**
   * Messages waiting in this conversation's own queue, by id, each mapped to the piece it will
   * drive (or null for every open piece); a waiting message counts as driving work. Unnamed old
   * rows are not counted, or work could never stall.
   */
  const waitingToDriveIt = new Map(from?.waitingToDriveIt)
  const aWaitingMessageDrives = (piece: string, preservesPersonWait: boolean): boolean =>
    [...waitingToDriveIt.values()].some(
      ({ target, note }) =>
        (!preservesPersonWait || !note) && (target === null || target === piece),
    )
  /**
   * What a turn's end would have written for a piece while a queued message would drive it;
   * written later if no such message goes out. The row reads working meanwhile.
   */
  const heldForTheQueue = new Map(from?.heldForTheQueue)
  const holdsAPersonReply = (
    piece: string,
    held:
      { aPersonWroteIt?: boolean; by: PieceRow['stalledBy']; cause: TaskStallCause } | undefined,
  ): boolean => {
    const row = pieceRows.openRow(piece)
    return (
      row !== undefined &&
      row.giver !== null &&
      held?.aPersonWroteIt === true &&
      held.by === null &&
      A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON[held.cause]
    )
  }
  /**
   * Background work and scheduled wake-ups the provider reports; each level row replaces, never
   * merges.
   */
  const inTheBackground = new Map<string, string>(from?.inTheBackground)
  const scheduled = new Map<string, string>(from?.scheduled)
  /** Pieces a drive ended on while waking background work ran. */
  const heldForTheBackground = new Map(from?.heldForTheBackground)
  /**
   * Pieces released by finished background work while the provider's wake was still due; the
   * wake's drive judges them again, or a refused-login stop stalls them on the login.
   */
  const stalledAsItsWakeWasDue = new Map<string, number>(from?.stalledAsItsWakeWasDue)

  /**
   * The conversation was replaced, so nothing will leave the queue: write each held piece's ending
   * now.
   */
  const nothingWillDriveIt = (at: number): void => {
    for (const [piece, was] of heldForTheQueue) {
      if (pieceRows.openRow(piece)?.state === 'working') {
        endedWithItOpen(
          piece,
          was.cause,
          at,
          was.by,
          was.stopped,
          undefined,
          was.login,
          was.aPersonWroteIt === true,
          was.since,
        )
      }
    }
    heldForTheQueue.clear()
  }

  /**
   * A person's own queued words are their reply: pieces waiting on them go back to working, held
   * for the queue with their earlier ending, so their list does not ask for a reply they already
   * wrote.
   */
  const aReplyIsHeldFor = (target: string | null): void => {
    for (const [piece, held] of [...pieceRows.openRows()]) {
      if (held.state !== 'waiting-on-the-person-who-wrote') continue
      if (target !== null && target !== piece) continue
      const was = waitsOnWhoWroteSince.get(piece)
      if (was === undefined) continue
      heldForTheQueue.set(piece, {
        cause: was.cause,
        by: null,
        aPersonWroteIt: true,
        since: was.at,
      })
      pieceRows.rewrite(piece, { ...held, state: 'working' })
    }
  }

  /**
   * When no waking background work is left, the pieces it held end open; a later wake starts a new
   * drive.
   */
  const backgroundMoved = (
    at: number,
    /**
     * What a conversation's end stopped and its cause; held pieces stall on that, never on the
     * turn's own cause.
     */
    ended: {
      readonly cause: TaskStallCause
      readonly by: PieceRow['stalledBy']
      readonly stopped: readonly string[]
    } | null = null,
  ): void => {
    if (inTheBackground.size + scheduled.size > 0) return
    for (const [piece, was] of heldForTheBackground) {
      if (pieceRows.openRow(piece)?.state !== 'working') continue
      const why = ended ?? was
      // A message queued since, that will drive the piece, holds it instead.
      if (aWaitingMessageDrives(piece, ended === null && holdsAPersonReply(piece, was)))
        heldForTheQueue.set(piece, why)
      else {
        endedWithItOpen(
          piece,
          why.cause,
          at,
          why.by,
          ended?.stopped,
          undefined,
          ended === null ? was.login : undefined,
          ended === null && was.aPersonWroteIt === true,
        )
        if (ended === null && backgroundWakesIt) stalledAsItsWakeWasDue.set(piece, at)
      }
    }
    heldForTheBackground.clear()
  }

  const clearForDrive = (target: string | null, preservesPersonWait: boolean): void => {
    // Driving a piece drops its queue and background holds; the next drive end decides again.
    for (const holds of [heldForTheQueue, heldForTheBackground]) {
      for (const piece of target === null ? [...holds.keys()] : [target]) {
        if (!preservesPersonWait || !holdsAPersonReply(piece, holds.get(piece))) holds.delete(piece)
      }
    }
  }

  const hasPendingPersonReply = (piece: string): boolean =>
    holdsAPersonReply(piece, heldForTheQueue.get(piece)) ||
    holdsAPersonReply(piece, heldForTheBackground.get(piece))

  const messageLeft = (
    messageId: string,
    reason: Extract<TranscriptEvent, { type: 'message_unqueued' }>['reason'],
    at: number,
  ): void => {
    // A message that leaves unsent lets go of held work no remaining message drives. A sent one
    // lets go of nothing: several messages' endings precede the one turn that delivers them all.
    if (waitingToDriveIt.delete(messageId) && reason !== 'sent') {
      for (const [one, was] of [...heldForTheQueue]) {
        if (aWaitingMessageDrives(one, holdsAPersonReply(one, was))) continue
        heldForTheQueue.delete(one)
        if (pieceRows.openRow(one)?.state === 'working') {
          endedWithItOpen(
            one,
            was.cause,
            at,
            was.by,
            was.stopped,
            undefined,
            was.login,
            was.aPersonWroteIt === true,
            was.since,
          )
        }
      }
    }
  }

  const holdAfterDrive = (
    piece: string,
    ending: Parameters<typeof heldForTheQueue.set>[1],
    preservesPersonWait: boolean,
  ): boolean => {
    if (aWaitingMessageDrives(piece, preservesPersonWait)) {
      heldForTheQueue.set(piece, ending)
      return true
    }
    if (backgroundWakesIt && inTheBackground.size + scheduled.size > 0) {
      heldForTheBackground.set(piece, ending)
      return true
    }
    return false
  }

  return {
    waitsOnWhoWroteSince,
    waitingToDriveIt,
    heldForTheQueue,
    inTheBackground,
    scheduled,
    heldForTheBackground,
    stalledAsItsWakeWasDue,
    nothingWillDriveIt,
    aReplyIsHeldFor,
    backgroundMoved,
    clearForDrive,
    hasPendingPersonReply,
    messageLeft,
    holdAfterDrive,
  }
}
