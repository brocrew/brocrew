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
import { createSqliteLedgerPages } from './ledger/pages'
import { createSqliteHistoryPages } from './ledger/history-pages'
import { createSqliteDigestReader } from './ledger/digest-reading'
import { createSqliteAttachments } from './ledger/attachments'
import { createSqliteMcpDecisionCommands } from './work/mcp-decisions'
import { createSqliteMoveCommands } from './work/move-request'
import { createSqlitePersonalWorkCommands } from './work/personal-work'
import { createSqliteWorkResourceCommands } from './work/resources'
import { createSqliteWorkspaceBooks } from './workspace/books'
import { createSqliteWorkspaceFacts } from './workspace-facts'

/** Bind facets, private completions and required lifecycle resources to the admitted writer. */
export async function composeSqliteHostDatabase(
  database: AppDatabase,
  store: SessionStore,
  userData: string,
  now: () => number,
  resources: SqliteWorkspaceResources,
): Promise<HostDatabase & { readonly completions: DatabaseCompletionOrder }> {
  const completions = createDatabaseCompletionOrder()
  const workspace = await createSqliteWorkspaceBooks(database, userData, store)
  return {
    completions,
    lifecycle: createSqliteWorkspaceLifecycle(database, resources),
    workspace,
    work: {
      ...createSqliteMoveCommands(store),
      ...createSqliteWorkResourceCommands(store),
      ...createSqlitePersonalWorkCommands(store),
      ...createSqliteMcpDecisionCommands(store, now),
    },
    catalogue: asyncCatalogue(store),
    ledger: createSqliteLedgerPages(store),
    historyPages: createSqliteHistoryPages(store),
    digest: createSqliteDigestReader(store),
    attachments: createSqliteAttachments(store),
    knowledge: createSqliteAgentKnowledge(store),
    methods: createSqliteAgentMethods(store),
    notes: createSqliteAgentNotes(store),
    facts: createSqliteWorkspaceFacts(database),
  }
}
