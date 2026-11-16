import type { AppDatabase } from '../../../db/connection'
import type { WorkspaceBooks } from '../../workspace'
import { createSqliteArchivedConversations, importArchivedFile } from './archived'
import { createSqliteProviderConnections } from './connections'
import { createSqliteDraftWriter, importDraftsFile, readSavedDraftsBook } from './drafts'
import { readLegacyPersonalSkillsPage } from './legacy-skills'
import { createSqliteProfileExecution, importProfileExecutionFile } from './profile-execution'
import { createSqliteUsageKept, importProviderUsageFile } from './provider-usage'
import { createSqliteScheduleAttempts, importScheduleAttemptsFile } from './schedule-attempts'
import { createSqliteSignInChanges, importSignInChangesFile } from './sign-in-changes'
import { createSqliteTurnsTheAppCut, importTurnsTheAppCutFile } from './turns-the-app-cut'

/** Borrows the one workspace connection after migration; its lifecycle owner closes it. */
export async function createSqliteWorkspaceBooks(
  database: AppDatabase,
  userData: string,
): Promise<WorkspaceBooks> {
  await importArchivedFile(database, userData)
  await importSignInChangesFile(database, userData)
  await importProviderUsageFile(database, userData)
  await importScheduleAttemptsFile(database, userData)
  await importTurnsTheAppCutFile(database, userData)
  await importDraftsFile(database, userData)
  await importProfileExecutionFile(database, userData)
  return {
    archived: await createSqliteArchivedConversations(database),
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
