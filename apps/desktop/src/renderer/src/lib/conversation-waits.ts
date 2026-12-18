import type {
  ConversationWait,
  ConversationWaiting,
  HeldWork,
  WhatEachConversationIsWaitingOn,
} from '../../../shared/task-contracts'
import type { AgentState } from '../../../shared/agent-state-contracts'

import { waitsNotReadSays } from './rows-unread'
import { recordFacets, standingWord, stateForRecord } from './agent-state'
import type { SessionRecord } from './session-record'

/**
 * Three distinct states: no reading (null), a reading that omits this conversation, and a read
 * one. In a read one, `waiting: null` means nothing recorded is outstanding, though it may hide
 * a wait in a row the reading could not parse (rowsUnread).
 */
export type WaitReading =
  | { readonly known: 'nobody-has-looked' }
  | { readonly known: 'not-in-the-reading' }
  | { readonly known: 'read'; readonly waiting: ConversationWait | null }

export function waitReadingFor(
  reading: WhatEachConversationIsWaitingOn | null,
  conversation: string,
): WaitReading {
  if (reading === null) return { known: 'nobody-has-looked' }
  const row = reading.conversations.find((each) => each.conversation === conversation)
  if (row === undefined) return { known: 'not-in-the-reading' }
  return { known: 'read', waiting: theWaitAsTheHostOwesIt(row) }
}

/**
 * A row without `needsYou` was built without the host's verdict and falls back to its plain
 * `waiting`.
 */
function theWaitAsTheHostOwesIt(row: ConversationWaiting): ConversationWait | null {
  if (row.needsYou === undefined) return row.waiting
  if (row.needsYou) return 'waiting-on-a-person'
  if ((row.waitingOnTheAnswerOf ?? null) !== null) return 'waiting-on-an-answer'
  // A holder that stopped with the work still holds it: the giver is said as waiting on it.
  const workOut = (row.waitingOnTheWorkOf ?? []).length + (row.stoppedWork ?? []).length
  return workOut > 0 ? 'waiting-on-a-worker' : null
}

/** Read from the host's pushed state: the window holds no asker's ledger. */
export function whoItOwesIn(
  state: AgentState | null | undefined,
): readonly [string, ...string[]] | undefined {
  return state?.is === 'owes-an-answer' ? state.to : undefined
}

/**
 * Both absences and a `null` wait become `undefined` here; use waitReadingFor to tell them apart.
 */
export function theWaitIn(
  reading: WhatEachConversationIsWaitingOn | null,
  conversation: string,
): ConversationWait | undefined {
  const read = waitReadingFor(reading, conversation)
  return read.known === 'read' && read.waiting !== null ? read.waiting : undefined
}

export function theWorkIn(
  reading: WhatEachConversationIsWaitingOn | null,
  conversation: string,
): HeldWork | undefined {
  const row = reading?.conversations.find((each) => each.conversation === conversation)
  return row?.work ?? undefined
}

/**
 * Null unless the reading covers a conversation in `drawn`: a note under rows the reading did
 * not touch would describe the wrong rows.
 */
export function whatTheWaitsCouldNotRead(
  reading: WhatEachConversationIsWaitingOn | null,
  drawn: Iterable<string>,
): string | null {
  if (reading === null) return null
  for (const conversation of drawn) {
    if (waitReadingFor(reading, conversation).known === 'read') {
      return waitsNotReadSays(reading.rowsUnread, reading.ledgersSkipped)
    }
  }
  return null
}

/** The rail and attention cards read the same facets and state for a held conversation. */
export function heldFacetsAndState(
  record: SessionRecord,
  listed: AgentState | undefined,
  waits: WhatEachConversationIsWaitingOn | null,
) {
  const facets = recordFacets(
    record,
    theWaitIn(waits, record.sessionId),
    theWorkIn(waits, record.sessionId),
    whoItOwesIn(listed),
    listed,
  )
  return { facets, state: stateForRecord(record, listed) }
}

export function heldStandingWord(
  record: SessionRecord,
  listed: AgentState | undefined,
  waits: WhatEachConversationIsWaitingOn | null,
): string {
  const { facets, state } = heldFacetsAndState(record, listed, waits)
  return standingWord(facets, state)
}
