import type { AppDatabase } from '../../db/connection'
import type { SessionStore } from '../../db/session-store'
import type { HostDatabase } from '../host'
import { createSqliteAgentKnowledge } from './agents/knowledge'
import { createSqliteAgentMethods } from './agents/methods'
import { createSqliteAgentNotes } from './agents/own-notes'
import { createSqliteCatalogue } from './ledger/catalogue'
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
): Promise<HostDatabase> {
  const workspace = await createSqliteWorkspaceBooks(database, userData)
  return {
    workspace,
    work: {
      ...createSqliteMoveCommands(store),
      ...createSqliteWorkResourceCommands(store),
      ...createSqlitePersonalWorkCommands(store),
      ...createSqliteMcpDecisionCommands(store, now),
    },
    catalogue: createSqliteCatalogue(database),
    knowledge: createSqliteAgentKnowledge(store),
    methods: createSqliteAgentMethods(database, now),
    notes: createSqliteAgentNotes(database),
    facts: createSqliteWorkspaceFacts(database),
  }
}
