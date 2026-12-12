export { whatACommitShows } from '../database/commit-shows'
export { committedChangesOf } from '../database/committed-changes'
export { listedInOrder, readTheForestFirst } from '../database/forest-first-read'
export type { ForestFirstRead } from '../database/forest-first-read'
export { completeCanonicalLimits, freshLimitsSnapshot } from '../database/limits-checks'
export { createCatalogueWrites } from '../database/sqlite/agents/catalogue-writes'
export { appendTheseRowsInTransaction } from '../database/sqlite/ledger/appends'
export { asyncLedgerGenerations } from '../database/sqlite/ledger/generations'
export { asyncLibraryAdoption } from '../database/sqlite/ledger/library-adoption'
export {
  moveOffersForTurn,
  originalMoveRequest,
  previousMoveDecision,
} from '../database/sqlite/ledger/move-reads'
export type { MoveDecision } from '../database/sqlite/ledger/move-reads'
export { sqliteMovedRequests } from '../database/sqlite/ledger/moved-requests'
export { createSqliteMcpServerBook } from '../database/sqlite/mcp-servers'
export type { McpServerStore } from '../database/sqlite/mcp-servers'
export { asyncStarredConversations } from '../database/sqlite/starring'
export { archivedConversationsIn, archivedInMemory } from '../database/sqlite/workspace/archived'
export type { ArchivedConversations } from '../database/sqlite/workspace/archived'
export { personalSkillRowsPage } from '../database/sqlite/workspace/personal-skill-rows'
export {
  NO_PROFILE_EXECUTION,
  entryWithout,
  kindOf,
  readAgainstTheDatabase,
  readProfileExecution,
  reconcileProfileExecution,
  writeProfileExecution,
} from '../database/sqlite/workspace/profile-execution'
export type {
  KeptProfileExecution,
  NormalWorkerAssignment,
  NormalWorkerBinding,
  NormalWorkerPool,
  ProfileExecution,
  ProfileExecutionRead,
  ProfileKind,
  Reconciled,
  ServiceBorn,
  WhatTheDatabaseHolds,
  WorkerBorn,
} from '../database/sqlite/workspace/profile-execution'
export {
  MAX_ATTEMPTS_A_CONVERSATION,
  MAX_ATTEMPT_CONVERSATIONS,
  NO_ATTEMPTS_KEPT,
  scheduleAttemptsIn,
} from '../database/sqlite/workspace/schedule-attempts'
export type {
  AttemptsKept,
  ConversationAttempts,
  KeptAttempts,
  ToldNotice,
} from '../database/sqlite/workspace/schedule-attempts'
export { signInChangesIn } from '../database/sqlite/workspace/sign-in-changes'
export type { SignInChanges } from '../database/sqlite/workspace/sign-in-changes'
export {
  NO_CUTS_KEPT,
  isFinal,
  newNoticeId,
  turnsTheAppCutIn,
  withoutOldCuts,
} from '../database/sqlite/workspace/turns-the-app-cut'
export type {
  CutKind,
  CutRecord,
  CutState,
  CutsKept,
  KeptCuts,
  NotContinuedBecause,
} from '../database/sqlite/workspace/turns-the-app-cut'
export { WindowReadUnavailable } from '../database/window-reads'
export { sameWindowContent } from '../database/window-stamps'
export type { WindowContentStamp } from '../database/window-stamps'
export type { AgentCreationBook, AgentNotes, AgentRulesBook } from '../database/agents'
export type { BundleImports } from '../database/bundle-imports'
export type { CatalogueWrites } from '../database/catalogue-writes'
export type {
  Committed,
  CommittedRow,
  CommittedWrite,
  WholeChange,
} from '../database/committed-changes'
export type { DraftStorage } from '../database/drafts'
export type { FilesLibraryWindows } from '../database/files-library-windows'
export type { ForestListingAsked } from '../database/forest-listing'
export type { KeptResources } from '../database/kept-resources'
export type { MemoryAmendmentJournal } from '../database/knowledge'
export type { LedgerAppends, RowToAppend } from '../database/ledger-appends'
export type { LedgerGenerations } from '../database/ledger-generations'
export type { DiscoveredRowTerms, LibraryAdoption } from '../database/library-adoption'
export type { LimitsWriterStamp } from '../database/limits-checks'
export type { LimitsReadInput, LimitsReadResult } from '../database/limits-read-protocol'
export type { LimitsReaderLifetime } from '../database/limits-reader-lifetime'
export type {
  McpServerBook,
  RequestApproval,
  SettledRowAppended,
  TheAsker,
} from '../database/mcp-servers'
export type {
  MethodChangeIntent,
  MethodChangeRecord,
  MethodFileChange,
  MethodFileState,
} from '../database/methods'
export type { MovedRequests } from '../database/moved-requests'
export type { PastWorkSearchReader } from '../database/past-work-search-reader'
export type { SessionLives } from '../database/session-lives'
export type { SessionSettingRows } from '../database/session-settings'
export type {
  MethodChangeReconciler,
  MethodChangeStore,
} from '../database/sqlite/agents/method-changes'
export type { StarredConversations } from '../database/starred-conversations'
export type { TeamProfileGraphWindows } from '../database/team-profile-graph-windows'
export type { ListingReadFloor, WindowReadCache } from '../database/window-read-cache'
export type {
  WindowReadQuery,
  WindowReadResult,
  WindowStoreReader,
} from '../database/window-read-protocol'
export type { WindowWriterStamp } from '../database/window-writer-stamp'
export type { WorkRecords } from '../database/work-records'
export type { ResourceToKeep } from '../database/work-replies'
export type { WorkSearchReader } from '../database/work-search-reader'
export type { OwnInstructionsCommit } from './agent-knowledge-history'
export type { AppDatabase } from './connection'
export type { ProviderSessionOf, TreeDeleted } from './conversation-tree'
export type { WindowIncidentReads } from './window-incident-reads'
export type { WindowRoutingReads } from './window-routing-reads'
export type { CompactionFacts } from './workspace-compaction'
export type { ResumableSession, LiveSessionRow, RecordedSession } from './session-catalogue-read'
export type { DigestRow, EventRow, PersistedEvent } from './ledger-row-types'
export { toPersistedEvents } from './stored-event-codec'
export type { WorkRow } from './work-ledger-read'
export {
  parseModelChoice,
  modelChoiceWritten,
} from '../database/sqlite/agents/model-choice-storage'
export {
  THREAD_LEAD_EVENT_TYPES,
  type ThreadLeadRow,
} from '../database/sqlite/ledger/thread-lead-reader'
import { createSqliteSessionModels } from '../database/sqlite/agents/session-models'
import { createOwnNotesStore } from '../database/sqlite/agents/own-notes-store'
import { sqliteStarredConversations } from '../database/sqlite/starred-conversations'
import { scheduledWorkIn } from '../database/sqlite/workspace/scheduled-work'
export type { StoredScheduledWork } from '../database/sqlite/workspace/scheduled-work'
import { createMemoryRecoveryStore } from './memory-recovery'
export { createMemoryAmendmentObserver } from './memory-recovery'
import { createMethodChangeStore } from '../database/sqlite/agents/method-changes'
import { withOptionalIndexes } from './optional-indexes'
import { committedChangesOf } from '../database/committed-changes'

import { type SessionReadPhases } from './provider-limit-reader'
export type { SessionReadPhases } from './provider-limit-reader'
import { warnAboutMissingHandWrittenObjects } from './hand-written-objects'
import {
  ensureWindowFoldCheckpoint,
  writeCheckpointRows,
  type CheckpointRow,
} from './window-fold-checkpoint'
import { ledgerWritesFor } from './ledger-write-stamp'
import { type SnapshotFoldAnswers } from './ledger-fold-state'

import type { SessionStore } from './session-store-parts/session-store-contract'
export {
  MAX_SCHEDULE_HISTORY_WALKED,
  PERSON_LAST_WROTE_WITHIN_TURNS,
} from './session-store-parts/session-store-rows'
export type {
  ResourceRow,
  ResourcePosition,
  KeptFileRow,
  KeptFilesAsked,
  KeptFilesPaged,
  NewSessionRecord,
  WaitingMessage,
  PieceHeld,
  WindowOpenWork,
  ScheduleEvidenceRow,
  ProviderFailureEpisode,
  ProviderFailureEvidence,
  RecordedTurn,
} from './session-store-parts/session-store-rows'
export type { SessionStore } from './session-store-parts/session-store-contract'

import type { AppDatabase } from './connection'

export type { ForestedConversation, ForestedNode } from './forest-store'

export type { OpenTurn, LeftRunning, TurnAsItEnded } from './turn-evidence-read'
import { createTurnReadsPart } from './session-store-parts/turn-reads'
import { createWorkStatementsPart } from './session-store-parts/work-statements'
import { createLedgerEventsPart } from './session-store-parts/ledger-events'
import { createAgentIdentitiesPart } from './session-store-parts/agent-identities'
import { createPieceFoldsPart } from './session-store-parts/piece-folds'
import { createWorkSettlingPart } from './session-store-parts/work-settling'
import { createWorkReadsPart } from './session-store-parts/work-reads'
import { createQuestionsPart } from './session-store-parts/questions-and-transcripts'
import { createWorkGivenPart } from './session-store-parts/work-given'
import { theFoldIndexHolds } from './session-store-parts/store-helpers'
export {
  boardPieces,
  childWorkCandidates,
  filesKeptWithRoster,
  lastRouteOfItsAppQuestion,
  listsWaitingOnAPerson,
  pieceAsItsOwnerHoldsIt,
  pieceItWasStartedFrom,
  questionsItsLastStopEnded,
} from './session-store-parts/engine-reads'
export {
  aRowADeliveryCanStart,
  eachOrSkipped,
  ledgersSkippedOf,
  mergeDescent,
  readOrSkip,
  skipTheLedger,
  underWhat,
} from './session-store-parts/store-helpers'

export function createSessionStore(
  db: AppDatabase,
  now: () => number = Date.now,
  readPhases?: SessionReadPhases,
  /** Where a new agent's name is drawn from: a number in [0, 1), as `Math.random` gives. */
  random: () => number = Math.random,
  checkFoldState?: (state: readonly unknown[], complete?: boolean) => void,
  oneSnapshot = false,
  snapshotAnswers?: SnapshotFoldAnswers,
): SessionStore {
  const connection = db
  // Installed before any transaction on this connection is made, so every one is framed.
  const committed = committedChangesOf(connection)
  warnAboutMissingHandWrittenObjects(connection)
  ensureWindowFoldCheckpoint(connection)
  const ownNotesStore = createOwnNotesStore(connection)
  const methodChangeStore = createMethodChangeStore(connection, now)
  const memoryRecoveryStore = createMemoryRecoveryStore(connection, now)
  const ledgerWrites = ledgerWritesFor(connection)
  db = withOptionalIndexes(db)
  const turnReads = createTurnReadsPart({
    db,
    oneSnapshot,
    checkFoldState,
    snapshotAnswers,
    committed,
    connection,
    ledgerWrites,
  })
  const {
    selectQuestionsRaised,
    selectQuestionsRaisedMoved,
    selectRoutedRequestEvents,
    selectRoutedRequestEventsAfter,
  } = turnReads
  const workStatements = createWorkStatementsPart({
    ...turnReads,
    db,
    now,
    random,
    oneSnapshot,
    committed,
    connection,
  })
  const ledgerEvents = createLedgerEventsPart({
    ...turnReads,
    ...workStatements,
    db,
    now,
    committed,
    connection,
    ledgerWrites,
  })
  const agentIdentities = createAgentIdentitiesPart({
    ...turnReads,
    ...workStatements,
    ...ledgerEvents,
    db,
    now,
    memoryRecoveryStore,
    methodChangeStore,
  })
  const { selectPieceEvents } = agentIdentities
  const pieceFolds = createPieceFoldsPart({
    ...turnReads,
    ...workStatements,
    ...ledgerEvents,
    ...agentIdentities,
    db,
    oneSnapshot,
    checkFoldState,
  })
  const { selectStallsTold, selectStallsToldMoved, selectTheDecisionOn } = pieceFolds
  const workSettling = createWorkSettlingPart({
    ...turnReads,
    ...workStatements,
    ...ledgerEvents,
    ...pieceFolds,
    db,
    readPhases,
    oneSnapshot,
    committed,
    connection,
  })
  const workReads = createWorkReadsPart({
    ...turnReads,
    ...workStatements,
    ...ledgerEvents,
    ...agentIdentities,
    ...pieceFolds,
    ...workSettling,
    db,
    connection,
  })
  const questions = createQuestionsPart({
    ...turnReads,
    ...agentIdentities,
    ...pieceFolds,
    ...workReads,
    db,
  })
  const workGiven = createWorkGivenPart({
    ...turnReads,
    ...workStatements,
    ...agentIdentities,
    ...pieceFolds,
    db,
    oneSnapshot,
    committed,
    ledgerWrites,
  })

  const sessionModels = createSqliteSessionModels(db, now)
  for (const read of [
    selectPieceEvents,
    selectStallsTold,
    selectStallsToldMoved,
    selectRoutedRequestEvents,
    selectRoutedRequestEventsAfter,
    selectQuestionsRaised,
    selectQuestionsRaisedMoved,
    selectTheDecisionOn,
  ]) {
    theFoldIndexHolds(read)
  }
  let scheduledWork: ReturnType<typeof scheduledWorkIn> | undefined
  return {
    ...ownNotesStore,
    scheduledWork() {
      return (scheduledWork ??= scheduledWorkIn(connection))
    },
    ...sqliteStarredConversations(connection),
    ...turnReads.methods,
    ...workStatements.methods,
    ...ledgerEvents.methods,
    ...agentIdentities.methods,
    ...workSettling.methods,
    ...workReads.methods,
    ...questions.methods,
    ...workGiven.methods,
    ...sessionModels,
    keepWindowFoldCheckpoint(madeBy: string, rows: readonly CheckpointRow[], seenAt: bigint) {
      // Under the write lock no other connection can commit, so a commit since `seenAt` means a
      // ledger may have been rewritten after the caller looked, and nothing is written.
      const kept = connection
        .transaction(() => {
          if (BigInt(connection.pragma('data_version', { simple: true }) as number) !== seenAt)
            return false
          writeCheckpointRows(connection, madeBy, rows)
          return true
        })
        .immediate()
      return kept
    },
  }
}
