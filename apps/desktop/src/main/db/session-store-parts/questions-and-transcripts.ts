import { ROUTED_PARENT, ROUTED_TO } from '../routing-parent-index'
import { aPersonsOwnWords } from '../../../shared/a-persons-own-words'
import type { TheQuestionItAsks, TranscriptEvent } from '../../../shared/conversation-events'
import {
  type AskToStop,
  howWorkStopped,
  type LastEndedTurn,
  type StopReading,
  type StopsRead,
  type WhereAnAskLanded,
  WHO_STOPPED_IT,
  whoCancelledIt,
  type WhoStoppedIt,
} from '../../../shared/how-work-stopped'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
import {
  capped,
  PREVIEW_CAP,
  previewOf,
  type ReceivedInATurn,
  sentAbout,
  type TaskRecordExchange,
  type TranscriptRead,
  type TranscriptPage,
  type TranscriptTurn,
  type Words,
  WORDS_CAP,
  writtenBy,
} from '../../../shared/last-exchange'
import { moveOfferOf, moveReceiptOf } from '../../../shared/move-request'
import { failureAtTurnEnd } from '../../../shared/piece-fold'
import type { QuestionAskedEvent } from '../../../shared/question-contracts'
import { MAX_TURN_PARTS, theMessagesOf } from '../../../shared/runtime-ipc'
import { type ActedBy, actedByFrom } from '../../../shared/who-did-it'
import type { AppDatabase } from '../connection'
import { FOLD_TERM } from '../fold-index'
import { prepareWrittenAt } from '../human-answer-reader'
import type { EventRow } from '../ledger-row-types'
import { TURN_ENDING_EVIDENCE_TERM } from '../turn-ending-evidence'
import type { RowsUnread, SkipNote } from '../../../shared/rows-unread'
import {
  aStoredObject,
  isAStoredId,
  noteUnreadRow,
  theQuestionItAsks,
  toPersistedEvents,
} from '../stored-event-codec'
import type { SessionStore } from './session-store-contract'
import {
  type AskRow,
  CLOSED_TURNS_FOR_PROVIDER_FAILURE,
  type ClosedTurnRow,
  type ExchangeRow,
  type OpenTurnRow,
  PERSON_LAST_WROTE_WITHIN_TURNS,
  type ProviderFailureEpisode,
  type ProviderFailureAt,
  type ProviderFailureEvidence,
} from './session-store-rows'
import { countedOrKept, readOrSkip, theFoldIndexHolds } from './store-helpers'
import type { createTurnReadsPart } from './turn-reads'
import type { createAgentIdentitiesPart } from './agent-identities'
import type { createPieceFoldsPart } from './piece-folds'
import type { createWorkReadsPart } from './work-reads'

type FromTurnReads = Pick<
  ReturnType<typeof createTurnReadsPart>,
  | 'activeGeneration'
  | 'questionsRaisedInSession'
  | 'routedRequestsOfSession'
  | 'selectOpenTurn'
  | 'selectTheTurnsOpening'
>

type FromAgentIdentities = Pick<
  ReturnType<typeof createAgentIdentitiesPart>,
  'selectNewestTurnsOpened'
>

type FromPieceFolds = Pick<
  ReturnType<typeof createPieceFoldsPart>,
  'questionStatesInSession' | 'selectTheDecisionOn'
>

type FromWorkReads = Pick<
  ReturnType<typeof createWorkReadsPart>,
  'MAIN_THREAD_WORDS' | 'receivedOn' | 'selectLastClosedTurn'
>

interface QuestionsPartDeps
  extends FromTurnReads, FromAgentIdentities, FromPieceFolds, FromWorkReads {
  readonly db: AppDatabase
  readonly checkTranscriptCancelled?: () => void
}

type QuestionsMethods = Pick<
  SessionStore,
  | 'routedRequestsOf'
  | 'lastEndedTurn'
  | 'providerFailureEpisode'
  | 'whenAPersonLastWrote'
  | 'requestsItsLastEndedTurnInterrupted'
  | 'lastExchange'
  | 'lastExchangeForTaskRecord'
  | 'whatOpenedTheLastEndedTurn'
  | 'transcript'
  | 'lastAskToStop'
  | 'lastExplicitStopRequest'
  | 'questionsRaisedIn'
  | 'questionStatesIn'
  | 'whoRoutedToWhom'
  | 'theRequestRouted'
  | 'latestMoveOffer'
  | 'theDecisionOn'
  | 'questionsRoutedTo'
>

export function createQuestionsPart(deps: QuestionsPartDeps) {
  const {
    db,
    checkTranscriptCancelled,
    activeGeneration,
    MAIN_THREAD_WORDS,
    questionsRaisedInSession,
    questionStatesInSession,
    receivedOn,
    routedRequestsOfSession,
    selectLastClosedTurn,
    selectNewestTurnsOpened,
    selectOpenTurn,
    selectTheDecisionOn,
    selectTheTurnsOpening,
  } = deps
  const selectClosedTurnsForProviderFailure = db.prepare(
    `SELECT id FROM turn
       WHERE session_id = ? AND generation = ? AND closed_at IS NOT NULL
       ORDER BY ordinal DESC LIMIT ?`,
  )
  const selectWhoRoutedToWhom = db.prepare(
    `SELECT DISTINCT session_id AS asker, ${ROUTED_PARENT} AS parent
       FROM events
      WHERE type = 'request_routed' AND ${ROUTED_TO} IS NOT 'a-person'`,
  )
  const selectWhoRoutedToParent = db.prepare(
    `SELECT DISTINCT session_id AS asker, ${ROUTED_PARENT} AS parent
       FROM events WHERE type = 'request_routed' AND ${ROUTED_PARENT} = ?
       AND ${ROUTED_TO} IS NOT 'a-person'`,
  )
  const selectLatestMoveOffer = db.prepare(
    `SELECT payload FROM events INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = ? AND generation = ? AND type = 'question_asked'
        AND CASE WHEN json_valid(payload) THEN json_type(payload, '$.move') END = 'object'
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectTheRequestRouted = db.prepare(
    `SELECT ordinal, payload, created_at FROM events
        INDEXED BY events_session_ordinal_uq
      WHERE session_id = @session AND generation = @generation
        AND type IN ('permission_request', 'user_input_request')
        AND ordinal < (SELECT max(ordinal) FROM events
                          INDEXED BY events_request_routed_idx
                        WHERE session_id = @session AND type = 'request_routed'
                          AND generation = @generation
                          AND CASE WHEN json_valid(payload)
                                THEN json_extract(payload, '$.requestId') END = @request)
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectLastTurnEndingEvents = db.prepare(
    `SELECT type, ordinal, payload, created_at FROM events
      WHERE turn_id = ? AND ${TURN_ENDING_EVIDENCE_TERM}
        AND (type = 'provider_turn' OR (session_id = ? AND generation = ?))
      ORDER BY ordinal`,
  )
  // The unary pluses keep session_id and generation off the indexes, so the turn's rows are found
  // through events_turn_idx where `withOptionalIndexes` strips the INDEXED BY hint (read-only).
  const selectProviderFailureTurnEnd = db.prepare(
    `SELECT type, ordinal, payload, created_at FROM events INDEXED BY events_turn_idx
       WHERE +session_id = ? AND +generation = ? AND turn_id = ?
         AND (type IN ('turn', 'work_interrupted')
           OR (type = 'user_decision' AND CASE WHEN json_valid(payload)
             THEN json_extract(payload, '$.outcome') = 'cancel' ELSE 1 END))
       ORDER BY ordinal LIMIT ?`,
  )
  const selectOpeningBeforeFailureTurn = db.prepare(
    `SELECT ordinal FROM events
       WHERE session_id = ? AND generation = ? AND ordinal < ? AND turn_id IS NOT ?
         AND type IN ('user_turn', 'provider_turn')
       ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectSentBeforeFailureOpening = db.prepare(
    `SELECT ordinal, payload FROM events INDEXED BY events_fold_idx
       WHERE ${FOLD_TERM} AND session_id = ? AND generation = ? AND type = 'message_unqueued'
         AND ordinal > ? AND ordinal < ?
         -- A message an earlier turn received while it ran is recorded as sent under that turn.
         AND (turn_id IS NULL OR turn_id = ?)
         AND CASE WHEN json_valid(payload) THEN json_extract(payload, '$.reason') = 'sent'
                  ELSE 1 END
       ORDER BY ordinal LIMIT ?`,
  )
  theFoldIndexHolds(selectSentBeforeFailureOpening)
  const selectQueueRowForFailure = db.prepare(
    `SELECT payload FROM events INDEXED BY events_kind_owner_idx
       WHERE type = 'message_queued' AND session_id = ? AND generation = ? AND ordinal < ?
         AND CASE WHEN json_valid(payload) THEN json_extract(payload, '$.messageId') = ? END
       ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectRequestsTheLastClosedTurnInterrupted = db.prepare(
    `SELECT CASE WHEN json_valid(payload) THEN json_extract(payload, '$.requestId') END AS request
       FROM events INDEXED BY events_turn_idx
      WHERE session_id = ? AND generation = ? AND type = 'request_interrupted'
        AND turn_id = (SELECT id FROM turn
                        WHERE session_id = ? AND generation = ? AND closed_at IS NOT NULL
                        ORDER BY ordinal DESC LIMIT 1)
      ORDER BY ordinal`,
  )
  const selectNewestReceived = db.prepare(
    `SELECT type, CASE WHEN json_valid(payload) THEN payload END AS payload, ordinal FROM events
      WHERE session_id = ? AND generation = ? AND type = 'user_turn'
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectNewestAnswerAfter = db.prepare(
    `SELECT type, CASE WHEN json_valid(payload) THEN payload END AS payload, ordinal,
            created_at AS at
       FROM events
      WHERE session_id = ? AND generation = ? AND ordinal > ? AND ${MAIN_THREAD_WORDS}
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const writtenAt = prepareWrittenAt(db)
  const selectNextReceivedAfter = db.prepare(
    `SELECT ordinal FROM events
      WHERE session_id = ? AND generation = ? AND type IN ('user_turn', 'provider_turn')
        AND ordinal > ?
      ORDER BY ordinal ASC LIMIT 1`,
  )
  const selectWhatEndedBefore = db.prepare(
    `SELECT json_extract(payload, '$.ended.summary') AS summary FROM events
      WHERE session_id = @session AND generation = @generation AND type = 'background_work'
        AND ordinal < @before
        AND ordinal > coalesce((SELECT ordinal FROM events
                                 WHERE session_id = @session AND generation = @generation
                                   AND type IN ('turn', 'user_turn', 'provider_turn', 'reopened')
                                   AND ordinal < @before
                                 ORDER BY ordinal DESC LIMIT 1), -1)
        AND json_valid(payload) AND json_type(payload, '$.ended.summary') = 'text'
      ORDER BY ordinal ASC`,
  )
  const selectAProviderTurnAfter = db.prepare(
    `SELECT 1 AS began FROM events
      WHERE session_id = ? AND generation = ? AND type = 'provider_turn' AND ordinal > ?
      LIMIT 1`,
  )
  const selectExchangeRowsBetween = db.prepare(
    `SELECT type, CASE WHEN json_valid(payload) THEN payload END AS payload, ordinal FROM events
      WHERE session_id = ? AND generation = ? AND ordinal >= ? AND ordinal < ?
        AND (type IN ('user_turn', 'provider_turn') OR ${MAIN_THREAD_WORDS})
      ORDER BY ordinal ASC`,
  )
  // A turn's opening rows in a time range, before a place; with the kind flag set, only those a
  // message opened.
  const turnStartsIn = `session_id = ? AND generation = ? AND type IN ('user_turn', 'provider_turn')
        AND created_at BETWEEN ? AND ? AND (? = 0 OR type = 'user_turn') AND ordinal < ?`
  const selectTurnStarts = db.prepare(
    `SELECT ordinal, type, created_at AS at FROM events WHERE ${turnStartsIn}
      ORDER BY ordinal DESC`,
  )
  const selectNewestTurnStarts = db.prepare(
    `SELECT ordinal, type, created_at AS at FROM events WHERE ${turnStartsIn}
      ORDER BY ordinal DESC LIMIT ?`,
  )
  const countTurnStarts = db.prepare(`SELECT COUNT(*) AS matched FROM events WHERE ${turnStartsIn}`)
  const selectTurnStartsWithPayload = db.prepare(
    `SELECT ordinal, type, created_at AS at,
            CASE WHEN json_valid(payload) THEN payload END AS payload FROM events
      WHERE ${turnStartsIn}
      ORDER BY ordinal DESC`,
  )
  const searchedRows = {
    both: `(e.type = 'user_turn' OR (e.type = 'assistant_message'
             AND json_extract(e.payload, '$.parentToolCallId') IS NULL))`,
    received: `e.type = 'user_turn'`,
    answers: `(e.type = 'assistant_message'
             AND json_extract(e.payload, '$.parentToolCallId') IS NULL)`,
  }
  // SQLite's own `lower()` folds only A to Z, so a search word folded in JavaScript would never meet
  // "Über" or "Émile" there: both sides fold with the one function.
  const foldForSearch = (text: string) => text.toLocaleLowerCase('en')
  db.function('fold_for_search', { deterministic: true }, (text: unknown) => {
    checkTranscriptCancelled?.()
    return typeof text === 'string' ? foldForSearch(text) : null
  })
  const searchTurnStartsIn = (rows: string) =>
    db.prepare(
      `SELECT DISTINCT (SELECT MAX(u.ordinal) FROM events u
                         WHERE u.session_id = e.session_id AND u.generation = e.generation
                           AND u.type IN ('user_turn', 'provider_turn')
                           AND u.ordinal <= e.ordinal) AS start
        FROM events e
        WHERE e.session_id = ? AND e.generation = ? AND json_valid(e.payload)
          AND ${rows}
          AND instr(fold_for_search(json_extract(e.payload, '$.text')), ?) > 0
          AND start IS NOT NULL`,
    )
  const selectSearchTurnStarts = {
    both: searchTurnStartsIn(searchedRows.both),
    received: searchTurnStartsIn(searchedRows.received),
    answers: searchTurnStartsIn(searchedRows.answers),
  }
  const selectLastStop = db.prepare(
    `SELECT payload, created_at, turn_id, type, ordinal FROM events
      WHERE type = 'work_interrupted' AND session_id = ? AND generation = ? AND json_valid(payload)
      ORDER BY ordinal DESC LIMIT 1`,
  )
  // A Stop and send writes its own command on the row just before the stop's.
  const selectLastStopOfItAlone = db.prepare(
    `SELECT payload, created_at, turn_id, type, ordinal FROM events e
      WHERE type = 'work_interrupted' AND session_id = ? AND generation = ?
        AND CASE WHEN json_valid(payload) THEN json_type(payload, '$.everyAgent') IS NULL ELSE 0 END
        AND (SELECT CASE WHEN json_valid(c.payload) THEN json_extract(c.payload, '$.command') END
               FROM events c
              WHERE c.session_id = e.session_id AND c.generation = e.generation
                AND c.ordinal = e.ordinal - 1 AND c.type = 'user_command') IS NOT 'interrupted_to_send'
      ORDER BY ordinal DESC LIMIT 1`,
  )
  // Only after the last stop: an older cancel can never be the last ask.
  const selectLastCancelAfter = db.prepare(
    `SELECT payload, created_at, turn_id, type, ordinal FROM events
      WHERE type = 'user_decision' AND session_id = ? AND generation = ? AND ordinal > ?
        AND CASE WHEN json_valid(payload) THEN
          json_extract(payload, '$.outcome') = 'cancel'
          AND json_type(payload, '$.stopsNothing') IS NOT 'true' ELSE 0 END
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectTornAsksAfter = db.prepare(
    `SELECT ordinal FROM events
      WHERE session_id = ? AND generation = ? AND ordinal > ?
        AND type IN ('work_interrupted', 'user_decision')
        AND NOT json_valid(payload)`,
  )
  const selectLastExplicitStopOnTurn = db.prepare(
    `SELECT payload, created_at, turn_id, type, ordinal FROM events
      WHERE type = 'work_interrupted' AND session_id = ? AND generation = ? AND turn_id = ?
        AND CASE WHEN json_valid(payload) THEN
          json_extract(payload, '$.by') = 'an-agent'
          AND json_type(payload, '$.agent') = 'text'
          AND json_type(payload, '$.reason') = 'text' ELSE 0 END
      ORDER BY ordinal DESC LIMIT 1`,
  )
  // Both read through the routing indexes: the parent's, and the one torn rows fall into.
  const selectTornRoutings = db.prepare(
    `SELECT DISTINCT session_id AS id, ordinal AS unreadAt FROM events
      WHERE type = 'request_routed' AND ${ROUTED_TO} IS NOT 'a-person' AND ${ROUTED_PARENT} IS NULL
        AND NOT json_valid(payload)
        AND generation = coalesce((SELECT active FROM derived_generation g
                                    WHERE g.session_id = events.session_id), 0)`,
  )
  const selectSessionsRoutingTo = db.prepare(
    `SELECT DISTINCT session_id AS id FROM events
      WHERE type = 'request_routed' AND ${ROUTED_PARENT} = ?`,
  )
  function lastEndedTurnOf(sessionId: string, noteSkip?: SkipNote): LastEndedTurn | null {
    const generation = activeGeneration(sessionId)
    const closed = selectLastClosedTurn.get(sessionId, generation) as ClosedTurnRow | undefined
    if (closed === undefined) return null
    const since: LastEndedTurn['since'] =
      (selectOpenTurn.get(sessionId, generation) as OpenTurnRow | undefined) === undefined
        ? 'nothing-has-started-since'
        : 'a-turn-is-running-now'
    const rows = selectLastTurnEndingEvents.all(closed.id, sessionId, generation) as (EventRow & {
      type: string
    })[]
    const endings = rows.filter(({ type }) => type !== 'provider_turn')
    const nothingHasSaid: StopReading = { how: 'nothing-has-said', who: null, asker: null }
    const reading: StopReading =
      endings.length === 0
        ? nothingHasSaid
        : readOrSkip(sessionId, noteSkip, nothingHasSaid, () =>
            howWorkStopped(toPersistedEvents(endings, noteSkip)),
          )
    return {
      ...reading,
      startedAt: closed.opened_at,
      endedAt: closed.closed_at,
      since,
      ...(endings.length < rows.length ? { startedByItsProvider: true as const } : {}),
    }
  }

  function questionsInFailedTurn(
    sessionId: string,
    generation: number,
    turnId: string,
    opening: ExchangeRow,
    turn: UserTurnEvent,
  ): readonly TheQuestionItAsks[] {
    const before = selectOpeningBeforeFailureTurn.get(
      sessionId,
      generation,
      opening.ordinal,
      turnId,
    ) as { ordinal: number } | undefined
    const sent = selectSentBeforeFailureOpening.all(
      sessionId,
      generation,
      before?.ordinal ?? -1,
      opening.ordinal,
      turnId,
      MAX_TURN_PARTS + 1,
    ) as { ordinal: number; payload: string }[]
    const parts = theMessagesOf(turn)
    if (parts.length === 0 || (turn.parts !== undefined && turn.parts.length !== parts.length))
      throw new Error('the failed turn parts could not be read')
    if (sent.length === 0) return []

    // A flush records sent rows and then the opening parts in the same order.
    if (sent.length !== parts.length)
      throw new Error('the failed turn could not be matched to its queued input')

    const asks: TheQuestionItAsks[] = []
    for (const [index, row] of sent.entries()) {
      const ending = aStoredObject(row.payload)
      const messageId = ending?.['messageId']
      if (ending?.['type'] !== 'message_unqueued' || !isAStoredId(messageId))
        throw new Error('a sent message from the failed turn could not be read')
      const found = selectQueueRowForFailure.get(sessionId, generation, row.ordinal, messageId) as
        { payload: string } | undefined
      const queued = aStoredObject(found?.payload ?? null)
      if (queued?.['type'] !== 'message_queued')
        throw new Error('the queued message for the failed turn could not be read')
      if (queued['kind'] !== 'question') continue
      const ask = theQuestionItAsks(queued['asks'])?.asks
      if (ask === undefined || ask.asker !== parts[index]?.relayedFrom)
        throw new Error('the question could not be matched to the failed turn')
      asks.push(ask)
    }
    return asks
  }

  function providerFailureEpisodeOf(
    sessionId: string,
    unread?: RowsUnread,
    evidence?: ProviderFailureEvidence,
    at?: ProviderFailureAt,
  ): ProviderFailureEpisode {
    const noteSkip = unread?.in(sessionId) ?? (() => {})
    return readOrSkip<ProviderFailureEpisode>(sessionId, noteSkip, 'unknown', () => {
      const generation = activeGeneration(sessionId)
      if (at !== undefined && at.generation !== generation) return 'none'
      const turns = selectClosedTurnsForProviderFailure.all(
        sessionId,
        generation,
        CLOSED_TURNS_FOR_PROVIDER_FAILURE,
      ) as { id: string }[]
      for (const { id } of turns) {
        const opening = selectTheTurnsOpening.get(id, sessionId, generation) as
          ExchangeRow | undefined
        if (opening === undefined) continue
        const turn = aStoredObject(opening.payload)
        if (turn?.['type'] !== 'user_turn' || typeof turn['text'] !== 'string')
          throw new Error('the failed turn opening could not be read')

        const rows = selectProviderFailureTurnEnd.all(
          sessionId,
          generation,
          id,
          MAX_TURN_PARTS + 1,
        ) as (EventRow & { type: TranscriptEvent['type'] })[]
        if (rows.length > MAX_TURN_PARTS) {
          if (evidence !== undefined) evidence.exceededPartLimit = MAX_TURN_PARTS
          return 'unknown'
        }
        const entries = toPersistedEvents(rows, noteSkip)
        if (
          entries.length !== rows.length ||
          entries.some((entry, index) => entry.event.type !== rows[index]?.type)
        )
          return 'unknown'
        const terminalAt = entries.findIndex(({ event }) => event.type === 'turn')
        const terminal = entries[terminalAt]
        if (terminal?.event.type !== 'turn') continue
        if (at !== undefined && terminal.ordinal !== at.terminalOrdinal) continue
        const raw = aStoredObject(rows[terminalAt]?.payload ?? null)
        const state = raw?.['state']
        if (
          (state !== 'failed' && state !== 'completed' && state !== 'interrupted') ||
          entries.slice(terminalAt + 1).some(({ event }) => event.type === 'turn') ||
          (state === 'failed' &&
            raw?.['providerFailure'] !== undefined &&
            terminal.event.providerFailure === undefined)
        )
          throw new Error('the recorded terminal could not be read')

        if (evidence !== undefined) evidence.checkedTurnEndings++
        const failure = failureAtTurnEnd(terminal.event, terminal.ordinal)
        if (failure === undefined) continue
        if (failure === null) {
          if (howWorkStopped(entries).who === null) return 'none'
          continue
        }
        const { turnOrdinal: terminalOrdinal, ...cause } = failure
        const asks = questionsInFailedTurn(
          sessionId,
          generation,
          id,
          opening,
          turn as unknown as UserTurnEvent,
        )
        // Givers and askers are told of any failure; a message's or an answer's sender only
        // when the provider refused the turn, since it was told only that it was delivered.
        const sent =
          cause.because === 'blocked-by-provider'
            ? theMessagesOf(turn as unknown as UserTurnEvent).flatMap((part) =>
                part.relayedFrom !== undefined &&
                part.appNotice === undefined &&
                (part.says !== undefined || part.answeredQuestion !== undefined)
                  ? [
                      {
                        from: part.relayedFrom,
                        words:
                          previewOf(
                            capped(part.answeredQuestion?.answer ?? part.text, PREVIEW_CAP),
                          ) ?? '',
                      },
                    ]
                  : [],
              )
            : []
        const endedAt = rows[terminalAt]?.created_at ?? 0
        return { generation, terminalOrdinal, turnId: id, cause, asks, sent, endedAt }
      }
      return turns.length === CLOSED_TURNS_FOR_PROVIDER_FAILURE ? 'unknown' : 'none'
    })
  }

  function whatOpenedTheLastEndedTurn(sessionId: string): ReceivedInATurn | null {
    const generation = activeGeneration(sessionId)
    const closed = selectLastClosedTurn.get(sessionId, generation) as ClosedTurnRow | undefined
    if (closed === undefined) return null
    const row = selectTheTurnsOpening.get(closed.id, sessionId, generation) as
      ExchangeRow | undefined
    return row === undefined ? null : receivedOn(sessionId, row, PREVIEW_CAP)
  }

  function wordsOf(sessionId: string, row: ExchangeRow, cap = WORDS_CAP): Words {
    if (row.payload === null) {
      noteUnreadRow(sessionId, row.ordinal, undefined)
      return { unreadable: true }
    }
    // Another build may have written this row.
    const said = JSON.parse(row.payload) as { text?: unknown }
    return capped(typeof said.text === 'string' ? said.text : '', cap)
  }

  function lastExchangeIn(sessionId: string, cap = WORDS_CAP): TaskRecordExchange {
    const generation = activeGeneration(sessionId)
    const got = selectNewestReceived.get(sessionId, generation) as ExchangeRow | undefined
    if (got === undefined) return { exchange: { received: null, answer: null }, revision: '' }
    const back = selectNewestAnswerAfter.get(sessionId, generation, got.ordinal) as
      ExchangeRow | undefined
    const sinceThen = selectAProviderTurnAfter.get(sessionId, generation, got.ordinal) !== undefined
    return {
      revision: JSON.stringify([generation, got.ordinal, back?.ordinal, sinceThen]),
      exchange: {
        received: receivedOn(sessionId, got, cap),
        answer: back === undefined ? null : wordsOf(sessionId, back, cap),
        ...(sinceThen ? { sinceThenItsProviderStartedATurn: true as const } : {}),
      },
    }
  }

  /**
   * A message and the row that marks it as the answer are one, read once: the marked text, where the
   * message was first said.
   */
  function eachMessageOnce(rows: readonly ExchangeRow[]): ExchangeRow[] {
    const stored = rows.map((row) => ({ row, said: aStoredObject(row.payload) }))
    const marked = new Map<unknown, ExchangeRow>()
    for (const { row, said } of stored) {
      if (said?.['phase'] === 'final' && said['messageId'] !== undefined)
        marked.set(said['messageId'], row)
    }
    return [...new Set(stored.map(({ row, said }) => marked.get(said?.['messageId']) ?? row))]
  }

  function turnFrom(
    sessionId: string,
    generation: number,
    rows: readonly ExchangeRow[],
    recordedAt: number,
  ): TranscriptTurn | null {
    const [first, ...rest] = rows
    if (first === undefined) return null
    const said = eachMessageOnce(rest).map((row) => wordsOf(sessionId, row))
    const texts = said.flatMap((one) => ('text' in one && one.text !== '' ? [one.text] : []))
    const words: Words | null =
      said.length === 0
        ? null
        : texts.length === 0 && said.some((one) => 'unreadable' in one)
          ? { unreadable: true }
          : capped(texts.join('\n\n'), WORDS_CAP)
    if (first.type === 'provider_turn') {
      const ended = selectWhatEndedBefore.all({
        session: sessionId,
        generation,
        before: first.ordinal,
      }) as { summary: string }[]
      return {
        at: first.ordinal,
        recordedAt,
        startedByItsProvider: { after: ended.map((one) => one.summary) },
        said: words,
      }
    }
    if (first.type !== 'user_turn') return null
    return { at: first.ordinal, recordedAt, received: receivedOn(sessionId, first), said: words }
  }

  interface StartRow {
    readonly ordinal: number
    readonly type: string
    readonly at: number
  }

  function turnRows(sessionId: string, generation: number, from: number, until: number) {
    return selectExchangeRowsBetween.all(sessionId, generation, from, until) as ExchangeRow[]
  }

  function transcriptOf(sessionId: string, read: TranscriptRead): TranscriptPage {
    checkTranscriptCancelled?.()
    const generation = activeGeneration(sessionId)
    if (read.lastAnswer === true) {
      const said = selectNewestAnswerAfter.get(sessionId, generation, -1) as
        (ExchangeRow & { readonly at: number }) | undefined
      const stored = aStoredObject(said?.payload ?? null)
      const marks = stored?.['phase'] === 'final' ? stored['messageId'] : undefined
      return {
        turns: [],
        older: false,
        matched: 0,
        lastAnswer:
          said === undefined
            ? null
            : {
                words: wordsOf(sessionId, said, Infinity),
                at: writtenAt(sessionId, generation, -1, said, marks),
              },
      }
    }
    const back = Math.max(1, Math.floor(read.back))
    const end = Number.MAX_SAFE_INTEGER
    const nextStart = (after: number): number =>
      (selectNextReceivedAfter.get(sessionId, generation, after) as { ordinal: number } | undefined)
        ?.ordinal ?? end
    const bySender = read.from !== undefined || read.about !== undefined
    const inRange = [
      sessionId,
      generation,
      read.since ?? 0,
      read.until ?? end,
      read.kind === 'received' ? 1 : 0,
      read.before ?? end,
    ] as const
    const theTurns = (shown: readonly StartRow[], matched: number) => ({
      turns: [...shown]
        .reverse()
        .map((start) => {
          checkTranscriptCancelled?.()
          return turnFrom(
            sessionId,
            generation,
            turnRows(sessionId, generation, start.ordinal, nextStart(start.ordinal)),
            start.at,
          )
        })
        .filter((one): one is TranscriptTurn => one !== null),
      older: matched > shown.length,
      matched,
    })
    // Without a search or a sender to match, the count and the newest few come from the database.
    if (read.search === null && !bySender) {
      return theTurns(
        selectNewestTurnStarts.all(...inRange, back) as StartRow[],
        (countTurnStarts.get(...inRange) as { matched: number }).matched,
      )
    }
    const found =
      read.search === null
        ? null
        : new Set(
            (
              selectSearchTurnStarts[read.kind ?? 'both'].all(
                sessionId,
                generation,
                foldForSearch(read.search),
              ) as { start: number }[]
            ).map((one) => one.start),
          )
    const starts = (bySender ? selectTurnStartsWithPayload : selectTurnStarts).iterate(
      ...inRange,
    ) as Iterable<StartRow & { payload?: string | null }>
    const shown: StartRow[] = []
    let matched = 0
    for (const { ordinal, type, at, payload } of starts) {
      if (found !== null && !found.has(ordinal)) continue
      if (bySender) {
        checkTranscriptCancelled?.()
        if (type !== 'user_turn' || payload == null) continue
        const messages = theMessagesOf(JSON.parse(payload) as UserTurnEvent)
        if (
          !messages.some(
            (message) =>
              (read.from === undefined || writtenBy(message, read.from)) &&
              (read.about === undefined || sentAbout(message, read.about)),
          )
        )
          continue
      }
      matched++
      // Count every match, but let the payload go even for the turns we will show.
      if (shown.length < back) shown.push({ ordinal, type, at })
    }
    return theTurns(shown, matched)
  }

  function actorOfTheAsk(row: AskRow): Pick<AskToStop, 'by' | 'asker' | 'reason'> | null {
    const asked = JSON.parse(row.payload) as { by?: unknown; agent?: unknown; reason?: unknown }
    if (row.type === 'user_decision') return whoCancelledIt(asked.by as ActedBy | undefined)
    if (!(WHO_STOPPED_IT as readonly unknown[]).includes(asked.by)) return null
    const by = asked.by as WhoStoppedIt
    return {
      by,
      asker: by === 'an-agent' && typeof asked.agent === 'string' ? asked.agent : null,
      ...(typeof asked.reason === 'string' ? { reason: asked.reason } : {}),
    }
  }

  function lastAskToStopOf(
    sessionId: string,
    noteSkip?: SkipNote,
    source?: StopsRead,
  ): AskToStop | null {
    const generation = activeGeneration(sessionId)
    const lastStop = source === 'of-it-alone' ? selectLastStopOfItAlone : selectLastStop
    const stop = lastStop.get(sessionId, generation) as AskRow | undefined
    const row =
      (selectLastCancelAfter.get(sessionId, generation, stop?.ordinal ?? -1) as
        AskRow | undefined) ?? stop
    for (const torn of selectTornAsksAfter.all(sessionId, generation, row?.ordinal ?? -1) as {
      ordinal: number
    }[]) {
      noteUnreadRow(sessionId, torn.ordinal, noteSkip)
    }
    if (row === undefined || (source === 'work_interrupted' && row.type !== source)) return null
    const asked = readOrSkip(sessionId, noteSkip, null, () => actorOfTheAsk(row))
    if (asked === null) return null
    // Each turn is read only when the answer turns on it: the open one can be a long walk.
    const closed = () =>
      selectLastClosedTurn.get(sessionId, generation) as ClosedTurnRow | undefined
    const open = () => selectOpenTurn.get(sessionId, generation) as OpenTurnRow | undefined
    const turn: WhereAnAskLanded =
      row.turn_id === null
        ? 'no-turn-was-running'
        : row.turn_id === closed()?.id
          ? 'the-turn-that-ended-last'
          : row.turn_id === open()?.id
            ? 'a-turn-that-is-running-now'
            : 'a-turn-that-ended-earlier'
    return { ...asked, at: row.created_at, ordinal: row.ordinal, turn }
  }

  const methods: QuestionsMethods & ThisType<SessionStore> = {
    routedRequestsOf(sessionId, unread) {
      return countedOrKept(unread, sessionId, (noteSkip) =>
        routedRequestsOfSession(sessionId, noteSkip),
      )
    },

    lastEndedTurn(sessionId, unread) {
      return lastEndedTurnOf(sessionId, unread?.in(sessionId))
    },
    providerFailureEpisode: providerFailureEpisodeOf,
    whenAPersonLastWrote(sessionId) {
      const turns = selectNewestTurnsOpened.iterate(
        sessionId,
        activeGeneration(sessionId),
        PERSON_LAST_WROTE_WITHIN_TURNS,
      ) as Iterable<{ payload: string | null; at: number }>
      for (const row of turns) {
        if (row.payload === null) continue
        const turn = JSON.parse(row.payload) as UserTurnEvent
        if (theMessagesOf(turn).some(aPersonsOwnWords)) return row.at
      }
      return null
    },
    requestsItsLastEndedTurnInterrupted(sessionId) {
      const generation = activeGeneration(sessionId)
      return (
        selectRequestsTheLastClosedTurnInterrupted.all(
          sessionId,
          generation,
          sessionId,
          generation,
        ) as { request: unknown }[]
      ).flatMap((row) =>
        typeof row.request === 'string' && row.request !== '' ? [row.request] : [],
      )
    },
    lastExchange(sessionId) {
      return lastExchangeIn(sessionId).exchange
    },

    lastExchangeForTaskRecord(sessionId) {
      return lastExchangeIn(sessionId, Infinity)
    },
    whatOpenedTheLastEndedTurn(sessionId) {
      return whatOpenedTheLastEndedTurn(sessionId)
    },
    transcript(sessionId, read) {
      return transcriptOf(sessionId, read)
    },
    lastAskToStop(sessionId, unread, source) {
      return lastAskToStopOf(sessionId, unread?.in(sessionId), source)
    },
    lastExplicitStopRequest(sessionId) {
      const generation = activeGeneration(sessionId)
      const turn = selectLastClosedTurn.get(sessionId, generation) as ClosedTurnRow | undefined
      if (turn === undefined) return null
      const row = selectLastExplicitStopOnTurn.get(sessionId, generation, turn.id) as
        AskRow | undefined
      const asked = row === undefined ? null : actorOfTheAsk(row)
      return asked?.asker != null && asked.reason !== undefined
        ? { asker: asked.asker, reason: asked.reason }
        : null
    },
    questionsRaisedIn(sessionId, unread) {
      return countedOrKept(unread, sessionId, (noteSkip) =>
        questionsRaisedInSession(sessionId, noteSkip),
      )
    },
    questionStatesIn(sessionId, unread) {
      return countedOrKept(unread, sessionId, (noteSkip) =>
        questionStatesInSession(sessionId, noteSkip),
      )
    },
    whoRoutedToWhom(parents) {
      return (
        (parents === undefined
          ? selectWhoRoutedToWhom.all()
          : parents.flatMap((parent) => selectWhoRoutedToParent.all(parent))) as {
          asker: string
          parent: unknown
        }[]
      ).flatMap((row) =>
        typeof row.parent === 'string' && row.parent !== ''
          ? [{ asker: row.asker, parent: row.parent }]
          : [],
      )
    },
    theRequestRouted(sessionId, requestId) {
      const row = selectTheRequestRouted.get({
        session: sessionId,
        generation: activeGeneration(sessionId),
        request: requestId,
      }) as EventRow | undefined
      if (row === undefined) return null
      const asked = toPersistedEvents([row])[0]?.event
      if (asked?.type !== 'permission_request' && asked?.type !== 'user_input_request') return null
      return asked.id === requestId ? { asked, ordinal: row.ordinal } : null
    },
    latestMoveOffer(sessionId) {
      const row = selectLatestMoveOffer.get(sessionId, activeGeneration(sessionId)) as
        { payload: string } | undefined
      if (row === undefined) return null
      const event = JSON.parse(row.payload) as QuestionAskedEvent
      return moveOfferOf(event.move) === undefined ? null : event
    },
    theDecisionOn(sessionId, requestId) {
      const row = selectTheDecisionOn.get(sessionId, activeGeneration(sessionId), requestId) as
        { payload: string } | undefined
      if (row === undefined) return null
      const decided = JSON.parse(row.payload) as {
        outcome?: unknown
        by?: unknown
        movedTo?: unknown
      }
      return {
        outcome: typeof decided.outcome === 'string' ? decided.outcome : '',
        by: decided.by === undefined ? null : actedByFrom(decided.by),
        ...(moveReceiptOf(decided.movedTo) === undefined
          ? {}
          : { movedTo: moveReceiptOf(decided.movedTo) }),
      }
    },
    questionsRoutedTo(parentSessionId, unread) {
      const sessions = (
        [...selectSessionsRoutingTo.all(parentSessionId), ...selectTornRoutings.all()] as {
          id: string
          unreadAt?: number
        }[]
      ).filter((candidate) => {
        if (candidate.unreadAt === undefined) return true
        noteUnreadRow(candidate.id, candidate.unreadAt, unread?.in(candidate.id))
        return false
      })
      return sessions
        .flatMap((row) => [
          ...countedOrKept(unread, row.id, (noteSkip) => routedRequestsOfSession(row.id, noteSkip)),
        ])
        .filter((request) => request.parent === parentSessionId)
        .sort((left, right) => left.at - right.at)
    },
  }
  return { methods }
}
