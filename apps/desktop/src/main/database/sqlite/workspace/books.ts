import type { AppDatabase } from '../../../db/connection'
import type { WorkspaceBooks } from '../../workspace'
import { createSqliteArchivedConversations } from './archived'
import { createSqliteProviderConnections } from './connections'
import { createSqliteDraftWriter, readSavedDraftsBook } from './drafts'
import { readLegacyPersonalSkillsPage } from './legacy-skills'
import { createSqliteProfileExecution } from './profile-execution'
import { createSqliteUsageKept } from './provider-usage'
import { createSqliteScheduleAttempts } from './schedule-attempts'
import { createSqliteSignInChanges } from './sign-in-changes'
import { createSqliteTurnsTheAppCut } from './turns-the-app-cut'

/** Binds facets after startup imports; the one workspace lifecycle owner closes the connection. */
export async function createSqliteWorkspaceBooks(
  database: AppDatabase,
  userData: string,
): Promise<WorkspaceBooks> {
  return {
    archived: createSqliteArchivedConversations(database),
    signInChanges: createSqliteSignInChanges(database),
    usageKept: createSqliteUsageKept(database),
    profileExecution: createSqliteProfileExecution(database, userData),
    scheduleAttempts: createSqliteScheduleAttempts(database),
    turnsTheAppCut: createSqliteTurnsTheAppCut(database),
    draftWriter: createSqliteDraftWriter(database),
    connections: createSqliteProviderConnections(database),
    async savedDraftsBook() {
      return readSavedDraftsBook(database)
    },
    async legacyPersonalSkillsPage(offset) {
      return readLegacyPersonalSkillsPage(database, offset)
    },
  }
}
