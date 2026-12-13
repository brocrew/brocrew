import { app } from 'electron'
import type { Worker } from 'node:worker_threads'
import type { ProgressListener, RecoveryService, StartupVerdict } from '../shared/recovery'
import { MigrationFailed } from './db/open-workspace-database'
import { workspaceStartup } from './data-folder'
import { indexesAtStart } from './indexes-at-start'
import { sayAtOnce } from './logging/log'
import { resolveMigrationsFolder } from './migrations-folder'
import type { HostGateVerdict } from './one-host-gate'
import { pluginStartupTrace } from './plugins/startup-failure'
import startRecoveryVerifier from './recovery-verify.worker?nodeWorker'
import {
  createRecoveryService,
  createRecoveryServiceForTests,
  faultsFromSwitch,
  RECOVERY_FAULT_SWITCH,
  type CoordinatorDeps,
  type WorkingOn,
} from './recovery/coordinator'
import { verifyInAWorker } from './recovery/copy-check'
import { buildLineage, type BuildMigration } from './recovery/database-facts'
import { nodeFs as recoveryFiles } from './recovery/files'
import { databaseFile } from './recovery/layout'
import { prepareCheckpointReplacement, captureAfterCompaction } from './recovery/replace-checkpoint'
import { buildIdentity } from './build-identity'
import { workspaceCompaction } from './storage/workspace-compaction'
import { workspaceOpening } from './storage/workspace-opening'
import { withWorkerMemory } from './worker-memory'
import { WorkspaceUnavailable } from './workspace-startup'

interface WorkspaceStartupRecoveryOptions {
  storageMaintenance(maintenance: object): Worker
  withRecoveryCopies<T>(work: () => Promise<T>): Promise<T>
  checking(): void
  settled(): void
  working(what: WorkingOn): void
  progress: ProgressListener
}

export function createWorkspaceStartupRecovery({
  storageMaintenance,
  withRecoveryCopies,
  checking,
  settled,
  working,
  progress,
}: WorkspaceStartupRecoveryOptions) {
  let recoveryService: RecoveryService | null = null
  let theOneAppAnswer: HostGateVerdict = 'unknown'
  let thisBuildsMigrations: readonly BuildMigration[] | null = null
  const recoveryCopyVerifier = verifyInAWorker((request) =>
    withWorkerMemory('recovery-verify', () =>
      startRecoveryVerifier({
        workerData: request,
        resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
      }),
    ),
  )
  const recoveryWork = new Set<Promise<unknown>>()
  const recoveryCaptureAbort = new AbortController()
  const launchCompaction = workspaceCompaction(storageMaintenance)
  const launchOpening = workspaceOpening(storageMaintenance)
  const recoveryCopyHasher = verifyInAWorker((request) =>
    withWorkerMemory('recovery-verify', () =>
      startRecoveryVerifier({
        workerData: { ...request, hashOnly: true },
        resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
      }),
    ),
  )

  let stoppingRecoveryWork: Promise<void> | null = null

  function withRecoveryWork<T>(work: () => Promise<T>): Promise<T> {
    if (stoppingRecoveryWork !== null) {
      return Promise.reject(new Error('BroCrew is closing, so recovery work cannot start'))
    }
    const admitted = Promise.resolve().then(work)
    recoveryWork.add(admitted)
    const finished = () => {
      recoveryWork.delete(admitted)
    }
    void admitted.then(finished, finished)
    return admitted
  }

  function stopRecoveryWork(): Promise<void> {
    stoppingRecoveryWork ??= (async () => {
      recoveryCaptureAbort.abort()
      await Promise.all([
        launchCompaction.stop(),
        launchOpening.stop(),
        recoveryCopyHasher.stop(),
        recoveryCopyVerifier.stop(),
      ])
      await Promise.allSettled([...recoveryWork])
    })()
    return stoppingRecoveryWork
  }

  const indexes = indexesAtStart(() => working('update'), settled)

  /**
   * Open, refuse a newer database, migrate and import the side files on the storage worker, so the
   * window's main thread does none of it; main then opens the database that is ready.
   */
  async function openTheDatabaseOffMain(): Promise<void> {
    const existing = workspaceStartup(app)
    existing?.assertDatabase()
    // The trace's migration phase spans the worker's migrations only, as it did on main.
    const migration: { finish?: (error?: unknown) => void } = {}
    try {
      await launchOpening.open(
        {
          file: databaseFile(app.getPath('userData')),
          folder: app.getPath('userData'),
          existing: existing !== undefined,
          migrationsFolder: resolveMigrationsFolder(),
          build: theBuildsMigrations(),
        },
        {
          begun: () => {
            migration.finish = pluginStartupTrace.begin('database-migration', 'startup')
          },
          ended: () => {
            migration.finish?.()
            checking()
            indexes.began()
          },
        },
      )
    } catch (error) {
      if (error instanceof MigrationFailed) migration.finish?.(error)
      if (error instanceof WorkspaceUnavailable) existing?.assertDatabase()
      throw error
    } finally {
      indexes.ended()
    }
  }

  function theBuildsMigrations(): readonly BuildMigration[] {
    if (thisBuildsMigrations === null) {
      throw new Error("the start-up check never read this build's migrations")
    }
    return thisBuildsMigrations
  }

  function theRecoveryService(launchOwnership: HostGateVerdict): RecoveryService {
    const existing = workspaceStartup(app)
    existing?.assertDatabase()
    const { commit } = buildIdentity()
    const userData = app.getPath('userData')
    theOneAppAnswer = launchOwnership
    const deps: CoordinatorDeps = {
      userData,
      buildMigrationsFolder: resolveMigrationsFolder(),
      appVersion: app.getVersion(),
      build: commit === '' ? null : commit,
      packaged: app.isPackaged,
      ...(existing
        ? {
            requireExistingDatabase: true,
            fs: { ...recoveryFiles, mkdir: existing.mkdir.bind(existing) },
          }
        : {}),
      ownership: () => Promise.resolve(launchOwnership),
      log: sayAtOnce,
      working,
      progress,
      verifyCopy: recoveryCopyVerifier.verify,
      hashCopy: recoveryCopyHasher.verify,
      signal: recoveryCaptureAbort.signal,
    }
    const asked = app.commandLine.getSwitchValue(RECOVERY_FAULT_SWITCH)
    if (asked === '') return createRecoveryService(deps)
    if (app.isPackaged) {
      console.warn(
        `BroCrew ignored --${RECOVERY_FAULT_SWITCH}: a packaged build takes no test fault`,
      )
      return createRecoveryService(deps)
    }
    const faults = faultsFromSwitch(asked)
    if (faults === null) {
      console.warn(`BroCrew ignored --${RECOVERY_FAULT_SWITCH}=${asked}: it names no step it knows`)
      return createRecoveryService(deps)
    }
    console.warn(
      `BroCrew runs with a test fault in its recovery steps: --${RECOVERY_FAULT_SWITCH}=${asked}`,
    )
    const { buildMigrationsFolder, ...rest } = deps
    return createRecoveryServiceForTests({
      ...rest,
      migrationsFolder: buildMigrationsFolder,
      faults,
    })
  }

  async function theVerdictBeforeTheData(
    launchOwnership: HostGateVerdict,
  ): Promise<StartupVerdict> {
    const service = theRecoveryService(launchOwnership)
    recoveryService = service
    checking()
    try {
      const verdict = await withRecoveryWork(() => service.inspect())
      workspaceStartup(app)?.assertDatabase()
      if (verdict.kind === 'open') {
        thisBuildsMigrations = await buildLineage(resolveMigrationsFolder())
      }
      return verdict
    } finally {
      settled()
    }
  }

  async function compactDataBeforeOpen(): Promise<void> {
    const userData = app.getPath('userData')
    const existing = workspaceStartup(app)
    existing?.assertDatabase()
    const { commit } = buildIdentity()
    const options = {
      userData,
      ownership: theOneAppAnswer,
      appVersion: app.getVersion(),
      signal: recoveryCaptureAbort.signal,
      ...(existing ? { fs: { ...recoveryFiles, mkdir: existing.mkdir.bind(existing) } } : {}),
    }
    checking()
    const finishCompaction = pluginStartupTrace.begin('workspace-compaction', 'startup')
    try {
      await withRecoveryWork(() =>
        withRecoveryCopies(() =>
          launchCompaction.run(
            databaseFile(userData),
            (needed) => prepareCheckpointReplacement(options, theBuildsMigrations(), needed),
            () => {
              working('checkpoint')
              return captureAfterCompaction(
                {
                  ...options,
                  build: commit === '' ? null : commit,
                  verifyCopy: recoveryCopyVerifier.verify,
                  hashCopy: recoveryCopyHasher.verify,
                  progress,
                },
                theBuildsMigrations(),
              )
            },
            (done, total) => {
              working('compact')
              progress(done, total)
            },
          ),
        ),
      )
      finishCompaction()
    } catch (error) {
      finishCompaction(error)
      if (recoveryCaptureAbort.signal.aborted) throw error
      console.warn('BroCrew could not make its workspace smaller at this launch:', error)
    } finally {
      settled()
    }
    existing?.assertDatabase()
  }

  function windowActions(waitForFailedStart: () => Promise<void> | null): RecoveryService {
    if (recoveryService === null) throw new Error('the start-up check never ran')
    const service = recoveryService
    return {
      inspect: () => withRecoveryWork(() => service.inspect()),
      restore: (checkpointId, progress) =>
        withRecoveryWork(() => service.restore(checkpointId, progress)),
      returnToNewer: (progress) => withRecoveryWork(() => service.returnToNewer(progress)),
      retry: () =>
        withRecoveryWork(async () => {
          await waitForFailedStart()
          return service.retry()
        }),
    }
  }

  return {
    theVerdictBeforeTheData,
    compactDataBeforeOpen,
    openTheDatabaseOffMain,
    theBuildsMigrations,
    windowActions,
    stopRecoveryWork,
    exit: indexes.exit,
    get aborted() {
      return recoveryCaptureAbort.signal.aborted
    },
    get ownership() {
      return theOneAppAnswer
    },
  }
}
