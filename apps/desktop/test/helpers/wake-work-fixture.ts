import type { PersistedEventInfo, TranscriptEvent } from '../../src/shared/conversation-events'
import type { PieceRow } from '../../src/shared/task-contracts'
import { derivePieces } from '../../src/shared/tasks'

/**
 * A synthetic ledger of one piece of work given by a giver, and the fold every reader composes from
 * it. Each call makes its own events and its own clock: ordinals start at zero, and the clock starts
 * at 7,001,000 and steps 1,000 per row.
 */
export function wakeWorkLedger() {
  let ordinal = 0
  let clock = 7_000_000

  const row = (event: TranscriptEvent): PersistedEventInfo => ({
    ordinal: ordinal++,
    at: (clock += 1_000),
    event,
  })

  const assigned: TranscriptEvent = {
    type: 'work_given',
    piece: 'work_7',
    label: 'W1.7',
    parent: 'work_root_ayo',
    givenBy: 'sess_ayo',
    title: 'Build the index',
    brief: 'build the index',
  }
  const aTurnOpens: TranscriptEvent = {
    type: 'user_turn',
    text: 'build the index',
    attribution: 'app_authored',
    relayedFrom: 'sess_ayo',
    says: 'note',
  }

  const theTask = (entries: TranscriptEvent[], backgroundWakesIt = true): PieceRow => {
    ordinal = 0
    clock = 7_000_000
    const found = derivePieces('sess_camille', entries.map(row), { backgroundWakesIt })[0]
    if (found === undefined) throw new Error('no piece was folded')
    return found
  }

  return { assigned, aTurnOpens, theTask }
}
