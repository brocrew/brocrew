import {
  createSqliteWorkspaceLifecycle,
  type SqliteWorkspaceResources,
} from './lifecycle/workspace-lifecycle'
import type { AppDatabase } from './lifecycle/connection'
import type { SessionStore } from '../../db/session-store'
import type { HostDatabase } from '../host'
import {
  createDatabaseCompletionOrder,
  type DatabaseCompletionOrder,
} from '../frontend/completion-order'
import { createSqliteAgentKnowledge } from './agents/knowledge'
import { createSqliteAgentMethods } from './agents/methods'
import { createSqliteAgentNotes } from './agents/own-notes'
import { asyncCatalogue } from './ledger/catalogue'
import { asyncSessionModels } from './agents/model-facet'
import { createSqliteSessionAdoption } from './agents/session-adoption'
import { createSqliteLedgerPages } from './ledger/pages'
import { asyncLedgerScheduleReading } from './ledger/schedule-facet'
import { createSqliteWorkerTerminalReader } from './ledger/worker-terminals'
import { createSqliteProviderCards } from './ledger/provider-cards'
import { createSqliteHistoryPages } from './ledger/history-pages'
import { createSqliteDigestReader } from './ledger/digest-reading'
import { createSqliteAttachments } from './ledger/attachments'
import { createSqliteWorkCommands } from './work'
import { createSqliteWorkspaceBooks } from './workspace/books'
import { createSqliteWorkspaceFacts } from './workspace-facts'

/** Bind facets, private completions and required lifecycle resources to the admitted writer. */
export function composeSqliteHostDatabase(
  database: AppDatabase,
  store: SessionStore,
  userData: string,
  now: () => number,
  resources: SqliteWorkspaceResources,
  newSessionId: () => string,
): HostDatabase & { readonly completions: DatabaseCompletionOrder } {
  const completions = createDatabaseCompletionOrder()
  const workspace = createSqliteWorkspaceBooks(database, userData, store, now)
  return {
    completions,
    lifecycle: createSqliteWorkspaceLifecycle(database, resources),
    workspace,
    work: createSqliteWorkCommands(store, now),
    catalogue: asyncCatalogue(store),
    sessionModels: asyncSessionModels(store),
    sessionAdoption: createSqliteSessionAdoption(store, newSessionId),
    ledger: {
      ...createSqliteLedgerPages(store),
      ...asyncLedgerScheduleReading(store),
      ...createSqliteWorkerTerminalReader(store),
      ...createSqliteProviderCards(store),
    },
    historyPages: createSqliteHistoryPages(store),
    digest: createSqliteDigestReader(store),
    attachments: createSqliteAttachments(store),
    knowledge: createSqliteAgentKnowledge(store),
    methods: createSqliteAgentMethods(store),
    notes: createSqliteAgentNotes(store),
    facts: createSqliteWorkspaceFacts(database),
  }
}
