import type { SessionStore } from '../../src/main/db/session-store'
import type { WorkspaceBooks } from '../../src/main/database/workspace'
import { createCutsOwner } from '../../src/main/database/sqlite/workspace/cuts-owner'
import { createProfileExecutionOwner } from '../../src/main/database/sqlite/workspace/profile-execution-owner'
import { createScheduleAttemptsOwner } from '../../src/main/database/sqlite/workspace/schedule-attempts-owner'

type OwnerBackend<Read, Write> = { readonly read: Read; readonly write: Write }

export type FictionalWorkspacePorts = Omit<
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

/** Explicit synchronous fictional storage; ACK holds decorate the returned semantic operations. */
export function fictionalWorkspaceBooks(
  store: SessionStore,
  now: () => number,
  ports: FictionalWorkspacePorts,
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
