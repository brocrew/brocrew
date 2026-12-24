import type { TurnEnding } from '@brobot2/shared'
import { type WhatItsSenderLost, whatItsSenderLost } from '../shared/held-words-lost'

/**
 * # What a restart does with what it finds
 *
 * The one place that decides what becomes of work and words after the app stopped: which held
 * messages are abandoned or handed over and who is told they were lost, which open pieces the
 * launch names as restarted, and which cut turns are continued. Each verdict is a plain function
 * of facts. Storage reads the facts and writes the events a verdict returns; the runtime host
 * gathers what is live and carries out the starts. Neither chooses.
 *
 * ⛔ No I/O here, and no store or runtime import.
 */

/** How a turn the app cut came to be cut. */
type CutKind = 'quit' | 'crash' | 'program' | 'limit'

/** Why a cut turn is not continued, as far as this module says. */
type NotContinued =
  | 'start-uncertain'
  | 'never-queued'
  | 'handover-uncertain'
  | 'blocked'
  | 'too-old'
  | 'not-cut'
  | 'overtaken'
  | 'continued-twice'
  | 'account-not-known'
  | 'a-service'

/** The state a cut record is left in by a verdict here: waiting to be continued, or ended. */
type CutStateVerdict = 'pending' | { readonly ended: NotContinued }

/** What a verdict reads of a kept cut. */
interface CutFacts {
  readonly kind: CutKind
  readonly turn: string
  readonly generation: number
  readonly cutAt: number
  readonly resetsAt?: number
  readonly inARow?: number
  readonly expected: string | null
  readonly state: unknown
}

/** Why a message a restart abandoned says it was never sent. */
export const A_RESTART_LEFT_THE_MESSAGE_WAITING =
  'the app stopped while this message was still waiting to be sent'

/** Why a message says it ended when its conversation stopped while the message was going out. */
export const A_STOP_CUT_THE_MESSAGE_GOING_OUT =
  'the conversation stopped while this message was already being sent, so it may ' +
  'have reached the agent — nothing can come back either way'

/** Why a message says it ended where another conversation took its receiver's place. */
export const THE_MESSAGE_WENT_TO_ITS_REPLACEMENT =
  'this conversation could never be reopened, so it went to the conversation that took its place'

/** How long before a launch a turn this app cut may have been cut, for the launch to continue it. */
const A_CUT_TURN_IS_CONTINUED_WITHIN_MS = 60 * 60_000

/**
 * How many automatic continuations of one conversation may come in a row, whatever cut each turn:
 * a third cut waits for a person.
 */
export const AUTOMATIC_CONTINUATIONS_IN_A_ROW = 2

export function continuationsInARow(before: CutFacts | undefined, aContinuation: boolean): number {
  if (!aContinuation) return 0
  return before?.state === 'sent' ? (before.inARow ?? 0) + 1 : 1
}

export function theTurnWasCut(kind: CutKind, turn: TurnAsItEnded, generation: number): boolean {
  if (turn.generation !== generation || turn.stopAsked) return false
  switch (kind) {
    case 'quit':
      // A quit kept this turn only because it was running with no stop asked, so a provider's own
      // interruption of it while the app closed it is the quit's doing as much as the app's word.
      return turn.ending === 'unknown' || turn.ending === 'interrupted'
    case 'crash':
      return turn.ending === 'unknown'
    case 'program':
      return (
        !turn.refused &&
        !turn.endedOnALimit &&
        (turn.ending === 'unknown' || (turn.ending === 'failed' && turn.theAppsWord))
      )
    case 'limit':
      return !turn.refused && turn.endedOnALimit
  }
}

/**
 * What stands for an account whose reading failed, ran out of time or was not finished: not a
 * provider that answered and named none (`null`). It names no account and equals no name.
 */
export const THE_ACCOUNT_READING_FAILED = 'the-account-reading-failed'

/**
 * The account a life's reading came to: a name, `null` when the provider answered and named none,
 * and the failed value when no reading was kept, because it was not finished.
 */
export function theAccountItReadAs(reading: string | null | undefined): string | null {
  return reading === undefined ? THE_ACCOUNT_READING_FAILED : reading
}

/**
 * Whether a life launching now is on the account a turn was cut on, from the two names kept for
 * them. Two lives whose provider answered and named no account count as the same: it has nothing
 * to tell them apart, and a turn that is never continued is worse than one continued on another
 * sign-in. A reading that failed on either side, a name on one side only, or names that cannot be
 * compared, are `unknown`; two different names of one kind are `another`.
 */
export function theAccountOfACut(
  expected: string | null,
  now: string | null,
): 'same' | 'another' | 'unknown' {
  if (expected === THE_ACCOUNT_READING_FAILED || now === THE_ACCOUNT_READING_FAILED) {
    return 'unknown'
  }
  if (expected === null || now === null) return expected === now ? 'same' : 'unknown'
  const kind = (id: string): string => id.slice(0, id.lastIndexOf(':'))
  if (kind(expected) !== kind(now)) return 'unknown'
  return expected === now ? 'same' : 'another'
}

/** What the ledger says of how a turn ended, as a verdict reads it. */
export interface TurnAsItEnded {
  /** How it ended; `null` while it is open. */
  readonly ending: TurnEnding | null
  readonly generation: number
  /** Whether its ending is this app's word, not its provider's. */
  readonly theAppsWord: boolean
  /** Whether a stop was asked of it. */
  readonly stopAsked: boolean
  /** Whether this app's continuation of a cut turn opened it. */
  readonly aContinuation: boolean
  readonly aPersonStartedIt: boolean
  /** Whether its ending names its provider's usage limit. */
  readonly endedOnALimit: boolean
  /** Whether its provider refused the login it ran on, or the account's bill. */
  readonly refused: boolean
  readonly piecesItNamed: readonly string[]
}

// ─────────────── held words ───────────────

/** What a launch found of a message a conversation held. */
export interface HeldMessageFacts {
  /** Whether a live send had begun handing it over, so delivery is unconfirmed. */
  readonly sendInProgress: boolean
  readonly authorship: Parameters<typeof whatItsSenderLost>[0]
}

export interface HeldMessageVerdict {
  /** How the message ended, and the words that say why; nothing more is said of a handover. */
  readonly reason: 'handover' | 'abandoned'
  readonly detail: string | null
  /**
   * Who is told, once, that the words never arrived; `null` when nobody is owed news. Read only
   * after the message's ending is written: a carried sender that cannot be read must not keep the
   * message held.
   */
  readonly sender: () => WhatItsSenderLost | null
}

export function heldMessageVerdict(held: HeldMessageFacts, messageId: string): HeldMessageVerdict {
  return {
    reason: held.sendInProgress ? 'handover' : 'abandoned',
    detail: held.sendInProgress ? null : A_RESTART_LEFT_THE_MESSAGE_WAITING,
    sender: () => whatItsSenderLost(held.authorship, messageId),
  }
}

// ─────────────── open pieces ───────────────

/** One piece a conversation holds, as the launch reads it. */
export interface OpenPieceFacts {
  readonly piece: string
  readonly state: string
  readonly parkedOver?: string | undefined
  /** What the piece waits on in the background, when it does. */
  readonly inTheBackground?: unknown
}

/** What a launch found of one conversation that holds given pieces and is not running. */
export interface HeldWorkFacts {
  readonly isAService: boolean
  /** Whether a wake-up will start it for a job. */
  readonly wokenForAJob: boolean
  /** Whether the continuation of the turn the app cut is coming. */
  readonly continuing: boolean
  readonly pieces: readonly OpenPieceFacts[]
}

export interface HeldWorkVerdict {
  /** The pieces to name as restarted, or none when nothing is to be written. */
  readonly restarted: readonly string[] | null
  /** Whether background work held a piece of it when the app stopped. */
  readonly diedInTheBackground: boolean
}

export function heldWorkVerdict(facts: HeldWorkFacts): HeldWorkVerdict {
  const listed = facts.pieces.filter(
    (piece) =>
      piece.state === 'waiting' || piece.state === 'working' || piece.parkedOver === 'working',
  )
  const open = facts.isAService ? listed.filter((piece) => piece.state !== 'waiting') : listed
  const inTheBackground = (piece: OpenPieceFacts): boolean => piece.inTheBackground !== undefined
  let diedInTheBackground = facts.wokenForAJob && open.some(inTheBackground)
  const named = open.filter((piece) => !(facts.wokenForAJob && inTheBackground(piece)))
  if (named.length === 0) return { restarted: null, diedInTheBackground }
  if (named.some(inTheBackground)) diedInTheBackground = true
  if (facts.continuing) return { restarted: null, diedInTheBackground }
  return { restarted: named.map((piece) => piece.piece), diedInTheBackground }
}

/** The pieces a dropped wake-up would have driven: working, and held by background work. */
export function piecesAWakeWouldHaveDriven(pieces: readonly OpenPieceFacts[]): string[] {
  return pieces
    .filter((piece) => piece.state === 'working' && piece.inTheBackground !== undefined)
    .map((piece) => piece.piece)
}

// ─────────────── cut turns ───────────────

/** What a conversation is, as far as going on with a cut turn is concerned. */
export interface ServiceFacts {
  /** `null` for an ordinary conversation, `'unknown'` when it cannot be told; read when needed. */
  readonly service: () => unknown
  /** The piece a service is on now, read only when the verdict needs it. */
  readonly pieceItIsOn: () => { readonly piece: string } | null
}

/**
 * The piece a cut turn of a service goes on with: `null` for an ordinary conversation, `false`
 * when the turn must not go on (the service's piece is not known, or the turn named another).
 */
export function theServicesPieceToGoOnWith(
  facts: ServiceFacts,
  piecesItNamed: readonly string[],
): string | false | null {
  const service = facts.service()
  if (service === null) return null
  const on = service === 'unknown' ? null : facts.pieceItIsOn()
  if (on === null || piecesItNamed.some((one) => one !== on.piece)) return false
  return on.piece
}

/** What became of a cut's continuation that had begun: still to start, or already queued. */
export function cutInFlightVerdict(
  state: 'starting' | 'queued',
  became: 'sent' | 'ended' | 'waiting' | 'absent' | null,
): 'sent' | { readonly ended: NotContinued } {
  if (state === 'starting') return { ended: 'start-uncertain' }
  if (became === 'sent') return 'sent'
  return { ended: became === 'absent' ? 'never-queued' : 'handover-uncertain' }
}

/**
 * A turn a crash left running. A cut the quit kept for this very turn stands unless the turn has
 * since come to wait on a person; otherwise a crash's cut is recorded, ended at once when blocked.
 */
export function aTurnLeftRunningVerdict(
  blocked: boolean,
  aCutKeptForThisTurn: boolean,
): { readonly keep: true } | { readonly end: 'blocked' } | { readonly record: CutStateVerdict } {
  if (aCutKeptForThisTurn) return blocked ? { end: 'blocked' } : { keep: true }
  return { record: blocked ? { ended: 'blocked' } : 'pending' }
}

/**
 * What the launch reads of a pending cut. Each read is made only when the verdict reaches it,
 * in this order, so a read that fails or costs is never made for a cut already ended.
 */
export interface PendingCutFacts {
  readonly record: CutFacts
  readonly launchedAt: number
  readonly turn: () => TurnAsItEnded | null
  readonly newestTurn: () => string | null
  readonly service: ServiceFacts
}

export type PendingCutVerdict =
  | { readonly continues: true; readonly piece: string | null; readonly aPersonStartedIt: boolean }
  | { readonly continues: false; readonly ended: NotContinued }

export function pendingCutVerdict(facts: PendingCutFacts): PendingCutVerdict {
  const { record, launchedAt } = facts
  const since = record.kind === 'limit' ? (record.resetsAt ?? record.cutAt) : record.cutAt
  if (launchedAt - since > A_CUT_TURN_IS_CONTINUED_WITHIN_MS) {
    return { continues: false, ended: 'too-old' }
  }
  const turn = facts.turn()
  if (turn === null || !theTurnWasCut(record.kind, turn, record.generation)) {
    return { continues: false, ended: 'not-cut' }
  }
  // A turn has gone in since: a continuation of the cut one would come after newer work.
  if (facts.newestTurn() !== record.turn) return { continues: false, ended: 'overtaken' }
  if ((record.inARow ?? 0) >= AUTOMATIC_CONTINUATIONS_IN_A_ROW) {
    return { continues: false, ended: 'continued-twice' }
  }
  if (record.expected === THE_ACCOUNT_READING_FAILED) {
    return { continues: false, ended: 'account-not-known' }
  }
  const service = theServicesPieceToGoOnWith(facts.service, turn.piecesItNamed)
  if (service === false) return { continues: false, ended: 'a-service' }
  return { continues: true, piece: service, aPersonStartedIt: turn.aPersonStartedIt }
}
