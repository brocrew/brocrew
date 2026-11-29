import { aBuildWithOneMoreMigration as buildWithOneMoreMigration } from '../recovery/lib/seat-b-folders'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import type { ProgressListener, StartupVerdict } from '../../src/shared/recovery'
import {
  createRecoveryServiceForTests,
  type CoordinatorDeps,
  type Ownership,
  type RecoveryFaults,
} from '../../src/main/recovery/coordinator'
import {
  ONE_NEWER,
  THIS_BUILD,
  makeRecoveryFixture,
  type RecoveryFixtureOptions,
} from '../recovery/lib/recovery-fixture'

/**
 * The workspaces, roots and fakes the recovery coordinator tests share, split from
 * `recovery/coordinator.test.ts` (1,268 lines). Each file calls `installCoordinatorFixture()` once.
 */
const roots: string[] = []

export async function aRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'brobot2-coordinator-'))
  roots.push(root)
  return root
}

export async function aWorkspace(options: RecoveryFixtureOptions): Promise<string> {
  const userData = join(await aRoot(), 'data')
  await makeRecoveryFixture(userData, options)
  return userData
}

export async function aNewerWorkspace(
  options: Partial<RecoveryFixtureOptions> = {},
): Promise<string> {
  return aWorkspace({
    migrations: ONE_NEWER,
    checkpoints: [THIS_BUILD, ONE_NEWER],
    ...options,
  })
}

export const owned = (ownership: Ownership): Pick<CoordinatorDeps, 'ownership'> => ({
  ownership: () => Promise.resolve(ownership),
})

export function withFaults(deps: CoordinatorDeps, faults: RecoveryFaults) {
  const { buildMigrationsFolder, ownership, ...rest } = deps
  return createRecoveryServiceForTests({
    ...rest,
    migrationsFolder: buildMigrationsFolder,
    ownership,
    faults,
  })
}

export const notTheOnlyApp = (ownership: Exclude<Ownership, 'sole'>): StartupVerdict => ({
  kind: 'failed',
  reason: 'not-the-only-app-on-this-folder',
  canRetry: ownership === 'unknown',
  ownership,
})

export const quiet: ProgressListener = () => undefined
export const aBuildWithOneMoreMigration = () => buildWithOneMoreMigration({ root: aRoot })

/** The hooks every split file needs, registered by its own call. */
export function installCoordinatorFixture(): void {
  afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  })
}
