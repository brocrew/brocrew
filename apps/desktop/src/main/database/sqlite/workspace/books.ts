import type { SessionStore } from '../../../db/session-store'
import type { AppDatabase } from '../lifecycle/connection'
import type { WorkspaceBooks } from '../../workspace'
import { createSqliteArchivedConversations } from './archived'
import { createSqliteProviderConnections } from './connections'
import { createSqliteDraftWriter, readSavedDraftsBook } from './drafts'
import { readLegacyPersonalSkillsPage } from './legacy-skills'
import { createSqliteProfileExecutionOwner } from './profile-execution'
import { createSqliteUsageKept } from './provider-usage'
import { createSqliteScheduleAttempts } from './schedule-attempts'
import { createSqliteSignInChanges } from './sign-in-changes'
import { createSqliteTurnsTheAppCut } from './turns-the-app-cut'

/** Binds facets after startup imports; the one workspace lifecycle owner closes the connection. */
export function createSqliteWorkspaceBooks(
  database: AppDatabase,
  userData: string,
  store: SessionStore,
  now: () => number,
): WorkspaceBooks {
  const profileOwner = createSqliteProfileExecutionOwner(database, userData, store)
  return {
    archived: createSqliteArchivedConversations(database),
    signInChanges: createSqliteSignInChanges(database),
    usageKept: createSqliteUsageKept(database),
    profileExecution: profileOwner.profile,
    scheduleAttempts: createSqliteScheduleAttempts(database),
    turnsTheAppCut: createSqliteTurnsTheAppCut(database, store, profileOwner.serviceRead, now),
    draftWriter: createSqliteDraftWriter(database),
    connections: createSqliteProviderConnections(database),
    async recordQuitOpen(conversations, at) {
      store.closedByTheQuit(conversations, at)
    },
    async savedDraftsBook() {
      return readSavedDraftsBook(database)
    },
    async legacyPersonalSkillsPage(offset) {
      return readLegacyPersonalSkillsPage(database, offset)
    },
  }
}
