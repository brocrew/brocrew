import { aPressStamp, heldOrder } from '../../../shared/mailbox'
import { toldOf } from '../../../shared/stalled-work'
import { capabilitiesFor, isAvailable, SUPPORTED_PROVIDERS } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
import { moveOriginOf, moveReceiptOf } from '../../../shared/move-request'
import { pieceNumbersOf } from '../../../shared/piece-called'
import type { PieceFold } from '../../../shared/piece-fold'
import { besideItsChangeTimes, withTheirChangeTimes } from '../../../shared/piece-rows'
import type { RaisedQuestion } from '../../../shared/question-contracts'
import { aPersonOwesAnAnswerIn, openQuestionsByWork } from '../../../shared/questions'
import { theMessagesOf } from '../../../shared/runtime-ipc'
import type { PieceRow, WhatAConversationIsWaitingOn } from '../../../shared/task-contracts'
import { derivePieces } from '../../../shared/tasks'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { actedByFrom } from '../../../shared/who-did-it'
import type { AppDatabase } from '../connection'
import { PIECE_ROW_PAYLOAD, PIECE_ROW_TERM, PIECES_COVER_INDEX } from '../fold-cover-indexes'
import { FOLD_TERM } from '../fold-index'
import type { EventRow, PersistedEvent } from '../ledger-row-types'
import { piecesAtTheCutAndNow } from '../piece-fold-cut'
import { WORKER_KEEPS_ITS_HINT } from '../optional-indexes'
import { inTheSchema } from '../statements'
import { inOrdinalOrder } from '../turn-fold-index'
import { type RowsUnread, type SkipNote, THE_WHOLE_LEDGER } from '../../../shared/rows-unread'
import {
  aStoredObject,
  attachmentsStoredOn,
  authorshipStoredOn,
  isAStoredId,
  isMailboxKind,
  persistedEventsFrom,
  providerFailureHolderStoredOn,
  theQuestionItAsks,
  toPersistedEvents,
} from '../stored-event-codec'
import type { SessionStore, StillGoes } from './session-store-contract'
import type {
  GivenWorkRow,
  RaisedQuestionRow,
  WindowOpenWork,
  WorkDbRow,
} from './session-store-rows'
import { oncePerAnswer, pieceStallOrdinals, readOrSkip, theFoldIndexHolds } from './store-helpers'
import type { createTurnReadsPart } from './turn-reads'
import type { createWorkStatementsPart } from './work-statements'
import type { createLedgerEventsPart } from './ledger-events'
import type { createAgentIdentitiesPart } from './agent-identities'

type FromTurnReads = Pick<
  ReturnType<typeof createTurnReadsPart>,
  | 'activeGeneration'
  | 'keptUntilItsLedgerGrows'
  | 'pieceFoldFloors'
  | 'questionsCarriedForward'
  | 'questionsRaisedInSession'
  | 'reconciliationCut'
  | 'recordedTurnOpeningOf'
  | 'routedRequestsOfSession'
  | 'selectQuestionsRaised'
  | 'theFoldsMayBeKept'
  | 'wordsIn'
>

type FromWorkStatements = Pick<ReturnType<typeof createWorkStatementsPart>, 'workSql'>

type FromLedgerEvents = Pick<ReturnType<typeof createLedgerEventsPart>, 'theNewestTurn'>

type FromAgentIdentities = Pick<
  ReturnType<typeof createAgentIdentitiesPart>,
  'selectPieceEvents' | 'selectPieceTurns'
>

interface PieceFoldsPartDeps
  extends FromTurnReads, FromWorkStatements, FromLedgerEvents, FromAgentIdentities {
  readonly db: AppDatabase
  readonly oneSnapshot: boolean
  readonly checkFoldState?: (state: readonly unknown[], complete?: boolean) => void
}

type StrandedMessages = {
  stranded: { session_id: string; message_id: string; text: string | null; payload: string }[]
  torn: { session_id: string; ordinal: number }[]
}

export function createPieceFoldsPart(deps: PieceFoldsPartDeps) {
  const {
    db,
    oneSnapshot,
    checkFoldState,
    activeGeneration,
    keptUntilItsLedgerGrows,
    pieceFoldFloors,
    questionsCarriedForward,
    questionsRaisedInSession,
    reconciliationCut,
    recordedTurnOpeningOf,
    routedRequestsOfSession,
    selectPieceEvents,
    selectPieceTurns,
    selectQuestionsRaised,
    theFoldsMayBeKept,
    theNewestTurn,
    wordsIn,
    workSql,
  } = deps
  const selectProviderOf = db.prepare(
    `SELECT s.provider AS provider, c.ssh_host AS server FROM provider_session s
       LEFT JOIN provider_connection c ON c.id = s.connection_id WHERE s.id = ?`,
  )
  const selectOnARemovedServer = db.prepare(
    `SELECT 1 FROM provider_session s JOIN provider_connection c ON c.id = s.connection_id
      WHERE s.id = ? AND c.ssh_host IS NOT NULL AND c.enabled = 0`,
  )
  const selectFirstPieceGiven = db.prepare(
    `SELECT min(ordinal) AS ordinal FROM events
      WHERE session_id = ? AND +generation = ?
        AND type IN ('work_given', 'work_replied', 'work_taken_back', 'work_retitled',
                     'work_status_set', 'work_rebriefed', 'work_closed')
        AND type = 'work_given'`,
  )
  const selectTurnOpenedBefore = db.prepare(
    `SELECT ordinal FROM events
      WHERE session_id = ? AND generation = ? AND ordinal < ? AND type = 'user_turn'
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectLevelStatedBefore = db.prepare(
    `SELECT ordinal, json_array_length(payload, @path) AS stated FROM events
      WHERE session_id = @session AND generation = @generation AND ordinal < @before
        AND type = @type
        AND CASE WHEN json_valid(payload) THEN json_type(payload, @path) END = 'array'
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectOwnersGivenWorkBy = db.prepare(
    `SELECT DISTINCT w.owner_session_id AS id, identity.slug AS identity
       FROM work w
       LEFT JOIN provider_session s ON s.id = w.owner_session_id
       LEFT JOIN agent_identity identity ON identity.id = s.agent_identity_id
      WHERE w.given_by_session_id = ?`,
  )
  const selectStallsTold = db.prepare(
    `SELECT ordinal, payload, created_at FROM events
        INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = ? AND generation = ?
        AND type IN ('work_stall_told', 'message_unqueued')
        AND ordinal >= (SELECT min(ordinal) FROM events
                           INDEXED BY events_kind_owner_idx
                         WHERE ${FOLD_TERM} AND session_id = ? AND generation = ?
                           AND type = 'work_stall_told')
      ORDER BY ordinal`,
  )
  const selectStallsToldMoved = db.prepare(
    `SELECT 1 FROM events INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = @session AND generation = @generation
        AND type IN ('work_stall_told', 'message_unqueued') AND ordinal > @after
        AND CASE WHEN type = 'work_stall_told' THEN 1
                 WHEN json_valid(payload) AND json_type(payload) = 'object'
                   THEN json_extract(payload, '$.reason') IN ('abandoned', 'cancelled')
                 ELSE 1 END
      LIMIT 1`,
  )
  const selectTheDecisionOn = db.prepare(
    `SELECT payload FROM events
        INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = ? AND generation = ?
        AND type = 'user_decision'
        AND CASE WHEN json_valid(payload) THEN json_extract(payload, '$.requestId') END = ?
      ORDER BY ordinal DESC LIMIT 1`,
  )
  // A seek per kind can merge in ordinal order without sorting the queued payloads.
  const waitingRows = (kind: 'message_queued' | 'message_unqueued') =>
    `SELECT type, ordinal, created_at,
            json_valid(payload) AS valid,
            CASE WHEN json_valid(payload) THEN json_extract(payload, '$.messageId') END AS message_id,
            ${kind === 'message_queued' ? 'payload' : 'NULL'} AS payload
       FROM events INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = @session
        AND generation = COALESCE(
              (SELECT d.active FROM derived_generation d WHERE d.session_id = @session), 0)
        AND type = '${kind}'`
  const selectMessagesWaitingIn = db.prepare(
    `${waitingRows('message_queued')}
      UNION ALL
      ${waitingRows('message_unqueued')}
      ORDER BY ordinal LIMIT @limit`,
  )
  theFoldIndexHolds(selectMessagesWaitingIn)
  // A conversation's held messages and their endings without the words. The rows are found
  // through the kind index, which leads with the type and so walks the messages and nothing else;
  // each is then looked up by its ordinal in the covering index, which holds its id and not its
  // text. The covering index leads with the conversation, so walking it for the messages would
  // read every status, turn and work row beside them. `selectHeldMessageWords` then reads the text
  // of the few that may still be waiting.
  const heldMessageEra = `generation = COALESCE(
              (SELECT d.active FROM derived_generation d WHERE d.session_id = @session), 0)`
  const heldOrdinals = (kind: 'message_queued' | 'message_unqueued') =>
    `SELECT type AS held_type, ordinal AS held_ordinal
       FROM events INDEXED BY events_kind_owner_idx
      WHERE type = '${kind}' AND session_id = @session AND ${heldMessageEra}`
  const messageRowsWithoutWords = (limit: '' | 'LIMIT @limit') =>
    db.prepare(
      `${WORKER_KEEPS_ITS_HINT}SELECT ${limit === '' ? 'events.rowid AS row,' : ''}
                held_type AS type, held_ordinal AS ordinal, created_at,
                json_valid(${PIECE_ROW_PAYLOAD}) AS valid,
                CASE WHEN json_valid(${PIECE_ROW_PAYLOAD})
                     THEN json_extract(${PIECE_ROW_PAYLOAD}, '$.messageId') END AS message_id,
                NULL AS payload
           FROM (SELECT held_type, held_ordinal FROM (
                   ${heldOrdinals('message_queued')}
                   UNION ALL
                   ${heldOrdinals('message_unqueued')}
                 ) ORDER BY held_ordinal ${limit})
           CROSS JOIN events INDEXED BY ${PIECES_COVER_INDEX.name}
             ON session_id = @session AND ${heldMessageEra}
            AND ordinal = held_ordinal AND type = held_type AND ${PIECE_ROW_TERM}
          ORDER BY held_ordinal`,
    )
  const hasPiecesCover = inTheSchema(db, 'index', PIECES_COVER_INDEX.name)
  const selectMessageRowsWithoutWords = hasPiecesCover
    ? messageRowsWithoutWords('LIMIT @limit')
    : undefined
  const selectStartupMessageKeys = hasPiecesCover ? messageRowsWithoutWords('') : undefined
  const selectHeldMessageWords = db.prepare(
    `SELECT payload FROM events
      WHERE session_id = @session AND ${heldMessageEra} AND ordinal = @ordinal`,
  )
  const selectMessagesMoved = db.prepare(
    `SELECT 1 FROM events INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = @session AND generation = @generation
        AND type IN ('message_queued', 'message_unqueued') AND ordinal > @after
      LIMIT 1`,
  )
  theFoldIndexHolds(selectMessagesMoved)
  const queueEndingStillApplies = (
    endedAt: number | undefined,
    queuedAt: number,
    stored: Record<string, unknown> | null,
  ): boolean =>
    endedAt !== undefined &&
    (endedAt >= queuedAt ||
      providerFailureHolderStoredOn(
        stored?.kind,
        stored?.appNotice,
        stored?.providerFailureHolder,
      ) === undefined)

  const selectEveryConversationAndStatus = db.prepare(`SELECT id, status FROM provider_session`)
  // One seek per kind through the kind index, merged in ordinal order: the read follows the held
  // messages, not the length of the conversation.
  const heldRows = (kind: 'message_queued' | 'message_unqueued' | 'launched') =>
    `SELECT rowid AS row, type, ordinal,
            json_valid(payload) AS valid,
            CASE WHEN json_valid(payload) THEN json_extract(payload, '$.messageId') END AS message_id,
            CASE WHEN type = 'message_queued' AND json_valid(payload)
                 THEN json_extract(payload, '$.forItsNextStart') END AS for_its_next_start,
            CASE WHEN type = 'message_queued' AND json_valid(payload)
                 THEN json_extract(payload, '$.text') END AS text,
            CASE WHEN type = 'message_queued' AND json_valid(payload) THEN payload END AS payload
       FROM events INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = @session
        AND generation = COALESCE(
              (SELECT d.active FROM derived_generation d WHERE d.session_id = @session), 0)
        AND type = '${kind}'`
  const selectHeldMessageRowsOf = db.prepare(
    `${heldRows('message_queued')}
      UNION ALL
      ${heldRows('message_unqueued')}
      UNION ALL
      ${heldRows('launched')}
      ORDER BY ordinal`,
  )
  theFoldIndexHolds(selectHeldMessageRowsOf)
  const selectStartupMessage = db.prepare(
    `SELECT json_extract(payload, '$.forItsNextStart') AS for_its_next_start,
            json_extract(payload, '$.text') AS text, payload FROM events WHERE rowid = ?`,
  )
  const selectNewestLaunchOrdinal = db.prepare(
    `SELECT ordinal FROM events INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND type = 'launched' AND session_id = @session AND ${heldMessageEra}
      ORDER BY ordinal DESC LIMIT 1`,
  )
  theFoldIndexHolds(selectNewestLaunchOrdinal)

  function* strandedMessageSteps(
    owners?: ReadonlySet<string>,
    stillGoes?: StillGoes,
  ): Generator<() => void, StrandedMessages> {
    const stranded: {
      row: number
      session_id: string
      message_id: string
      text: string | null
      payload: string
    }[] = []
    const torn: { row: number; session_id: string; ordinal: number }[] = []
    const inSnapshot = db.transaction((read: () => void) => read())
    let conversations: { id: string; status: string }[] = []
    yield () => {
      conversations = selectEveryConversationAndStatus.all() as typeof conversations
    }
    for (const conversation of conversations) {
      if (owners !== undefined && !owners.has(conversation.id)) continue
      const readConversation = () => {
        const heldHere: typeof stranded = []
        const tornHere: typeof torn = []
        const session = conversation.id
        const rows = (selectStartupMessageKeys ?? selectHeldMessageRowsOf).all({ session }) as {
          row: number
          type: string
          ordinal: number
          valid: number
          message_id: unknown
          for_its_next_start: unknown
          text: unknown
          payload: string | null
        }[]
        const ended = new Map<unknown, number>()
        const lastQueued = new Map<unknown, (typeof rows)[number]>()
        let lastTornEnding = -Infinity
        let lastStart = selectStartupMessageKeys === undefined ? -Infinity : undefined
        for (const one of rows) {
          if (one.type === 'launched') lastStart = Math.max(lastStart ?? -Infinity, one.ordinal)
          else if (one.valid !== 1) {
            tornHere.push({ row: one.row, session_id: conversation.id, ordinal: one.ordinal })
            if (one.type === 'message_unqueued')
              lastTornEnding = Math.max(lastTornEnding, one.ordinal)
          } else if (one.type === 'message_unqueued') ended.set(one.message_id, one.ordinal)
          else lastQueued.set(one.message_id, one)
        }
        if ([...lastQueued].some(([id, { ordinal }]) => (ended.get(id) ?? -1) < ordinal))
          stillGoes?.aMessageWaitsIn(conversation.id)
        if (conversation.status === 'ended' || conversation.status === 'errored') {
          torn.push(...tornHere)
          return
        }
        if (selectStartupMessageKeys !== undefined) {
          // An ending after the newest row rules out every row for that id. Otherwise the
          // original fold needs all its payloads, including any later change to Send ownership.
          for (const one of rows) {
            if (one.type !== 'message_queued' || one.valid !== 1 || one.message_id === null)
              continue
            const newest = lastQueued.get(one.message_id)!.ordinal
            const ending = ended.get(one.message_id)
            if ((ending !== undefined && ending >= newest) || lastTornEnding > newest) continue
            Object.assign(one, selectStartupMessage.get(one.row))
          }
        }
        for (const one of rows) {
          if (one.type !== 'message_queued' || one.valid !== 1 || one.message_id === null) continue
          if (one.payload === null) continue
          if (one.for_its_next_start === 1) {
            lastStart ??=
              (selectNewestLaunchOrdinal.get({ session }) as { ordinal: number } | undefined)
                ?.ordinal ?? -Infinity
            if (lastStart <= one.ordinal) continue
          }
          const latest = lastQueued.get(one.message_id)
          if (
            latest !== undefined &&
            latest !== one &&
            typeof aStoredObject(latest.payload)?.sendInProgress === 'boolean'
          )
            continue
          const stored = aStoredObject(one.payload)
          const origin = moveOriginOf(stored?.movedFrom)
          if (origin !== undefined) {
            const decisionRow = selectTheDecisionOn.get(
              origin.sessionId,
              activeGeneration(origin.sessionId),
              origin.requestId,
            ) as { payload: string } | undefined
            const decision = aStoredObject(decisionRow?.payload ?? null)
            const receipt = moveReceiptOf(decision?.movedTo)
            if (
              actedByFrom(decision?.by)?.who === 'a-person' &&
              receipt?.sessionId === conversation.id &&
              receipt.messageId === one.message_id
            )
              continue
          }
          if (
            queueEndingStillApplies(ended.get(one.message_id), one.ordinal, stored) ||
            lastTornEnding > one.ordinal
          )
            continue
          heldHere.push({
            row: one.row,
            session_id: conversation.id,
            message_id: one.message_id as string,
            text: one.text as string | null,
            payload: one.payload,
          })
        }
        stranded.push(...heldHere)
        torn.push(...tornHere)
      }
      yield () => {
        if (selectStartupMessageKeys === undefined || db.inTransaction) readConversation()
        else inSnapshot(readConversation)
      }
    }
    const byRow = (a: { row: number }, b: { row: number }): number => a.row - b.row
    return {
      stranded: stranded.sort(byRow).map((held) => ({
        session_id: held.session_id,
        message_id: held.message_id,
        text: held.text,
        payload: held.payload,
      })),
      torn: torn.sort(byRow).map((one) => ({ session_id: one.session_id, ordinal: one.ordinal })),
    }
  }

  function strandedMessages(owners?: ReadonlySet<string>, stillGoes?: StillGoes): StrandedMessages {
    const steps = strandedMessageSteps(owners, stillGoes)
    let next = steps.next()
    while (!next.done) {
      next.value()
      next = steps.next()
    }
    return next.value
  }
  const piecesKept = keptUntilItsLedgerGrows(
    foldPiecesKept,
    (owner, generation, after, held) =>
      carryThePieces(owner, generation, after, held)?.kept ?? null,
    'pieces',
  )
  // The pieces fold skips a row it cannot read whether or not it is told, so a read that keeps no
  // count is told only so that what it folds is kept.
  const untold: SkipNote = () => {}
  const piecesOfSession = (owner: string, noteSkip: SkipNote = untold) => {
    const kept = piecesKept(owner, noteSkip)
    // A kept fold read back from the window checkpoint brings its stall evidence with it.
    pieceStallOrdinals.set(kept.answer, kept.stalled)
    return kept.answer
  }
  /**
   * The same kept pieces, each with when it last changed as the fold saw it, for the turn block.
   * Only the app's own store reads it: the window's saved folds hold the rows without those times.
   */
  const turnBlockPiecesOfSession = (owner: string, noteSkip: SkipNote = untold) =>
    withTheirChangeTimes(piecesKept(owner, noteSkip).answer)
  const stallsToldToSession = keptUntilItsLedgerGrows(
    foldStallsToldToSession,
    (session, generation, after, held) =>
      selectStallsToldMoved.get({ session, generation, after }) === undefined ? held : null,
    'stalls',
  )
  const questionState = ({ piece, raisedBy }: RaisedQuestion) => ({ piece, raisedBy })
  const questionStatesInSession = keptUntilItsLedgerGrows(
    (sessionId, noteSkip) => readRaisedQuestions(sessionId, noteSkip, questionState),
    questionsCarriedForward(questionState),
    'question-states',
  )

  const messagesWaitingKept = keptUntilItsLedgerGrows(
    (sessionId, noteSkip) => foldMessagesWaitingIn(sessionId, noteSkip),
    // A ledger that grew by rows other than messages leaves what is waiting as it was.
    (session, generation, after, held) =>
      selectMessagesMoved.get({ session, generation, after }) === undefined ? held : null,
    'messages',
  )

  type ReconciliationReading = ReturnType<SessionStore['reconciliationPieces']>
  type ReconciliationCutRead = number | null | undefined | 'unread'
  /** `driven` is computed on each use. */
  interface ReconciliationKept {
    readonly pieces: readonly PieceRow[]
    readonly newestTurn: string | null
    readonly before: ReconciliationCutRead
    readonly atTheCut: readonly PieceRow[] | null
    /** The pieces fold after the kept rows, carried forward across turns as they start and end. */
    readonly kept: PiecesKept
  }

  function reconciliationCutOrUnread(owner: string, turn: string): ReconciliationCutRead {
    try {
      return reconciliationCut(owner, turn)
    } catch {
      return 'unread'
    }
  }

  function foldReconciliationPieces(owner: string, noteSkip?: SkipNote): ReconciliationKept {
    const newestTurn = theNewestTurn(owner)
    const before = newestTurn === null ? null : reconciliationCutOrUnread(owner, newestTurn)
    let complete = true
    const skipped: SkipNote = (ordinal, cause) => {
      complete = false
      noteSkip?.(ordinal, cause)
    }
    if (typeof before !== 'number') {
      const kept = piecesKept(owner, skipped)
      pieceStallOrdinals.set(kept.answer, kept.stalled)
      const atTheCut = before === undefined && complete ? kept.answer : null
      return { pieces: kept.answer, newestTurn, before, atTheCut, kept }
    }
    let atTheCut: readonly PieceRow[] | null = null
    let fold: PieceFold | null = null
    const pieces = foldPiecesOfSession(
      owner,
      skipped,
      undefined,
      (at) => {
        fold = at
      },
      {
        before,
        read: (cut) => {
          atTheCut = cut
        },
      },
    )
    const stalled = pieceStallOrdinals.get(pieces) ?? new Map<string, number>()
    return { pieces, newestTurn, before, atTheCut, kept: { answer: pieces, fold, stalled } }
  }

  function reconciliationReading(owner: string, kept: ReconciliationKept): ReconciliationReading {
    const { pieces, newestTurn, before, atTheCut } = kept
    if (newestTurn === null || before === null) return { pieces, newestTurn, driven: [] }
    if (before === 'unread' || atTheCut === null) return { pieces, newestTurn, driven: null }
    try {
      return {
        pieces,
        newestTurn,
        driven: piecesThatDrove(owner, atTheCut, recordedTurnOpeningOf(owner, newestTurn)),
      }
    } catch {
      // The current pieces remain usable when the separate historical fact is unread.
      return { pieces, newestTurn, driven: null }
    }
  }

  /**
   * While the turn is still open (cut `undefined`) the current pieces are the cut. A turn that ends
   * after the kept rows is cut where it ended; a cut among rows already folded is folded whole.
   */
  function carryTheReconciliationForward(
    owner: string,
    generation: number,
    after: number,
    held: ReconciliationKept,
  ): ReconciliationKept | null {
    const newestTurn = theNewestTurn(owner)
    const before = newestTurn === null ? null : reconciliationCutOrUnread(owner, newestTurn)
    const cutAgain = typeof before === 'number' && before !== held.before
    if (cutAgain && before <= after) return null
    const cut = cutAgain ? before : undefined
    const carried = carryThePieces(owner, generation, after, held.kept, cut)
    if (carried === null || (cutAgain && carried.atTheCut === null)) return null
    const pieces = carried.kept.answer
    const atTheCut =
      before === undefined
        ? pieces
        : cutAgain
          ? carried.atTheCut
          : typeof before === 'number'
            ? held.atTheCut
            : null
    return { pieces, newestTurn, before, atTheCut, kept: carried.kept }
  }

  const reconciliationPiecesKept = keptUntilItsLedgerGrows(
    foldReconciliationPieces,
    carryTheReconciliationForward,
    'reconciliation',
  )

  function foldMessagesWaitingIn(
    sessionId: string,
    noteSkip: SkipNote | undefined,
    maximumRows?: number,
  ): ReturnType<SessionStore['messagesWaitingIn']> {
    const bound = maximumRows === undefined ? Number.MAX_SAFE_INTEGER : maximumRows + 1
    const read = (selectMessageRowsWithoutWords ?? selectMessagesWaitingIn).all({
      session: sessionId,
      limit: bound,
    }) as {
      type: string
      ordinal: number
      created_at: number
      valid: number
      message_id: unknown
      payload: string | null
    }[]
    if (maximumRows !== undefined && read.length > maximumRows) {
      noteSkip?.(THE_WHOLE_LEDGER)
      return []
    }
    for (const row of read) {
      if (row.valid !== 1 || !isAStoredId(row.message_id)) {
        noteSkip?.(row.ordinal)
      }
    }
    const ended = new Map<unknown, number>()
    let lastTornEnding = -Infinity
    for (const row of read) {
      if (row.type !== 'message_unqueued') continue
      if (row.valid === 1) ended.set(row.message_id, row.ordinal)
      else lastTornEnding = Math.max(lastTornEnding, row.ordinal)
    }
    const mayWait = (row: (typeof read)[number]) =>
      row.type === 'message_queued' &&
      row.valid === 1 &&
      row.message_id !== null &&
      lastTornEnding <= row.ordinal
    if (selectMessageRowsWithoutWords !== undefined) {
      // A message whose ending comes after its newest row cannot be waiting, whatever its words
      // say, so only the others are read in full.
      const newest = new Map<unknown, number>()
      for (const row of read) if (mayWait(row)) newest.set(row.message_id, row.ordinal)
      for (const row of read) {
        if (!mayWait(row)) continue
        const ending = ended.get(row.message_id)
        if (ending !== undefined && ending >= newest.get(row.message_id)!) continue
        row.payload =
          (
            selectHeldMessageWords.get({ session: sessionId, ordinal: row.ordinal }) as
              { payload: string | null } | undefined
          )?.payload ?? null
      }
    }
    const rows = read.filter(
      (row): row is typeof row & { payload: string } => mayWait(row) && row.payload !== null,
    )
    const latest = new Map(rows.map((row) => [row.message_id, row]))
    const readSendStates = new Set<unknown>()
    const waiting = rows.flatMap((row) => {
      const last = latest.get(row.message_id) ?? row
      const lastStored = aStoredObject(last.payload)
      const hasSendState = typeof lastStored?.sendInProgress === 'boolean'
      if (hasSendState && readSendStates.has(row.message_id)) return []
      if (hasSendState) readSendStates.add(row.message_id)
      // Keep the first queue position while reading the latest Send ownership.
      const current = hasSendState ? last : row
      const stored = current === last ? lastStored : aStoredObject(row.payload)
      const messageId = stored?.messageId
      if (stored === null || typeof messageId !== 'string') return []
      if (stored.sendInProgress === true) return []
      if (queueEndingStillApplies(ended.get(messageId), current.ordinal, stored)) return []
      const unansweredQuestion = theQuestionItAsks(stored.unansweredQuestion)?.asks
      const piece = isAStoredId(stored.piece) ? stored.piece : null
      const label =
        piece !== null && typeof stored.label === 'string' && pieceNumbersOf(stored.label) !== null
          ? stored.label
          : null
      const holder = providerFailureHolderStoredOn(
        stored.kind,
        stored.appNotice,
        stored.providerFailureHolder,
      )
      const pressed = aPressStamp(stored.pressed)
      const retry = stored.retryAfterUsageRefusal as
        { account?: unknown; at?: unknown } | null | undefined
      return [
        {
          messageId,
          kind: isMailboxKind(stored.kind) ? stored.kind : 'work',
          text: typeof stored.text === 'string' ? stored.text : '',
          attachments: attachmentsStoredOn(row.payload).attachments ?? [],
          authorship: authorshipStoredOn(row.payload),
          at: row.created_at,
          ...(stored.sendInProgress === false ? { sendInProgress: false as const } : {}),
          ...(piece === null ? {} : { piece }),
          ...(label === null ? {} : { label }),
          ...(piece !== null && stored.rebrief === true ? { rebrief: true as const } : {}),
          ...(isAStoredId(stored.drives) ? { drives: stored.drives } : {}),
          ...(isAStoredId(stored.about) ? { about: stored.about } : {}),
          ...(holder === undefined ? {} : { providerFailureHolder: holder }),
          ...(retry != null &&
          typeof retry.at === 'number' &&
          (retry.account === null || typeof retry.account === 'string')
            ? { retryAfterUsageRefusal: { account: retry.account, at: retry.at } }
            : {}),
          ...(theQuestionItAsks(stored.asks) ?? {}),
          ...(unansweredQuestion === undefined ? {} : { unansweredQuestion }),
          ...(isAStoredId(stored.messageAct) ? { messageAct: stored.messageAct } : {}),
          ...(pressed === undefined ? {} : { pressed }),
        },
      ]
    })
    return waiting.sort((a, b) => heldOrder({ ...a, since: a.at }, { ...b, since: b.at }))
  }

  /** One ledger's pieces, and where their fold stood after its last row, to carry it forward. */
  interface PiecesKept {
    readonly answer: readonly PieceRow[]
    /** `null` when no piece was ever given there, so nothing was folded. */
    readonly fold: PieceFold | null
    /** The source ordinal of each stall the fold saw, kept with it as `pieceStallOrdinals` holds it. */
    readonly stalled: ReadonlyMap<string, number>
  }

  /** A ledger's rows the pieces fold reads, its turns among them, in ordinal order. */
  const pieceRows = (owner: string, generation: number, from: number, before: number) =>
    inOrdinalOrder(
      () => selectPieceEvents.iterate(owner, generation, from, before) as Iterable<EventRow>,
      () => selectPieceTurns.iterate(owner, generation, from, before) as Iterable<EventRow>,
    )

  function foldPiecesKept(owner: string, noteSkip?: SkipNote): PiecesKept {
    const kept: { fold?: PieceFold } = {}
    const answer = foldPiecesOfSession(owner, noteSkip, undefined, (at) => {
      kept.fold = at
    })
    return { answer, fold: kept.fold ?? null, stalled: pieceStallOrdinals.get(answer) ?? new Map() }
  }

  /**
   * `held` carried over the rows after `after`; with `cut`, an exclusive cut among those rows, also
   * the pieces at it. Null, so the whole fold runs again: an unreadable appended row, a first
   * `work_given` when nothing was folded, a fold that did not report where it stopped, or an error.
   */
  function carryThePieces(
    owner: string,
    generation: number,
    after: number,
    held: PiecesKept,
    cut?: number,
  ): { readonly kept: PiecesKept; readonly atTheCut: readonly PieceRow[] | null } | null {
    try {
      const rows = [...pieceRows(owner, generation, after + 1, Number.POSITIVE_INFINITY)]
      const unchanged = { kept: held, atTheCut: cut === undefined ? null : held.answer }
      if (rows.length === 0) return unchanged
      let readable = true
      const unreadable = () => {
        readable = false
      }
      if (held.fold === null) {
        const added = [...persistedEventsFrom(rows, unreadable)]
        if (!readable) return null
        return added.some((entry) => entry.event.type === 'work_given') ? null : unchanged
      }
      const stalled = new Map(held.stalled)
      const kept: { fold?: PieceFold } = {}
      const options = {
        ...pieceFoldOptions(owner, stalled),
        from: held.fold,
        keep: (at: PieceFold) => {
          kept.fold = at
        },
      }
      let atTheCut: readonly PieceRow[] | null = null
      const answer =
        cut === undefined
          ? derivePieces(owner, persistedEventsFrom(rows, unreadable), options)
          : piecesAtTheCutAndNow(owner, rows, cut, options, unreadable, (pieces) => {
              atTheCut = pieces
            })
      if (!readable || kept.fold === undefined) return null
      pieceStallOrdinals.set(answer, stalled)
      return { kept: { answer, fold: kept.fold, stalled }, atTheCut }
    } catch {
      return null
    }
  }

  function pieceFoldOptions(owner: string, stalled: Map<string, number>) {
    const row = selectProviderOf.get(owner) as
      { provider: string; server: string | null } | undefined
    const provider = row?.provider
    const supported =
      provider !== undefined && (SUPPORTED_PROVIDERS as readonly string[]).includes(provider)
        ? (provider as Provider)
        : undefined
    return {
      ...(checkFoldState === undefined
        ? {}
        : {
            checkState: (state: readonly unknown[], complete?: boolean) =>
              checkFoldState([...state, stalled], complete),
          }),
      backgroundWakesIt:
        supported !== undefined && isAvailable(capabilitiesFor(supported).backgroundWake),
      onStall: (piece: string, ordinal: number) => stalled.set(piece, ordinal),
      ...(supported === undefined ? {} : { provider: supported }),
      ...(row?.server == null ? {} : { server: row.server }),
    }
  }

  function foldPiecesOfSession(
    owner: string,
    noteSkip?: SkipNote,
    before?: number,
    keep?: (fold: PieceFold) => void,
    cut?: { readonly before: number; readonly read: (pieces: readonly PieceRow[] | null) => void },
  ): readonly PieceRow[] {
    const generation = activeGeneration(owner)
    const stalled = new Map<string, number>()
    const options = pieceFoldOptions(owner, stalled)
    let complete = true
    const skipped: SkipNote = (ordinal) => {
      complete = false
      noteSkip?.(ordinal)
    }
    return readOrSkip(owner, skipped, [], () => {
      const floor = pieceFoldFloor(owner, generation, options.backgroundWakesIt)
      if (floor === null) {
        cut?.read([])
        return []
      }
      const rows = pieceRows(owner, generation, floor, before ?? Number.POSITIVE_INFINITY)
      const folding = {
        ...options,
        // Told after the last row: a fold that skipped one is never carried forward.
        ...(keep === undefined
          ? {}
          : {
              keep: (at: PieceFold) => {
                if (complete) keep(at)
              },
            }),
      }
      const pieces =
        cut === undefined
          ? derivePieces(owner, persistedEventsFrom(rows, skipped), folding)
          : piecesAtTheCutAndNow(owner, rows, cut.before, folding, skipped, cut.read)
      if (complete) {
        if (before === undefined) pieceStallOrdinals.set(pieces, stalled)
        return pieces
      }
      // A skipped revision can change any piece's condition; absence is unknown on this read.
      return besideItsChangeTimes(
        pieces,
        pieces.map(({ definitionOfDone: _condition, ...piece }) => {
          void _condition
          return piece
        }),
      )
    })
  }

  function piecesThatDrove(
    owner: string,
    folded: readonly PieceRow[],
    opening: UserTurnEvent | null,
  ): readonly string[] {
    const pieces = folded.filter((one) => one.state === 'working').map((one) => one.piece)
    const root = workSql().rootOwnedBy.get(owner) as WorkDbRow | undefined
    const named =
      opening === null
        ? []
        : theMessagesOf(opening).flatMap((one) => (one.drives === undefined ? [] : [one.drives]))
    if (root !== undefined && (named.length === 0 || named.includes(root.id))) pieces.push(root.id)
    return pieces
  }

  function pieceFoldFloor(
    owner: string,
    generation: number,
    backgroundWakesIt: boolean,
  ): number | null {
    const mayKeep = theFoldsMayBeKept()
    const known = mayKeep ? pieceFoldFloors.get(owner) : undefined
    if (known !== undefined && known.generation === generation) return known.floor
    const first = (
      selectFirstPieceGiven.get(owner, generation) as { ordinal: number | null } | undefined
    )?.ordinal
    if (first === undefined || first === null) return null
    const turn = selectTurnOpenedBefore.get(owner, generation, first) as
      { ordinal: number } | undefined
    const levels = backgroundWakesIt
      ? [
          { type: 'background_work', path: '$.running' },
          { type: 'scheduled_work', path: '$.jobs' },
        ].map(
          (level) =>
            selectLevelStatedBefore.get({ session: owner, generation, before: first, ...level }) as
              { ordinal: number; stated: number } | undefined,
        )
      : []
    const floor = Math.min(
      first,
      ...(turn === undefined ? [] : [turn.ordinal]),
      ...levels.flatMap((level) =>
        level === undefined || level.stated === 0 ? [] : [level.ordinal],
      ),
    )
    if (mayKeep) pieceFoldFloors.set(owner, { generation, floor })
    return floor
  }

  function foldStallsToldToSession(sessionId: string, noteSkip?: SkipNote): ReadonlySet<string> {
    const generation = activeGeneration(sessionId)
    const entries = toPersistedEvents(
      selectStallsTold.all(sessionId, generation, sessionId, generation) as EventRow[],
      noteSkip,
    )
    return readOrSkip(sessionId, noteSkip, new Set<string>(), () => toldIn(entries))
  }

  function toldIn(entries: readonly PersistedEvent[]): ReadonlySet<string> {
    const abandoned = new Set<string>()
    for (const entry of entries) {
      const event = entry.event
      if (event.type !== 'message_unqueued') continue
      if (event.reason !== 'abandoned' && event.reason !== 'cancelled') continue
      if (event.messageId === undefined) continue
      abandoned.add(event.messageId)
    }
    const told = new Set<string>()
    for (const entry of entries) {
      const event = entry.event
      if (event.type !== 'work_stall_told') continue
      if (event.messageId !== undefined && abandoned.has(event.messageId)) continue
      told.add(toldOf(event.piece, event.how === 'pushed' ? event.cause : null))
    }
    return told
  }

  function readRaisedQuestions<T>(
    sessionId: string,
    noteSkip: SkipNote | undefined,
    project: (question: RaisedQuestion) => T,
  ): ReadonlyMap<string, T> {
    return readOrSkip(sessionId, noteSkip, new Map<string, T>(), () =>
      wordsIn(
        sessionId,
        selectQuestionsRaised.iterate(
          sessionId,
          activeGeneration(sessionId),
          Number.NEGATIVE_INFINITY,
        ) as Iterable<RaisedQuestionRow>,
        noteSkip,
        project,
      ),
    )
  }

  function piecesGivenBySession(giver: string, unread?: RowsUnread): readonly PieceRow[] {
    return (selectOwnersGivenWorkBy.all(giver) as GivenWorkRow[])
      .flatMap((row) => piecesOfSession(row.id, unread?.in(row.id)))
      .filter((piece) => piece.giver === giver)
      .sort((left, right) => left.givenAt - right.givenAt || (left.piece < right.piece ? -1 : 1))
  }

  function itsServerWasRemoved(sessionId: string): boolean {
    return selectOnARemovedServer.get(sessionId) !== undefined
  }

  function whatThisConversationIsWaitingOn(
    sessionId: string,
    unread?: RowsUnread,
    work?: WindowOpenWork,
  ): WhatAConversationIsWaitingOn {
    const mine = unread?.in(sessionId)
    const routings = routedRequestsOfSession(sessionId, mine)
    const raised = oneSnapshot
      ? questionStatesInSession(sessionId, mine)
      : questionsRaisedInSession(sessionId, mine)
    return {
      answers: new Set(openQuestionsByWork(routings, raised).keys()),
      aPerson: aPersonOwesAnAnswerIn(routings),
      childrenOpen: new Set(
        (work === undefined
          ? piecesGivenBySession(sessionId, unread).filter((piece) => TASK_IS_OPEN[piece.state])
          : work.givenBy(sessionId, unread)
        ).map((piece) => piece.parent),
      ),
      itsServerWasRemoved: itsServerWasRemoved(sessionId),
    }
  }

  function oneWaitReadPerHolder(
    unread: RowsUnread,
    work?: WindowOpenWork,
  ): (holder: string) => WhatAConversationIsWaitingOn {
    return oncePerAnswer((holder) => whatThisConversationIsWaitingOn(holder, unread, work))
  }

  return {
    selectOwnersGivenWorkBy,
    selectStallsTold,
    selectStallsToldMoved,
    selectTheDecisionOn,
    selectEveryConversationAndStatus,
    strandedMessageSteps,
    strandedMessages,
    piecesOfSession,
    turnBlockPiecesOfSession,
    stallsToldToSession,
    questionStatesInSession,
    messagesWaitingKept,
    reconciliationCutOrUnread,
    foldReconciliationPieces,
    reconciliationReading,
    reconciliationPiecesKept,
    foldMessagesWaitingIn,
    foldPiecesKept,
    foldPiecesOfSession,
    piecesThatDrove,
    piecesGivenBySession,
    oneWaitReadPerHolder,
    itsServerWasRemoved,
  }
}

export type { StrandedMessages }
