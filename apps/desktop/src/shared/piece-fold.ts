import { aPersonsOwnWords } from './a-persons-own-words'
import type { ActedBy } from './who-did-it'
import { TASK_IS_OPEN } from './work-report-contracts'
import { AN_ASK_RIDES_ON } from './stalled-work'
import type { TranscriptEvent } from './conversation-events'
import type { AskToStop } from './how-work-stopped'
import type {
  PieceRow,
  StoppedOnALimit,
  StoppedOnALogin,
  TaskStallCause,
  TaskState,
} from './task-contracts'

interface HeldForTheQueue {
  readonly cause: TaskStallCause
  readonly by: PieceRow['stalledBy']
  readonly stopped?: readonly string[]
  /** ⚑ **F076** — the login rider its drive's end chose, handed on at the release. */
  readonly login?: StoppedOnALogin
  /** ⚑ **F097** — a person's own words opened the turn that drive ended, handed on at the release. */
  readonly aPersonWroteIt?: boolean
  /** ⚑ **F097** — since when it waited on that person, for a reply held for it. */
  readonly since?: number
}

interface HeldForTheBackground {
  readonly cause: TaskStallCause
  readonly by: PieceRow['stalledBy']
  /** ⚑ **F076** — the login rider its drive's end chose, handed on at the release. */
  readonly login?: StoppedOnALogin
  /** ⚑ **F097** — a person's own words opened the turn that drive ended, handed on at the release. */
  readonly aPersonWroteIt?: boolean
}

export type AsTheCutLeftIt =
  | { readonly stalledAt: number; readonly wentBack: boolean }
  | { readonly waitsOnItsPerson: true }
  | { readonly heldForTheBackground: true }

export interface PieceTurnAuthorship {
  readonly everyPiece: boolean
  readonly theirPieces: ReadonlySet<string>
  readonly anotherNamed: ReadonlySet<string>
}

export function aPersonDrove(authorship: PieceTurnAuthorship, piece: string): boolean {
  return (
    (authorship.everyPiece || authorship.theirPieces.has(piece)) &&
    !authorship.anotherNamed.has(piece)
  )
}

/**
 * The fold and host use a delivery's `piece` or `drives` for `give_work` inference.
 * A row carries at most one. If it carries neither, it drives every open piece.
 */
export function theDriveOf(event: {
  readonly piece?: string
  readonly drives?: string
}): string | null {
  return event.piece ?? event.drives ?? null
}

export function aNoteExpectsNoReply(
  one: Pick<
    Extract<TranscriptEvent, { type: 'user_turn' }>,
    'says' | 'attribution' | 'work' | 'relayedFrom' | 'appNotice' | 'piece'
  >,
): boolean {
  if (
    one.appNotice === 'a-question-stayed-unanswered' ||
    one.appNotice === 'an-answerer-was-stopped'
  )
    return true
  return (
    one.says === 'note' &&
    !aPersonsOwnWords(one) &&
    one.piece === undefined &&
    one.work === undefined &&
    one.appNotice === undefined
  )
}

/** Personal words drive their targets unless another substantive message names the same piece. */
export function aPersonOpenedTheTurnFor(
  parts: readonly Pick<
    Extract<TranscriptEvent, { type: 'user_turn' }>,
    'attribution' | 'work' | 'relayedFrom' | 'appNotice' | 'piece' | 'drives' | 'says'
  >[],
): PieceTurnAuthorship {
  const theirs = parts.filter(aPersonsOwnWords)
  if (theirs.length === 0)
    return { everyPiece: false, theirPieces: new Set(), anotherNamed: new Set() }
  const everyPiece = theirs.some((one) => theDriveOf(one) === null)
  const theirPieces = new Set(theirs.map(theDriveOf).filter((one): one is string => one !== null))
  const anotherNamed = new Set(
    parts
      .filter((one) => !aPersonsOwnWords(one) && !aNoteExpectsNoReply(one))
      .map(theDriveOf)
      .filter((one): one is string => one !== null),
  )
  return { everyPiece, theirPieces, anotherNamed }
}

/**
 * 🔴 **D-027 · the one piece a delivered turn drives** — {@link theDriveOf} of every message it
 * delivered (`theMessagesOf`), when they all name the same one. ⛔ `null` when one of them names
 * none — the turn drives every open piece — or two of them name different pieces: a turn that drives
 * several is about no one piece. ⚑ A turn of one message answers what {@link theDriveOf} answers.
 */
export function theDriveOfTheTurn(
  messages: readonly { readonly piece?: string; readonly drives?: string }[],
): string | null {
  const drives = new Set(messages.map(theDriveOf))
  const [only] = drives
  return drives.size === 1 ? (only ?? null) : null
}

/**
 * The pieces a turn's messages name, each once, oldest first — where {@link theDriveOfTheTurn}
 * answers `null` both for words that name none and for words that name different pieces, this
 * tells the two apart. ⚑ Words that name none add nothing.
 */
export function thePiecesTheTurnNames(
  messages: readonly { readonly piece?: string; readonly drives?: string }[],
): readonly string[] {
  return [...new Set(messages.flatMap((one) => theDriveOf(one) ?? []))]
}

/** A failed turn's limit, excluding a reset that had already passed. */
export function limitAtTurnEnd(
  event: Extract<TranscriptEvent, { type: 'turn' }>,
  at: number,
): StoppedOnALimit | undefined {
  if (event.state !== 'failed' || event.limit === undefined) return undefined
  const { provider, resetsAt, window } = event.limit
  return {
    provider,
    ...(resetsAt !== undefined && resetsAt > at ? { resetsAt } : {}),
    ...(window === undefined ? {} : { window }),
  }
}

export function failureAtTurnEnd(
  event: Extract<TranscriptEvent, { type: 'turn' }>,
  turnOrdinal: number,
): PieceRow['providerTurnFailure'] | null {
  if (event.blocked !== undefined)
    return {
      turnOrdinal,
      message: event.blocked.reason,
      because: event.blocked.because,
      ...(event.limit === undefined ? {} : { limit: event.limit }),
      ...(event.providerFailure?.code === undefined ? {} : { code: event.providerFailure.code }),
    }
  if (event.state === 'completed' && event.wordOf !== 'this-app') return null
  if (event.state === 'failed' && event.providerFailure !== undefined)
    return { ...event.providerFailure, turnOrdinal }
  return undefined
}

export function withProviderFailure(
  row: PieceRow,
  failure: NonNullable<PieceRow['providerTurnFailure']> | null,
): PieceRow {
  if (failure !== null) return { ...row, providerTurnFailure: failure }
  if (row.providerTurnFailure === undefined) return row
  const { providerTurnFailure, ...rest } = row
  void providerTurnFailure
  return rest
}

/** Settling clears the stall and stamps an ending only for a closed state. */
export function settledPiece(
  row: PieceRow,
  {
    state,
    at,
    by,
    carried,
    actor,
  }: {
    readonly state: Exclude<TaskState, 'stalled'>
    readonly at: number
    readonly by: string | null
    readonly carried: Pick<
      PieceRow,
      | 'outcome'
      | 'summary'
      | 'resources'
      | 'needsUserAction'
      | 'statusLine'
      | 'resultDocument'
      | 'savedMethod'
    > | null
    readonly actor?: ActedBy
  },
): PieceRow {
  // stalled is an open state, so only closed states stamp endedAt.
  const endedAt = TASK_IS_OPEN[state] ? row.endedAt : at
  // endedBy is stamped and kept by the same rule as endedAt.
  const endedBy = TASK_IS_OPEN[state] ? row.endedBy : by
  return {
    ...(TASK_IS_OPEN[state] ? row : withProviderFailure(row, null)),
    ...(carried ?? {}),
    endedBy,
    ...(actor === undefined || TASK_IS_OPEN[state] ? {} : { endedByActor: actor }),
    state,
    endedAt,
    stalledBecause: null,
    stalledAt: null,
    stalledBy: null,
  }
}

/** A stall replaces its previous background, limit and login details. */
export function stalledPiece(
  row: PieceRow,
  {
    cause,
    at,
    by,
    stopped,
    limit,
    login,
  }: {
    readonly cause: TaskStallCause
    readonly at: number
    readonly by: PieceRow['stalledBy']
    readonly stopped: readonly string[]
    readonly limit?: StoppedOnALimit
    readonly login?: StoppedOnALogin
  },
  reopenedSinceItsLoginWasRefused: boolean,
): PieceRow {
  // ⚑ Written or dropped at every stall, so a row never carries an earlier stall's list or limit.
  const {
    stoppedInTheBackground: earlier,
    stoppedOnALimit: earlierLimit,
    stoppedOnALogin: earlierLogin,
    ...unstalled
  } = row
  void earlier
  void earlierLimit
  void earlierLogin
  return {
    ...unstalled,
    ...(stopped.length > 0 ? { stoppedInTheBackground: stopped } : {}),
    ...(limit === undefined ? {} : { stoppedOnALimit: limit }),
    // Marked reopened when a reopened row came since the refusal.
    ...(login === undefined
      ? {}
      : {
          stoppedOnALogin:
            login.reopened || reopenedSinceItsLoginWasRefused
              ? { ...login, reopened: true }
              : login,
        }),
    state: 'stalled',
    endedAt: null,
    stalledBecause: cause,
    stalledAt: at,
    // Only turn-ending causes carry who asked; restart, unsent message and replacement stalls
    // have no turn for an ask to precede.
    stalledBy: AN_ASK_RIDES_ON[cause] ? by : null,
  }
}

interface WentBackTo {
  readonly cause: TaskStallCause
  readonly at: number
  readonly by: PieceRow['stalledBy']
  readonly limit?: StoppedOnALimit
  readonly login?: StoppedOnALogin
}

/**
 * Everything {@link derivePieces} holds after a row. Handed back to it, it folds only the rows after
 * and answers as a fold of the whole ledger would. Never changed once made.
 */
export interface PieceFold {
  readonly rows: readonly PieceRow[]
  readonly changeTimes: ReadonlyMap<string, { readonly at: number; readonly order: number }>
  readonly changeAt: number
  readonly changeOrder: number
  readonly sourceOrdinal: number
  readonly open: ReadonlyMap<string, { readonly row: PieceRow; readonly index: number }>
  readonly indexOfPiece: ReadonlyMap<string, number>
  readonly byMessage: ReadonlyMap<string, string>
  /** Pieces whose newest brief is to be held, until its held message is queued. */
  readonly rebriefsToHold: ReadonlySet<string>
  /** Held new briefs, by message id, and the piece each names. */
  readonly rebriefsHeld: ReadonlyMap<string, string>
  readonly travelled: ReadonlySet<string>
  readonly asked: Pick<AskToStop, 'by' | 'asker'> | null
  readonly whoseWordsDroveItLast: ReadonlyMap<string, boolean>
  readonly aPersonOpenedThisTurnFor: PieceTurnAuthorship | null
  readonly workDrivenThisTurn: ReadonlySet<string>
  readonly waitsOnWhoWroteSince: ReadonlyMap<
    string,
    { readonly at: number; readonly cause: TaskStallCause }
  >
  readonly waitingToDriveIt: ReadonlyMap<
    string,
    { readonly target: string | null; readonly note: boolean }
  >
  readonly heldForTheQueue: ReadonlyMap<string, HeldForTheQueue>
  readonly inTheBackground: ReadonlyMap<string, string>
  readonly scheduled: ReadonlyMap<string, string>
  readonly heldForTheBackground: ReadonlyMap<string, HeldForTheBackground>
  readonly stalledAsItsWakeWasDue: ReadonlyMap<string, number>
  readonly theStopWasARefusedLogin: boolean
  readonly theStopWasOnAKey: boolean
  readonly reopenedSinceItsLoginWasRefused: boolean
  readonly aTurnIsOpen: boolean
  readonly aDriveWaitsForItsTurn: boolean
  readonly pendingDriveAt: number
  readonly pendingDriveOrder: number
  readonly driving: boolean
  readonly cutByAnInterrupt: ReadonlyMap<string, number>
  readonly theTurnNames: ReadonlySet<string> | null
  readonly theTurnGoesBackTo: ReadonlyMap<string, number>
  readonly theCutTurnDrove: ReadonlyMap<string, AsTheCutLeftIt>
  readonly wentBackTo: ReadonlyMap<string, WentBackTo>
}
