import type { ActedBy } from './who-did-it'
import type { TranscriptEvent } from './conversation-events'
import type { PieceFold } from './piece-fold'
import { withProviderFailure } from './piece-fold'
import type {
  PieceRow,
  StoppedOnALimit,
  StoppedOnALogin,
  TaskStallCause,
  TaskState,
} from './task-contracts'
import { AN_ASK_RIDES_ON } from './stalled-work'
import { TASK_IS_OPEN } from './work-report-contracts'
import {
  asWaitingOnPurpose,
  readsAsWaitingOnPurpose,
  theStateAsRead,
  withoutTheWait,
} from './piece-waiting-on-purpose'

type RowCheckpoint = Pick<
  PieceFold,
  | 'rows'
  | 'changeTimes'
  | 'changeAt'
  | 'changeOrder'
  | 'sourceOrdinal'
  | 'open'
  | 'indexOfPiece'
  | 'byMessage'
>

interface RowObservation {
  readonly onStall?: (piece: string, ordinal: number) => void
}

/** The three stall fields of a row that is not stalled: one fact, always written together. */
export const NOT_STALLED = { stalledBecause: null, stalledAt: null, stalledBy: null } as const

/** Owns piece rows and keeps their ordered storage, lookup indexes and change stamps together. */
export class PieceRows {
  private readonly rows: PieceRow[]
  private readonly changeTimes: Map<string, { at: number; order: number }>
  private readonly open: Map<string, { row: PieceRow; index: number }>
  private readonly indexOfPiece: Map<string, number>
  private readonly byMessage: Map<string, string>
  private changeAt: number
  private changeOrder: number
  private sourceOrdinal: number

  constructor(
    from: PieceFold | undefined,
    private readonly observation: RowObservation,
  ) {
    this.rows = [...(from?.rows ?? [])]
    this.changeTimes = new Map(from?.changeTimes)
    this.open = new Map(from?.open)
    this.indexOfPiece = new Map(from?.indexOfPiece)
    this.byMessage = new Map(from?.byMessage)
    this.changeAt = from?.changeAt ?? 0
    this.changeOrder = from?.changeOrder ?? 0
    this.sourceOrdinal = from?.sourceOrdinal ?? -1
  }

  observe(at: number, ordinal: number): void {
    this.changeAt = at
    this.sourceOrdinal = ordinal
    this.changeOrder += 1
  }

  get order(): number {
    return this.changeOrder
  }

  atThePendingDrive(at: number, order: number): void {
    this.changeAt = at
    this.changeOrder = order
  }

  get(piece: string): PieceRow | undefined {
    const index = this.indexOfPiece.get(piece)
    return index === undefined ? undefined : this.rows[index]
  }

  openRow(piece: string): PieceRow | undefined {
    return this.open.get(piece)?.row
  }
  openPieces(): IterableIterator<string> {
    return this.open.keys()
  }
  *openRows(): IterableIterator<readonly [string, PieceRow]> {
    for (const [piece, held] of this.open) yield [piece, held.row]
  }

  pieceForBrief(messageId: string): string | undefined {
    return this.byMessage.get(messageId)
  }

  private noteChange(before: PieceRow, after: PieceRow): void {
    if (
      (theStateAsRead(before) !== theStateAsRead(after) ||
        before.statusLine !== after.statusLine ||
        before.providerTurnFailure !== after.providerTurnFailure ||
        before.definitionOfDone !== after.definitionOfDone) &&
      (this.changeTimes.get(after.piece)?.order ?? -1) <= this.changeOrder
    )
      this.changeTimes.set(after.piece, { at: this.changeAt, order: this.changeOrder })
  }

  rewrite(piece: string, next: PieceRow): void {
    const index = this.indexOfPiece.get(piece)
    if (index === undefined) return
    const before = this.rows[index]
    if (before === undefined) return
    this.noteChange(before, next)
    this.rows[index] = next
    if (this.open.has(piece)) this.open.set(piece, { row: next, index })
  }

  endTheWaitOf(piece: string): void {
    const held = this.get(piece)
    if (held?.statusLine?.waiting !== true) return
    this.rewrite(piece, { ...held, statusLine: withoutTheWait(held.statusLine) })
  }

  // Only the reply carries agent-written fields. settle clears the stall fields; only stall sets
  // them, so a cause exists exactly when the state is stalled.
  settle(
    piece: string,
    state: Exclude<TaskState, 'stalled'>,
    at: number,
    /** Whose act ended the row; null names nobody. */
    by: string | null,
    carried: Pick<
      PieceRow,
      | 'outcome'
      | 'summary'
      | 'resources'
      | 'needsUserAction'
      | 'statusLine'
      | 'resultDocument'
      | 'savedMethod'
    > | null = null,
    actor?: ActedBy,
  ): void {
    const held = this.open.get(piece)
    if (held === undefined) return
    // stalled is an open state, so only closed states stamp endedAt.
    const endedAt = TASK_IS_OPEN[state] ? held.row.endedAt : at
    // endedBy is stamped and kept by the same rule as endedAt.
    const endedBy = TASK_IS_OPEN[state] ? held.row.endedBy : by
    const next: PieceRow = {
      ...(TASK_IS_OPEN[state] ? held.row : withProviderFailure(held.row, null)),
      ...(carried ?? {}),
      endedBy,
      ...(actor === undefined || TASK_IS_OPEN[state] ? {} : { endedByActor: actor }),
      state,
      endedAt,
      ...NOT_STALLED,
    }
    this.noteChange(held.row, next)
    this.rows[held.index] = next
    if (TASK_IS_OPEN[state]) this.open.set(piece, { row: next, index: held.index })
    else {
      this.open.delete(piece)
      if (held.row.messageId !== null) this.byMessage.delete(held.row.messageId)
    }
  }

  /**
   * The only way into stalled. Stalled is open, so nothing is stamped and a later reply or turn
   * still reaches the piece.
   */
  stall(
    piece: string,
    cause: TaskStallCause,
    at: number,
    /** The ask of the turn that ended. */
    by: PieceRow['stalledBy'],
    /** What was running in the background for it and stopped — {@link PieceRow.stoppedInTheBackground}. */
    stopped: readonly string[] = [],
    /** The usage limit its turn ended on. */
    limit?: StoppedOnALimit,
    /** An earlier login stall this one restores. */
    login?: StoppedOnALogin,
    reopenedSinceItsLoginWasRefused = false,
  ): void {
    const held = this.open.get(piece)
    if (held === undefined) return
    // could_not_be_reopened is final: later rows do not re-word it.
    if (held.row.stalledBecause === 'could_not_be_reopened') return
    // Written or dropped at every stall, so a row never carries an earlier stall's list or limit.
    const {
      stoppedInTheBackground: earlier,
      stoppedOnALimit: earlierLimit,
      stoppedOnALogin: earlierLogin,
      ...unstalled
    } = held.row
    void earlier
    void earlierLimit
    void earlierLogin
    const next: PieceRow = {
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
    this.rewrite(piece, next)
    this.observation.onStall?.(piece, this.sourceOrdinal)
  }

  give(owner: string, event: Extract<TranscriptEvent, { type: 'work_given' }>, at: number): void {
    const messageId = event.messageId ?? null
    const row: PieceRow = {
      piece: event.piece,
      label: event.label,
      parent: event.parent,
      title: event.title,
      brief: event.brief,
      definitionOfDone: event.definitionOfDone ?? null,
      giver: event.givenBy,
      owner,
      givenAt: at,
      messageId,
      state: messageId === null ? 'working' : 'waiting',
      endedAt: null,
      endedBy: null,
      outcome: null,
      ...NOT_STALLED,
      questionLostAtRestart: false,
      summary: null,
      answerReachedNobody: false,
      resources: [],
      needsUserAction: false,
      statusLine: null,
      // Older gives carry no folder.
      ...(event.givenFolder === undefined ? {} : { givenFolder: event.givenFolder }),
      ...(event.asked === undefined ? {} : { asked: event.asked }),
      ...(messageId === null ? { briefHandedOver: true as const } : {}),
    }
    this.indexOfPiece.set(event.piece, this.rows.length)
    this.open.set(event.piece, { row, index: this.rows.length })
    if (messageId !== null) this.byMessage.set(messageId, event.piece)
    this.rows.push(row)
  }

  project(
    backgroundPieces: Iterable<string>,
    background: ReadonlyMap<string, string>,
    scheduled: ReadonlyMap<string, string>,
    cuts: Iterable<readonly [string, number]>,
  ): void {
    for (const piece of backgroundPieces) {
      const held = this.open.get(piece)
      if (held === undefined || held.row.state !== 'working') continue
      this.rows[held.index] = {
        ...held.row,
        inTheBackground: [...background.values(), ...scheduled.values()],
      }
    }

    // Flag pieces a turn may still go back to: cut by the last interrupt and still on that stall.
    for (const [piece, cutAt] of cuts) {
      const held = this.open.get(piece)
      if (held?.row.state !== 'stalled' || held.row.stalledAt !== cutAt) continue
      this.rows[held.index] = { ...held.row, aTurnMayGoBackToIt: true }
    }

    // A piece its status line marks as waiting reads so ({@link theStateAsRead}), but only over the
    // states readsAsWaitingOnPurpose allows; a stall a person must act on still shows.
    for (const [piece, held] of this.open) {
      if (!readsAsWaitingOnPurpose(held.row)) continue
      this.rows[held.index] = asWaitingOnPurpose(held.row)
      this.open.set(piece, { row: this.rows[held.index] as PieceRow, index: held.index })
    }
  }

  briefHandedOver(piece: string): void {
    const held = this.open.get(piece)
    if (held === undefined) return
    this.rewrite(piece, {
      ...held.row,
      state: 'working',
      ...NOT_STALLED,
      briefHandedOver: true,
    })
  }

  replyReachedNobody(piece: string): void {
    const index = this.indexOfPiece.get(piece)
    const answered = index === undefined ? undefined : this.rows[index]
    if (index !== undefined && answered?.state === 'answered')
      this.rows[index] = { ...answered, answerReachedNobody: true }
  }

  checkpoint(): RowCheckpoint {
    return {
      rows: [...this.rows],
      changeTimes: new Map(this.changeTimes),
      changeAt: this.changeAt,
      changeOrder: this.changeOrder,
      sourceOrdinal: this.sourceOrdinal,
      open: new Map(this.open),
      indexOfPiece: new Map(this.indexOfPiece),
      byMessage: new Map(this.byMessage),
    }
  }

  /** The existing fold diagnostic sees the live containers, in their original order. */
  diagnosticState(): readonly unknown[] {
    return [this.rows, this.changeTimes, this.open, this.indexOfPiece, this.byMessage]
  }

  result(): readonly PieceRow[] {
    changeTimesOf.set(this.rows, this.changeTimes)
    return this.rows
  }
}

/** When each piece of a fold's answer last changed, held beside the rows, which stay as they are. */
const changeTimesOf = new WeakMap<readonly PieceRow[], ReadonlyMap<string, { at: number }>>()

/** `rows`, made from a fold's `answer`, with the same change times beside them. */
export function besideItsChangeTimes(
  answer: readonly PieceRow[],
  rows: readonly PieceRow[],
): readonly PieceRow[] {
  changeTimesOf.set(rows, changeTimesOf.get(answer)!)
  return rows
}

/** A fold's answer, each row with when it last changed: what the turn block reads. */
export function withTheirChangeTimes(rows: readonly PieceRow[]): PieceRow[] {
  const times = changeTimesOf.get(rows)
  return rows.map((row) => ({ ...row, lastRecordedChangeAt: times?.get(row.piece)?.at ?? null }))
}
