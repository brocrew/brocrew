import type { SessionStore } from '../db/session-store'
import type { AgentCreationBook, AgentNotes, AgentRulesBook } from './agents'
import type { BundleImports } from './bundle-imports'
import type { KeptResources } from './kept-resources'
import type { LedgerAppends } from './ledger-appends'
import type { MovedRequests } from './moved-requests'
import type { SessionLives } from './session-lives'
import type { SessionSettingRows } from './session-settings'
import type { WindowCheckpoint } from './window-checkpoint'
import type { WorkRecords } from './work-records'
import type { WorkReplies } from './work-replies'
import { asyncAgentCreationBook, asyncAgentRulesBook } from './sqlite/agents/rules-book'
import { createSqliteAgentNotes } from './sqlite/agents/own-notes'
import { asyncBundleImports } from './sqlite/ledger/bundle-imports'
import { sqliteKeptResources } from './sqlite/ledger/kept-resources'
import { sqliteLedgerAppends } from './sqlite/ledger/appends'
import { sqliteMovedRequests } from './sqlite/ledger/moved-requests'
import { sqliteWorkRecords } from './sqlite/ledger/work-records'
import { sqliteWorkReplies } from './sqlite/ledger/work-replies'
import { asyncSessionLives } from './sqlite/session-lives'
import { asyncSessionSettingRows } from './sqlite/session-settings'
import { asyncWindowCheckpoint } from './sqlite/window-checkpoint'
import type { ArchivedConversations } from './sqlite/workspace/archived'

/** The commands and books a runtime host writes and reads its workspace through. */
export interface HostStorage {
  readonly windowCheckpoint: WindowCheckpoint
  readonly workRecords: WorkRecords
  readonly settingRows: SessionSettingRows
  readonly sessionLives: SessionLives
  readonly creationBook: AgentCreationBook
  readonly rulesBook: AgentRulesBook
  readonly bundleImports: BundleImports
  readonly agentNotes: AgentNotes
  readonly workReplies: WorkReplies
  readonly keptResources: KeptResources
  readonly ledgerAppends: LedgerAppends
  readonly movedRequests: MovedRequests
}

/**
 * Every SQLite command and book a runtime host uses, over the store it reads through and the
 * conversations a person archived.
 */
export function hostStorageOver(store: SessionStore, archived: ArchivedConversations): HostStorage {
  const current = (): SessionStore => store
  return {
    windowCheckpoint: asyncWindowCheckpoint(current),
    workRecords: sqliteWorkRecords(current),
    settingRows: asyncSessionSettingRows(current),
    sessionLives: asyncSessionLives(current),
    creationBook: asyncAgentCreationBook(current),
    rulesBook: asyncAgentRulesBook(current),
    bundleImports: asyncBundleImports(current),
    agentNotes: createSqliteAgentNotes(store),
    workReplies: sqliteWorkReplies(store),
    keptResources: sqliteKeptResources(store),
    ledgerAppends: sqliteLedgerAppends(store),
    movedRequests: sqliteMovedRequests(store, archived),
  }
}
