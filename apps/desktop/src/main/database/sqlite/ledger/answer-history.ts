import type { AppDatabase } from '../../../db/connection'
import { toPersistedEvents } from '../../../db/stored-event-codec'
import { withOptionalIndexes } from '../../../db/optional-indexes'
import type { LedgerAnswers, LedgerTurns } from '../../ledger'
import { createHumanAnswerReader } from './human-answer-reader'
import { createThreadLeadReader } from './thread-lead-reader'
import { createTurnEvidenceRead } from './turn-evidence-read'

export function createSqliteLedgerAnswers(
  db: AppDatabase,
  activeGeneration: (sessionId: string) => number,
): LedgerAnswers {
  db = withOptionalIndexes(db)
  const selectLastTurn = db.prepare(
    `SELECT id FROM turn WHERE session_id = ? AND generation = ? ORDER BY ordinal DESC LIMIT 1`,
  )
  const human = createHumanAnswerReader(db, selectLastTurn, activeGeneration, toPersistedEvents)
  const lead = createThreadLeadReader(db, activeGeneration)
  return {
    async latestHumanAnswers(sessionId) {
      return human.latestHumanAnswers(sessionId)
    },
    async humanFinalsInWindow(sessionId, from, through) {
      return human.humanFinalsInWindow(sessionId, from, through)
    },
    async threadLeadRows(sessionId, leadsOpenWith, before, historicalLeadsOpenWith, fromOrdinal) {
      return lead.threadLeadRows(
        sessionId,
        leadsOpenWith,
        before,
        historicalLeadsOpenWith,
        fromOrdinal,
      )
    },
  }
}

export function createSqliteLedgerTurns(
  db: AppDatabase,
  activeGeneration: (sessionId: string) => number,
): LedgerTurns {
  const turns = createTurnEvidenceRead(withOptionalIndexes(db), activeGeneration)
  return asyncLedgerTurns(turns)
}

export function asyncLedgerTurns(turns: ReturnType<typeof createTurnEvidenceRead>): LedgerTurns {
  return {
    async whatACrashLeftRunning(running) {
      return turns.whatACrashLeftRunning(running)
    },
    async theOpenTurn(sessionId) {
      return turns.theOpenTurn(sessionId)
    },
    async theNewestTurn(sessionId) {
      return turns.theNewestTurn(sessionId)
    },
    async aLifeOpenedTheTurn(sessionId, turnId, life) {
      return turns.aLifeOpenedTheTurn(sessionId, turnId, life)
    },
    async howATurnEnded(sessionId, turnId) {
      return turns.howATurnEnded(sessionId, turnId)
    },
    async whereItWasRouted(sessionId, requestId) {
      return turns.whereItWasRouted(sessionId, requestId)
    },
    async whatBecameOfAMessage(sessionId, messageId) {
      return turns.whatBecameOfAMessage(sessionId, messageId)
    },
  }
}
