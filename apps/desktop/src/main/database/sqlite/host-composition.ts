import type { AppDatabase } from '../../db/connection'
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
import { createSqliteMcpDecisionCommands } from './work/mcp-decisions'
import { createSqliteMoveCommands } from './work/move-request'
import { createSqlitePersonalWorkCommands } from './work/personal-work'
import { createSqliteWorkResourceCommands } from './work/resources'
import { createSqliteWorkspaceBooks } from './workspace/books'
import { createSqliteWorkspaceFacts } from './workspace-facts'

/** Composition borrows the admitted writer; its lifecycle owner still closes it. */
export async function composeSqliteHostDatabase(
  database: AppDatabase,
  store: SessionStore,
  userData: string,
  now: () => number,
): Promise<HostDatabase & { readonly completions: DatabaseCompletionOrder }> {
  const completions = createDatabaseCompletionOrder()
  const workspace = await createSqliteWorkspaceBooks(database, userData)
  return {
    completions,
    workspace,
    work: {
      ...createSqliteMoveCommands(store),
      ...createSqliteWorkResourceCommands(store),
      ...createSqlitePersonalWorkCommands(store),
      ...createSqliteMcpDecisionCommands(store, now),
    },
    catalogue: asyncCatalogue(store),
    knowledge: createSqliteAgentKnowledge(store),
    methods: createSqliteAgentMethods(store),
    notes: createSqliteAgentNotes(store),
    facts: createSqliteWorkspaceFacts(database),
  }
}
