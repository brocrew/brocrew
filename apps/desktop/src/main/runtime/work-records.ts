import type { RaisedQuestion, RoutedRequest } from '../../shared/question-contracts'
import type { PieceRow, StatusLine } from '../../shared/task-contracts'
import type { Exchange, TaskRecordExchange } from '../../shared/last-exchange'
import type { ResourcePosition, ResourceRow } from '../db/session-store'

export interface TaskRecordSelection {
  readonly children?: number
  readonly files?: ResourcePosition | null
  readonly exchange: boolean
  readonly limit: number
}

interface RecordPage<Position> {
  readonly remaining: number
  readonly through: Position | null
}

export interface TaskRecordPages {
  readonly children?: RecordPage<number>
  readonly files?: RecordPage<ResourcePosition>
}

/** No state of its own: a root's state is its conversation's. */
export interface RootOnTheBoard {
  readonly definitionOfDone?: string | null
  readonly piece: string
  readonly label: string
  readonly owner: string
  readonly title: string | null
  readonly statusLine: StatusLine | null
}

/**
 * What `list_tasks` with no argument reads; hold and gave rows are composed with what each
 * waits on.
 */
export interface PieceBoard {
  readonly root: RootOnTheBoard | null
  readonly hold: readonly PieceRow[]
  readonly gave: readonly PieceRow[]
  /**
   * Ledger rows this answer could not read, each counted once however many reads met it; not
   * rows of the lists above.
   */
  readonly rowsUnread: number
  /** How many conversations' ledgers it skipped whole; absent when none. */
  readonly ledgersSkipped?: number
}

/**
 * What `list_tasks` naming a piece reads. `no-piece-by-that-name` also covers a row its
 * owner's ledger does not fold.
 */
export type PieceRecord =
  | { readonly is: 'no-piece-by-that-name' }
  | {
      readonly is: 'a-root'
      readonly root: RootOnTheBoard
      readonly children: readonly PieceRow[]
      readonly resources: readonly ResourceRow[]
      readonly pages?: TaskRecordPages
      readonly rowsUnread: number
      readonly ledgersSkipped?: number
    }
  | {
      readonly is: 'a-piece'
      /** The piece, composed with what it waits on. */
      readonly piece: PieceRow
      /** The last exchange with its holder; empty when a selection pages the record. */
      readonly lastExchange: Exchange
      readonly pagedExchange?: TaskRecordExchange
      /** The questions its owner asked about it that are still open, by request id. */
      readonly openQuestions: readonly string[]
      readonly children: readonly PieceRow[]
      readonly resources: readonly ResourceRow[]
      readonly pages?: TaskRecordPages
      readonly rowsUnread: number
      readonly ledgersSkipped?: number
    }

/**
 * What `list_tasks` with `made` reads: the newest files the caller's profile's conversations
 * made, and how many more; `no-profile` when its profile cannot be named.
 */
export type MadeByItsProfile =
  | { readonly is: 'no-profile' }
  | {
      readonly is: 'listed'
      readonly made: readonly {
        readonly resource: ResourceRow
        /** The label of the piece it was kept on. */
        readonly label: string
        /** The title that piece stands under now, or `null`: a root nobody has titled. */
        readonly title: string | null
      }[]
      readonly more: number
    }

/** How a piece a refused act named had ended. */
export interface EndedPieceDetail {
  readonly piece: string
  readonly label: string
  readonly state: PieceRow['state']
  /** When it ended, epoch ms — absent when its row holds no moment. */
  readonly at?: number
  /**
   * Who ended it, as {@link RuntimeHost.whatToCallTheConversation} names it; absent when no one
   * is named or the caller ended it.
   */
  readonly called?: string
  /** Present when the caller itself ended it: a reader is not told its own name. */
  readonly endedByYou?: true
  /**
   * Whether the caller may still retitle it, the one change an ended piece takes; the refusal's
   * advice turns on it.
   */
  readonly yoursToRetitle: boolean
  readonly nextSteps?: {
    readonly title: string
    readonly outcome: PieceRow['outcome']
    readonly actor: PieceRow['endedByActor']
    readonly heldByCaller: boolean
    readonly address: string | null
    readonly heldTasks: readonly string[]
  }
}

/**
 * What a named piece is to the sender and the agent: `queued-there` waits queued at that
 * agent; `given-to-it` / `given-to-another` the sender (or one it stands for) gave it;
 * `held` / `its-root` the sender holds it; `held-and-ended` the sender owns it but does not
 * hold it open; `known` any other; `none` no such piece.
 */
export type WhatAPieceIsToIt =
  | {
      readonly is:
        'given-to-it' | 'given-to-another' | 'held' | 'held-and-ended' | 'its-root' | 'known'
      readonly piece: string
      readonly label: string
    }
  | {
      readonly is: 'queued-there'
      readonly piece: string
      readonly label: string
      readonly title: string | null
    }
  | { readonly is: 'none' }

export interface StateLedger {
  readonly routings: readonly RoutedRequest[]
  readonly raised: ReadonlyMap<string, Pick<RaisedQuestion, 'piece' | 'raisedBy'>>
}
export interface QuestionLedger extends StateLedger {
  readonly raised: ReadonlyMap<string, Pick<RaisedQuestion, 'piece' | 'raisedBy' | 'passedUpFrom'>>
}
export interface ItsLedger extends QuestionLedger {
  readonly raised: ReadonlyMap<string, RaisedQuestion>
}

/** Given work is read from the holders' ledgers, not the giver's. */
export type WorkOutOf<T = PieceRow> = (id: string) => readonly T[]
