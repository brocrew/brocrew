import type { SessionStore } from '../../src/main/db/session-store'
import type { WorkspaceBooks } from '../../src/main/database/workspace'
import { createCutsOwner } from '../../src/main/database/sqlite/workspace/cuts-owner'
import { createProfileExecutionOwner } from '../../src/main/database/sqlite/workspace/profile-execution-owner'
import { createScheduleAttemptsOwner } from '../../src/main/database/sqlite/workspace/schedule-attempts-owner'
import type { AppDatabase } from '../../src/main/database/sqlite/lifecycle/connection'
import { createSqliteArchivedConversations } from '../../src/main/database/sqlite/workspace/archived'
import { createSqliteSignInChanges } from '../../src/main/database/sqlite/workspace/sign-in-changes'
import { createSqliteUsageKept } from '../../src/main/database/sqlite/workspace/provider-usage'
import {
  createSqliteDraftWriter,
  readSavedDraftsBook,
} from '../../src/main/database/sqlite/workspace/drafts'
import { createSqliteProviderConnections } from '../../src/main/database/sqlite/workspace/connections'
import { readLegacyPersonalSkillsPage } from '../../src/main/database/sqlite/workspace/legacy-skills'
import {
  readProfileExecutionIn,
  writeProfileExecution,
} from '../../src/main/database/sqlite/workspace/profile-execution'
import { turnsTheAppCutIn } from '../../src/main/database/sqlite/workspace/turns-the-app-cut'
import { scheduleAttemptsIn } from '../../src/main/database/sqlite/workspace/schedule-attempts'

type OwnerBackend<Read, Write> = { readonly read: Read; readonly write: Write }

export type WorkspaceFixturePorts = Omit<
  WorkspaceBooks,
  'profileExecution' | 'turnsTheAppCut' | 'scheduleAttempts'
> & {
  readonly profileExecution: OwnerBackend<
    Parameters<typeof createProfileExecutionOwner>[0],
    Parameters<typeof createProfileExecutionOwner>[1]
  >
  readonly turnsTheAppCut: OwnerBackend<
    Parameters<typeof createCutsOwner>[0],
    Parameters<typeof createCutsOwner>[1]
  >
  readonly scheduleAttempts: OwnerBackend<
    Parameters<typeof createScheduleAttemptsOwner>[0],
    Parameters<typeof createScheduleAttemptsOwner>[1]
  >
}

/** Explicit synchronous storage; ACK holds decorate the returned semantic operations. */
export function workspaceBooksForFixture(
  store: SessionStore,
  now: () => number,
  ports: WorkspaceFixturePorts,
): WorkspaceBooks {
  const profiles = createProfileExecutionOwner(
    () => ports.profileExecution.read(),
    (kept) => ports.profileExecution.write(kept),
    store,
  )
  return {
    ...ports,
    profileExecution: profiles.profile,
    turnsTheAppCut: createCutsOwner(
      () => ports.turnsTheAppCut.read(),
      (kept) => ports.turnsTheAppCut.write(kept),
      store,
      profiles.serviceRead,
      now,
    ),
    scheduleAttempts: createScheduleAttemptsOwner(
      () => ports.scheduleAttempts.read(),
      (kept) => ports.scheduleAttempts.write(kept),
    ),
  }
}

/** The fixture owns acquisition/imports/close; callback overrides still use its declared writer. */
export function sqliteWorkspaceBooksForFixture(
  database: AppDatabase,
  userData: string,
  store: SessionStore,
  now: () => number,
  owners: Partial<
    Pick<WorkspaceFixturePorts, 'profileExecution' | 'turnsTheAppCut' | 'scheduleAttempts'>
  > = {},
): WorkspaceBooks {
  return workspaceBooksForFixture(store, now, {
    archived: createSqliteArchivedConversations(database),
    profileExecution: owners.profileExecution ?? {
      read: () => readProfileExecutionIn(database, userData),
      write: (kept) => writeProfileExecution(database, kept),
    },
    signInChanges: createSqliteSignInChanges(database),
    scheduleAttempts: owners.scheduleAttempts ?? scheduleAttemptsIn(database),
    usageKept: createSqliteUsageKept(database),
    turnsTheAppCut: owners.turnsTheAppCut ?? turnsTheAppCutIn(database),
    connections: createSqliteProviderConnections(database),
    draftWriter: createSqliteDraftWriter(database),
    async recordQuitOpen(conversations, at) {
      store.closedByTheQuit(conversations, at)
    },
    async savedDraftsBook() {
      return readSavedDraftsBook(database)
    },
    async legacyPersonalSkillsPage(offset) {
      return readLegacyPersonalSkillsPage(database, offset)
    },
  })
}
