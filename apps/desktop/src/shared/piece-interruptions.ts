import type { AsTheCutLeftIt, PieceFold } from './piece-fold'
import type { PieceRows } from './piece-rows'
import type { PieceRow, StoppedOnALimit, StoppedOnALogin, TaskStallCause } from './task-contracts'

type StallPiece = (
  piece: string,
  cause: TaskStallCause,
  at: number,
  by: PieceRow['stalledBy'],
  stopped: readonly string[],
  limit?: StoppedOnALimit,
  login?: StoppedOnALogin,
) => void

/** Preserves the work an interrupt cut and resumes it when a turn has room to carry on. */
export function pieceInterruptions(
  from: PieceFold | undefined,
  pieceRows: PieceRows,
  heldForTheBackground: PieceFold['heldForTheBackground'],
  stall: StallPiece,
  drivenAgain: (piece: string) => void,
) {
  /**
   * Interrupt bookkeeping: what an interrupted (or stop-asked) turn stalled is handed to the next
   * turn; once that turn answers every piece it named it goes back to the cut work provisionally,
   * and at its end anything not named since stands on its earlier stall again.
   */
  let cutByAnInterrupt = new Map<string, number>(from?.cutByAnInterrupt)
  let theTurnNames = from?.theTurnNames ? new Set(from.theTurnNames) : null
  let theTurnGoesBackTo = new Map<string, number>(from?.theTurnGoesBackTo)
  /**
   * What a stopped drive was driving, as the stop left each piece, for a next turn whose words
   * asked for that stop to carry on.
   */
  let theCutTurnDrove = new Map<string, AsTheCutLeftIt>(from?.theCutTurnDrove)
  const wentBackTo = new Map(from?.wentBackTo)
  /**
   * ⚑ **The drive that went back ends**: each piece it went back to that nothing named since stands
   * as its earlier stall again ({@link wentBackTo}) — a stall it was handed, put back, so it names
   * none of its own. Answers which.
   */
  const restoreTheEarlierStalls = (): string[] => {
    const restored: string[] = []
    for (const [piece, was] of wentBackTo) {
      if (pieceRows.openRow(piece)?.state !== 'working') continue
      stall(piece, was.cause, was.at, was.by, [], was.limit, was.login)
      restored.push(piece)
    }
    wentBackTo.clear()
    return restored
  }

  /** Keeps a stalled piece's stall, to stand again if the drive going back to it names nothing. */
  const goBackTo = (piece: string, row: PieceRow, cause: TaskStallCause, at: number): void => {
    wentBackTo.set(piece, {
      cause,
      at,
      by: row.stalledBy,
      ...(row.stoppedOnALimit === undefined ? {} : { limit: row.stoppedOnALimit }),
      ...(row.stoppedOnALogin === undefined ? {} : { login: row.stoppedOnALogin }),
    })
  }

  /**
   * ⚑ **The open turn's owner has answered what it was started for, and the turn goes on: it goes
   * back to what the interrupt cut** — each still stalled by that interrupt is driven again,
   * remembering its stall ({@link wentBackTo}).
   */
  const goBackToWhatTheInterruptCut = (): void => {
    for (const [piece, cutAt] of theTurnGoesBackTo) {
      const held = pieceRows.openRow(piece)
      if (held?.state !== 'stalled' || held.stalledAt !== cutAt) continue
      if (held.stalledBecause === null) continue
      goBackTo(piece, held, held.stalledBecause, cutAt)
      drivenAgain(piece)
    }
    theTurnGoesBackTo = new Map()
  }

  /**
   * ⚑ **A drive a stop cut has ended: note what it was driving, as the cut left it** — see
   * {@link theCutTurnDrove}. `heldBefore` is the background's hold as the drive's end found it.
   */
  const noteWhatTheCutDrove = (
    driven: readonly string[],
    wentBack: readonly string[],
    heldBefore: ReadonlySet<string>,
  ): void => {
    theCutTurnDrove = new Map()
    for (const piece of [...driven, ...wentBack]) {
      const row = pieceRows.openRow(piece)
      if (row?.state === 'stalled' && row.stalledAt !== null) {
        theCutTurnDrove.set(piece, { stalledAt: row.stalledAt, wentBack: wentBack.includes(piece) })
      } else if (row?.state === 'waiting-on-the-person-who-asked') {
        theCutTurnDrove.set(piece, { waitsOnItsPerson: true })
      } else if (
        row?.state === 'working' &&
        heldForTheBackground.has(piece) &&
        !heldBefore.has(piece)
      ) {
        theCutTurnDrove.set(piece, { heldForTheBackground: true })
      }
    }
  }

  /**
   * ⚑ **The turn opened by words that asked for the stop carries on with what it cut** — each piece
   * still as the cut left it is driven again: as this turn's own, or, where the cut drive had only
   * gone back to it and this turn does not name it, provisionally again ({@link wentBackTo}).
   */
  const carryOnWithWhatTheCutDrove = (
    cut: ReadonlyMap<string, AsTheCutLeftIt>,
    startedFor: ReadonlySet<string> | null,
  ): void => {
    for (const [piece, how] of cut) {
      const row = pieceRows.openRow(piece)
      if (row === undefined) continue
      if ('waitsOnItsPerson' in how) {
        if (row.state === 'waiting-on-the-person-who-asked') drivenAgain(piece)
      } else if ('heldForTheBackground' in how) {
        if (row.state === 'working' && heldForTheBackground.has(piece)) drivenAgain(piece)
      } else if (row.state === 'stalled' && row.stalledAt === how.stalledAt) {
        if (row.stalledBecause === null) continue
        if (how.wentBack && startedFor !== null && !startedFor.has(piece)) {
          goBackTo(piece, row, row.stalledBecause, how.stalledAt)
        }
        drivenAgain(piece)
      }
    }
  }

  const beginTurn = (startedFor: Set<string> | null, askedForTheStop: boolean) => {
    theTurnNames = startedFor
    const carriesOn = askedForTheStop ? theCutTurnDrove : new Map<string, AsTheCutLeftIt>()
    theCutTurnDrove = new Map()
    theTurnGoesBackTo =
      startedFor === null
        ? new Map()
        : new Map(
            [...cutByAnInterrupt].filter(
              ([piece]) => !startedFor.has(piece) && !carriesOn.has(piece),
            ),
          )
    cutByAnInterrupt = new Map()
    return carriesOn
  }

  const turnNames = (piece: string): boolean => theTurnNames?.has(piece) === true

  const pieceAnswered = (piece: string): void => {
    // Once every piece the turn started for is answered, it goes back to what an interrupt cut.
    if (theTurnNames?.delete(piece) === true && theTurnNames.size === 0) {
      theTurnNames = null
      goBackToWhatTheInterruptCut()
    }
  }

  const finishTurn = (
    cut: boolean,
    working: readonly string[],
    wentBack: readonly string[],
    heldBefore: ReadonlySet<string>,
  ): void => {
    // ⚑ What this turn had not gone back to yet is still cut, by the same stall.
    cutByAnInterrupt = new Map(cut ? theTurnGoesBackTo : [])
    for (const piece of cut ? [...wentBack, ...working] : []) {
      const row = pieceRows.openRow(piece)
      if (row?.state === 'stalled' && row.stalledAt !== null) {
        cutByAnInterrupt.set(piece, row.stalledAt)
      }
    }
    // ⚑ And what it was driving, for a next turn whose words asked for this stop.
    noteWhatTheCutDrove(working, cut ? wentBack : [], heldBefore)
    theTurnNames = null
    theTurnGoesBackTo = new Map()
  }

  const finishWake = (
    stopped: boolean,
    working: readonly string[],
    heldBefore: ReadonlySet<string>,
  ): void => {
    if (stopped) noteWhatTheCutDrove(working, [], heldBefore)
    else theCutTurnDrove = new Map()
  }

  const forgetCut = (): void => {
    cutByAnInterrupt = new Map()
    theCutTurnDrove = new Map()
    theTurnGoesBackTo = new Map()
  }

  const forgetTurn = (): void => {
    theTurnNames = null
    forgetCut()
  }

  const drivenAgainAsItsOwn = (piece: string): void => {
    wentBackTo.delete(piece)
  }

  const checkpoint = () => ({
    cutByAnInterrupt: new Map(cutByAnInterrupt),
    theTurnNames: theTurnNames === null ? null : new Set(theTurnNames),
    theTurnGoesBackTo: new Map(theTurnGoesBackTo),
    theCutTurnDrove: new Map(theCutTurnDrove),
    wentBackTo: new Map(wentBackTo),
  })

  const diagnosticState = (): readonly unknown[] => [
    cutByAnInterrupt,
    theTurnNames,
    theTurnGoesBackTo,
    theCutTurnDrove,
    wentBackTo,
  ]

  const projectedStalls = (aTurnIsOpen: boolean) => [
    ...cutByAnInterrupt,
    ...(aTurnIsOpen ? theTurnGoesBackTo : []),
  ]

  return {
    beginTurn,
    turnNames,
    pieceAnswered,
    restoreTheEarlierStalls,
    carryOnWithWhatTheCutDrove,
    drivenAgainAsItsOwn,
    finishTurn,
    finishWake,
    forgetCut,
    forgetTurn,
    checkpoint,
    diagnosticState,
    projectedStalls,
  }
}
