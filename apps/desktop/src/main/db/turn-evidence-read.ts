import { turnEndingSchema } from '@brobot2/shared'
import type { AppDatabase, AppStatement } from './connection'
import { LAST_ENDING_INDEX } from './last-ending-index'
import { inTheSchema, preparedOnFirstUse } from './statements'
import { QUEUED_ROWS_OF_A_MESSAGE, QUEUED_ROWS_OF_MESSAGES } from './queued-message-rows'
import { aPersonsOwnWords } from '../../shared/a-persons-own-words'
import type { AppNotice } from '../../shared/app-notice'
import type { UserTurnEvent } from '../../shared/human-answer-contracts'
import { thePiecesTheTurnNames } from '../../shared/piece-fold'
import { theMessagesOf } from '../../shared/runtime-ipc'
import type { HeldMessage, HeldMessageFate } from '../../shared/held-messages'
import {
  A_RESTART_LEFT_THE_MESSAGE_WAITING,
  A_STOP_CUT_THE_MESSAGE_GOING_OUT,
  THE_MESSAGE_WENT_TO_ITS_REPLACEMENT,
  type TurnAsItEnded,
} from '../restart-disposition'

export type { TurnAsItEnded }

/** What this app says to a cut turn to have it go on. */
const GOES_ON: ReadonlySet<AppNotice> = new Set([
  'a-turn-the-app-cut',
  'a-turn-continued-after-sign-in',
])

export interface OpenTurn {
  readonly id: string
  readonly generation: number
  readonly blocked: boolean
  readonly openedAt: number
}

export interface LeftRunning {
  readonly sessionId: string
  readonly status: 'working' | 'waiting_permission'
  readonly turn: OpenTurn | null
  /** Its last recorded moment, epoch ms; `null` for a ledger with no row. */
  readonly lastAt: number | null
}

export function createTurnEvidenceRead(
  db: AppDatabase,
  activeGeneration: (sessionId: string) => number,
  selectOpenTurn: AppStatement,
) {
  const cutTurnSql = preparedOnFirstUse(() => ({
    leftRunning: db.prepare(
      `SELECT id, status FROM provider_session WHERE status IN ('working', 'waiting_permission')`,
    ),
    lastMoment: db.prepare(
      `SELECT created_at AS at FROM events WHERE session_id = ? AND generation = ?
          ORDER BY ordinal DESC LIMIT 1`,
    ),
    newestTurn: db.prepare(
      `SELECT id FROM turn WHERE session_id = ? ORDER BY generation DESC, ordinal DESC LIMIT 1`,
    ),
    turnFirstRow: db.prepare(
      `SELECT min(ordinal) AS first FROM events INDEXED BY events_turn_idx
          WHERE session_id = ? AND turn_id = ? AND generation = ?`,
    ),
    lastLaunch: db.prepare(
      `SELECT max(ordinal) AS last FROM events
          WHERE session_id = ? AND generation = ? AND ordinal < ?
            AND type IN ('launched', 'reopened')`,
    ),
    aTurn: db.prepare(
      `SELECT end_reason, generation, ordinal FROM turn WHERE id = ? AND session_id = ?`,
    ),
    turnBefore: db.prepare(
      `SELECT id, ordinal FROM turn WHERE session_id = ? AND generation = ? AND ordinal < ?
          ORDER BY ordinal DESC LIMIT 1`,
    ),
    itsRows: db.prepare(
      `SELECT type, payload FROM events INDEXED BY events_turn_idx
          WHERE session_id = ? AND turn_id = ? AND generation = ?
            AND type IN ('turn', 'work_interrupted', 'user_decision', 'user_turn')`,
    ),
    itsMessage: db.prepare(`SELECT type, payload ${QUEUED_ROWS_OF_A_MESSAGE}`),
    itsMessages: db.prepare(QUEUED_ROWS_OF_MESSAGES),
  }))
  // Whether a conversation's newest turn is still open is in the small turn index; the turn's own
  // row, which holds its whole prompt, is read only for one that is (a cold list build read every
  // conversation's prompt page for this). Without the index the turn table answers as before.
  const newestTurnClosedAt = preparedOnFirstUse(() => ({
    statement: inTheSchema(db, 'index', LAST_ENDING_INDEX.name)
      ? db.prepare(
          `SELECT closed_at FROM turn INDEXED BY ${LAST_ENDING_INDEX.name}
            WHERE session_id = ? AND generation = ? ORDER BY ordinal DESC LIMIT 1`,
        )
      : undefined,
  }))
  const theOpenTurnOf = (sessionId: string): OpenTurn | null => {
    const generation = activeGeneration(sessionId)
    const { statement } = newestTurnClosedAt()
    if (statement !== undefined) {
      const newest = statement.get(sessionId, generation) as
        { closed_at: number | null } | undefined
      if (newest === undefined || newest.closed_at !== null) return null
    }
    const row = selectOpenTurn.get(sessionId, generation) as
      { id: string; blocked_at: number | null; opened_at: number } | undefined
    if (row === undefined) return null
    return { id: row.id, generation, blocked: row.blocked_at !== null, openedAt: row.opened_at }
  }

  /** A conversation's last recorded moment in its active generation; `null` for no row. */
  function theLastMoment(sessionId: string): number | null {
    const last = cutTurnSql().lastMoment.get(sessionId, activeGeneration(sessionId)) as
      { at: number } | undefined
    return last?.at ?? null
  }

  function whatACrashLeftRunning(running: ReadonlySet<string>): readonly LeftRunning[] {
    const sql = cutTurnSql()
    return (sql.leftRunning.all() as { id: string; status: LeftRunning['status'] }[])
      .filter((row) => !running.has(row.id))
      .map((row) => ({
        sessionId: row.id,
        status: row.status,
        turn: theOpenTurnOf(row.id),
        lastAt: theLastMoment(row.id),
      }))
  }

  function theOpenTurn(sessionId: string): OpenTurn | null {
    return theOpenTurnOf(sessionId)
  }

  function theNewestTurn(sessionId: string): string | null {
    const row = cutTurnSql().newestTurn.get(sessionId) as { id: string } | undefined
    return row?.id ?? null
  }

  function aLifeOpenedTheTurn(
    sessionId: string,
    turnId: string,
    life: { readonly generation: number; readonly launched: number },
  ): boolean {
    const sql = cutTurnSql()
    const turn = sql.aTurn.get(turnId, sessionId) as { generation: number } | undefined
    if (turn === undefined || turn.generation !== life.generation) return false
    const first = (
      sql.turnFirstRow.get(sessionId, turnId, life.generation) as { first: number | null }
    ).first
    if (first === null) return false
    const last = (sql.lastLaunch.get(sessionId, life.generation, first) as { last: number | null })
      .last
    return last === life.launched
  }

  function howATurnEnded(sessionId: string, turnId: string): TurnAsItEnded | null {
    const sql = cutTurnSql()
    const row = sql.aTurn.get(turnId, sessionId) as
      { end_reason: string | null; generation: number; ordinal: number } | undefined
    if (row === undefined) return null
    let theAppsWord = false
    let stopAsked = false
    let aContinuation = false
    let aPersonStartedIt = false
    let endedOnALimit = false
    let refused = false
    const piecesItNamed = new Set<string>()
    /** The pieces a `user_turn` row's words name, into {@link piecesItNamed}. */
    const theyName = (parts: readonly Record<string, unknown>[]): void => {
      const named = thePiecesTheTurnNames(
        parts.map((part) => ({
          ...(typeof part['piece'] === 'string' ? { piece: part['piece'] } : {}),
          ...(typeof part['drives'] === 'string' ? { drives: part['drives'] } : {}),
        })),
      )
      for (const one of named) piecesItNamed.add(one)
    }
    const partsOf = (said: Record<string, unknown>): readonly Record<string, unknown>[] =>
      Array.isArray(said['parts']) ? (said['parts'] as Record<string, unknown>[]) : [said]
    let itAskedForTheStop = false
    for (const one of sql.itsRows.all(sessionId, turnId, row.generation) as {
      type: string
      payload: string
    }[]) {
      let said: Record<string, unknown>
      try {
        said = JSON.parse(one.payload) as Record<string, unknown>
      } catch {
        continue
      }
      if (one.type === 'turn' && said['wordOf'] === 'this-app') theAppsWord = true
      if (one.type === 'turn') {
        if (said['loginRefused'] === true || said['billingRefused'] === true) refused = true
        if (typeof said['limit'] === 'object' && said['limit'] !== null) endedOnALimit = true
      }
      if (one.type === 'work_interrupted') stopAsked = true
      if (
        one.type === 'user_decision' &&
        said['outcome'] === 'cancel' &&
        said['stopsNothing'] !== true
      ) {
        stopAsked = true
      }
      if (one.type === 'user_turn') {
        const parts = partsOf(said)
        for (const part of parts) {
          if (part['appNotice'] === 'a-turn-the-app-cut') aContinuation = true
          if (aPersonsOwnWords(part as Parameters<typeof aPersonsOwnWords>[0])) {
            aPersonStartedIt = true
          }
        }
        theyName(parts)
        if (said['askedForTheStop'] === true) itAskedForTheStop = true
      }
    }
    let asking = itAskedForTheStop
    let from = row.ordinal
    while (asking) {
      const before = sql.turnBefore.get(sessionId, row.generation, from) as
        { id: string; ordinal: number } | undefined
      if (before === undefined) break
      asking = false
      for (const one of sql.itsRows.all(sessionId, before.id, row.generation) as {
        type: string
        payload: string
      }[]) {
        if (one.type !== 'user_turn') continue
        let said: Record<string, unknown>
        try {
          said = JSON.parse(one.payload) as Record<string, unknown>
        } catch {
          continue
        }
        theyName(partsOf(said))
        if (said['askedForTheStop'] === true) asking = true
      }
      from = before.ordinal
    }
    const ending = row.end_reason === null ? null : turnEndingSchema.safeParse(row.end_reason)
    return {
      ending: ending === null ? null : ending.success ? ending.data : 'unknown',
      generation: row.generation,
      theAppsWord,
      stopAsked,
      aContinuation,
      aPersonStartedIt,
      endedOnALimit,
      refused,
      piecesItNamed: [...piecesItNamed],
    }
  }

  /** Who passed on the words a turn took, or took in the turn it only goes on with. */
  function whoPassedOn(sessionId: string, turnId: string): readonly string[] {
    const sql = cutTurnSql()
    const by = new Set<string>()
    const row = sql.aTurn.get(turnId, sessionId) as
      { generation: number; ordinal: number } | undefined
    let turn = row && { id: turnId, ordinal: row.ordinal }
    while (row !== undefined && turn !== undefined) {
      let goesOn = false
      for (const one of sql.itsRows.all(sessionId, turn.id, row.generation) as {
        type: string
        payload: string
      }[]) {
        if (one.type !== 'user_turn') continue
        let said: UserTurnEvent
        try {
          said = JSON.parse(one.payload) as UserTurnEvent
        } catch {
          continue
        }
        if (said.carriesOn === true) goesOn = true
        for (const { passedOnBy, appNotice } of theMessagesOf(said)) {
          if (passedOnBy !== undefined) by.add(passedOnBy)
          if (appNotice !== undefined && GOES_ON.has(appNotice)) goesOn = true
        }
      }
      turn = goesOn
        ? (sql.turnBefore.get(sessionId, row.generation, turn.ordinal) as typeof turn)
        : undefined
    }
    return [...by]
  }

  function whatBecameOfAMessage(
    sessionId: string,
    messageId: string,
    keepRestartedBrief = false,
  ): 'sent' | 'ended' | 'waiting' | 'absent' {
    const { held, endings } = theseRowsSay(
      cutTurnSql().itsMessage.all({ target: sessionId, messageId }) as QueueRow[],
    )
    const counted = endings.filter(
      (said) =>
        !(
          keepRestartedBrief &&
          said['reason'] === 'abandoned' &&
          said['detail'] === A_RESTART_LEFT_THE_MESSAGE_WAITING
        ),
    )
    if (counted.some((said) => said['reason'] === 'sent')) return 'sent'
    if (counted.length > 0) return 'ended'
    return held ? 'waiting' : 'absent'
  }

  /** One read per receiving conversation, however many of its messages are asked about. */
  function whatBecameOfHeldMessages(messages: readonly HeldMessage[]): readonly HeldMessageFate[] {
    const rows = new Map<string, Map<string, QueueRow[]>>()
    for (const { to } of messages) {
      if (rows.has(to)) continue
      const ofEach = new Map<string, QueueRow[]>()
      rows.set(to, ofEach)
      const asked = messages.filter((one) => one.to === to).map((one) => one.messageId)
      for (const row of cutTurnSql().itsMessages.all({
        target: to,
        messageIds: JSON.stringify(asked),
      }) as (QueueRow & { message: string })[]) {
        const found = ofEach.get(row.message)
        if (found === undefined) ofEach.set(row.message, [row])
        else found.push(row)
      }
    }
    return messages.map(({ to, messageId }) => {
      const { held, endings } = theseRowsSay(rows.get(to)?.get(messageId) ?? [])
      if (endings.some((said) => said['reason'] === 'sent')) return 'sent'
      if (endings.some(mayHaveArrived)) return 'maybe-sent'
      const ending = endings.at(-1)
      if (ending !== undefined) {
        const detail = ending['detail']
        const reason = typeof detail === 'string' ? detail.trim() : ''
        if (reason !== '') return { state: 'not-sent', reason }
        if (ending['reason'] === 'cancelled') return { state: 'not-sent', reason: 'cancelled' }
        return 'not-sent'
      }
      return held ? 'waiting' : 'not-found'
    })
  }

  return {
    whatACrashLeftRunning,
    theLastMoment,
    theOpenTurn,
    theNewestTurn,
    aLifeOpenedTheTurn,
    howATurnEnded,
    whoPassedOn,
    whatBecameOfAMessage,
    whatBecameOfHeldMessages,
  }
}

interface QueueRow {
  readonly type: string
  readonly payload: string
}

/** Whether these rows of one message held it, and each ending they give it. */
function theseRowsSay(rows: readonly QueueRow[]): {
  readonly held: boolean
  readonly endings: readonly Record<string, unknown>[]
} {
  let held = false
  const endings: Record<string, unknown>[] = []
  for (const one of rows) {
    if (one.type === 'message_queued') held = true
    else {
      try {
        endings.push(JSON.parse(one.payload) as Record<string, unknown>)
      } catch {
        // An unreadable ending is still an ending.
        endings.push({})
      }
    }
  }
  return { held, endings }
}

/** An ending that leaves open whether the words arrived. */
function mayHaveArrived(said: Readonly<Record<string, unknown>>): boolean {
  return (
    said['reason'] === 'handover' ||
    said['detail'] === A_STOP_CUT_THE_MESSAGE_GOING_OUT ||
    said['detail'] === THE_MESSAGE_WENT_TO_ITS_REPLACEMENT
  )
}
