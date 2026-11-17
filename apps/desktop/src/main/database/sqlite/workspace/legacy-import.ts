import type { AppDatabase } from '../lifecycle/connection'
import { importArchivedFile } from './archived'
import { importDraftsFile } from './drafts'
import { importProfileExecutionFile } from './profile-execution'
import { importProviderUsageFile } from './provider-usage'
import { importScheduleAttemptsFile } from './schedule-attempts'
import { importSignInChangesFile } from './sign-in-changes'
import { importTurnsTheAppCutFile } from './turns-the-app-cut'

/** Runs at the existing post-migration stage, before assignment and recovery-start recording. */
export function importWorkspaceBooks(database: AppDatabase, userData: string): void {
  importArchivedFile(database, userData)
  importSignInChangesFile(database, userData)
  importProviderUsageFile(database, userData)
  importScheduleAttemptsFile(database, userData)
  importTurnsTheAppCutFile(database, userData)
  importDraftsFile(database, userData)
  importProfileExecutionFile(database, userData)
}
