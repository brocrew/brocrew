import {
  MigrationFailed,
  prepareSqliteWorkspace,
} from './database/sqlite/lifecycle/workspace-startup'
import { composeSqliteHostDatabase } from './database/sqlite/host-composition'
import type { EventRetention } from './database/lifecycle'
import { closeDatabase } from './db/close-database'
import electronLog from 'electron-log/main'
import { pluginStartupTrace } from './plugins/startup-failure'
import type { HandedPath } from '../shared/attachment-contracts'
import { providerSetupServices } from './providers/index'
import { setupProcesses } from './provider-setup/process'
import { registerProviderSetup } from './provider-setup/ipc'
import { providerKnowledge } from './providers/index'
import { workspaceLaunchMessage } from './workspace-routing'
import { WorkspacePluginAttachments } from './plugins/attachments'
import { pluginWorkspaceIdentity } from './plugins/supervisor/client'
import { registerPluginSettings } from './plugins/settings'
import { productionPluginController } from './plugins/production'
import { PluginSupervisorAttachment, pluginSupervisorRoot } from './plugins/supervisor/client'
import { sharedDataOwner } from './plugins/shared-data'
import { PLUGIN_SCHEME } from './plugins/ui/assets'
import { installPluginUiRpc } from './plugins/ui/host'
import { ipcMain } from './app-ipc'
import startStorageWorker from './storage.worker?nodeWorker'
import startRecoveryVerifier from './recovery-verify.worker?nodeWorker'
import { verifyInAWorker } from './database/sqlite/evidence/copy-check'
import { createSqliteRecoveryEvidence } from './database/sqlite/evidence/recovery'
import { StorageService } from './storage/service'
import { startEventRetention } from './database/sqlite/lifecycle/retention-service'
import { workspaceCompaction } from './database/sqlite/lifecycle/compaction-service'
import { clearHttpCache, httpCacheFolder } from './storage/cache'
import { registerStorageIpc } from './storage/ipc'
import { StorageFailure } from './storage/engine'
import { registerVoiceIpc } from './voice/ipc'
import { VoiceService } from './voice/service'
import { runVoiceHelper } from './voice/engine'
import { backupsDir, databaseFile, recoveryDir, SIDECARS } from './recovery/layout'
import { profileSkillAccess, SharedSkillDiscovery } from './skills/shared-discovery'
import { convertSharedSkills } from './skills/shared-conversion'
import { SharedSkillLibrary } from './skills/shared-library'
import { providerProcessesAreInFlight } from './runtime/live-hosts'
import { RECOVERY_RETENTION_CHANNELS } from '../shared/recovery-retention'
import type { ListingAnswer } from '../shared/listing-published'
import {
  prune,
  recordSuccessfulStart,
  retainedCopyInfo,
  deleteRetainedCopy,
} from './recovery/checkpoint'
import { TranscriptRetentionHost, transcriptStartupWasInterrupted } from './transcript-retention'
import {
  TRANSCRIPT_RETENTION_CHANNELS,
  isTranscriptRetention,
} from '../shared/transcript-retention'
import { ATTENTION_SIGNALS_CHANNEL, isAttentionSignal } from '../shared/attention-signals'
import { AttentionSignals } from './attention-signals'
import { attentionOverlay } from './attention-overlay'
import { installAppNavigation } from './app-navigation'
import { makeWorkerPieceFolder, WORKER_OUTPUT_DIRNAME } from './worker-piece-folder'
import { stopOrphanedCommands, stopWorkerCommands } from './command-cleanup'
import { keptShippedSkills, prepareBuiltInSkills } from './skills/prepare-built-in-skills'
import { factoryTextOf, readTextPack } from './skills/text-pack'
import {
  appLogFile,
  createDatabaseWriteLog,
  debugIsOn,
  logInfo,
  logWarn,
  openLog,
  readDebugChoice,
  saveDebugChoice,
  serviceLogFile,
  setDebug,
} from './logging/log'
import { LOGGING_CHANNELS } from '../shared/logging'
import { broadcastRuntime } from './runtime/window-broadcast'
import { changeNotices } from './runtime/change-notices'
import { execFile, spawn } from 'node:child_process'
import { existsSync, writeSync } from 'node:fs'
import { inspect } from 'node:util'
import { join } from 'node:path'
import { totalmem } from 'node:os'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain as pluginIpcMain,
  Menu,
  nativeImage,
  powerMonitor,
  protocol,
  session,
  shell,
} from 'electron'
import type { NativeImage, OpenDialogOptions, WebContents } from 'electron'
import { providerRecord, SUPPORTED_PROVIDERS, appInfoSchema, type AppInfo } from '@brobot2/shared'
import { withDeadline } from '@brobot2/runtime'
import type { ChosenAttachment, ChosenCwd, DroppedPathVerdict } from '../shared/runtime-ipc'
import {
  APP_CLOSING_CHANNEL,
  BUNDLE_SUFFIX,
  NO_IMAGE_ON_CLIPBOARD,
  PROVIDERS_CHANGED_CHANNEL,
  RUNTIME_CHANGED_CHANNEL,
  RUNTIME_STATES_CHANNEL,
} from '../shared/runtime-ipc'
import { buildBranches, buildIdentity, shownVersion } from './build-identity'
import { LIMITS_DISPLAY_CHANGED_CHANNEL } from '../shared/limits-display'
import { LimitsReaderLifetime } from './db/limits-reader-lifetime'
import { limitsWriterSampler } from './db/fresh-limits-snapshot'
import { windowWriterSampler } from './database/sqlite/lifecycle/window-writer-stamp'
import { startLimitsReader } from './db/start-limits-reader'
import { startWindowReader } from './db/start-window-reader'
import { startFilesLibrary } from './db/start-files-library'
import { FilesLibraryWindows } from './db/files-library-windows'
import { TeamProfileGraphWindows } from './db/team-profile-graph-windows'
import { startTeamProfileGraph } from './db/start-team-profile-graph'
import { startWorkSearch } from './db/start-work-search'
import { startPastWorkSearch } from './db/start-past-work-search'
import { createAppLifetime } from './app-lifetime'
import { armLastResortExit } from './last-resort-exit'
import { runAsSoleInstance } from './single-instance'
import {
  KEPT_OUT_OF_SIGHT,
  keepOutOfSight,
  launchPresentation,
  otherDataFolder,
  PERSONS_TITLE,
  windowTitleFor,
} from './launch-presentation'
import { publishWorkspacePresence, type HostGateVerdict } from './one-host-gate'
import {
  AGENTS_LINE_LAG_MS,
  AGENTS_MEMORY_STEP_BYTES,
  agentsMemoryFloorFor,
  startMemoryWatch,
  theAgentsDetail,
  theAgentsHeadline,
  whatItsAgentsHoldApart,
  whatTheAppItselfHolds,
} from './memory-watch'
import { logWhenThePageStopsAnswering } from './page-answers'
import { aPageReceipt, pageHeardSays, type PageReceipt } from './runtime/page-performance'
import {
  MainThreadWork,
  startStallWatch,
  startWatchHealth,
  timedMethods,
  WhatTheAppWasDoing,
} from './stall-watch'
import {
  PS_ARGS,
  PS_MAX_BUFFER_BYTES,
  PS_READ_DEADLINE_MS,
  PS_TIMEOUT_MS,
  createSpawnedReader,
  psArgsFor,
  residentSizesIn,
  totalBytes,
} from './process-tree'
import type { AppDatabase } from './db/connection'
import { listProviderConnections, resolveProviderConnection } from './connections/records'
import { newProviderSessionId } from './db/ids'
import { discoverSessionsIn } from './adopt/discover-sessions'
import {
  indexedHomeDescriptions,
  discoverUserHomeSessions,
  userProviderHomePath,
} from './adopt/user-homes'
import { aProtectedPlace, thePlacesOnThisComputer } from './protected-places'
import { workspaceListFile } from './workspaces'
import { samePath } from './same-folder'
import {
  carefulWorkspaceName,
  startDockLabel,
  startingColourFromList,
  type DockLabelHost,
} from './dock-label'
import { DOCK_LABEL_CHANNELS, isDockLabelChange } from '../shared/dock-label'
import { nativeTranscriptPath } from './archive/native-file'
import { createMemoryAmendmentObserver, createSessionStore } from './db/session-store'
import { committedChangesOf } from './database/sqlite/lifecycle/committed-changes'
import { NewerDatabaseError, UnreadableDatabaseError } from './db/newer-database'
import type { RecoveryService, StartupVerdict } from '../shared/recovery'
import {
  createRecoveryService,
  createRecoveryServiceForTests,
  faultsFromSwitch,
  KEEP_RECOVERY_WINDOW_SWITCH,
  RECOVERY_FAULT_SWITCH,
  keepsTheRecoveryWindow,
  whyItDidNotStart,
  type CoordinatorDeps,
  type WorkingOn,
} from './recovery/coordinator'
import { buildLineage, createHistoryReader, type BuildMigration } from './database'
import {
  CLOSED_WHILE_CHECKING,
  FAIL_LINE,
  OPENED_FOR_RECOVERY_LINE,
  OPENED_NORMALLY_LINE,
  READY_LINE,
} from './recovery/log-lines'
import { createRecoveryCalls, type RecoveryCalls } from './recovery/window-calls'
import { openRecoveryWindow, registerRecoveryIpc, tellTheWindow } from './recovery-window'
import { aCommandsKind, registerRuntimeIpc, webContentsSink } from './runtime/ipc'
import { sinkOwnerId } from './runtime/window-caller'
import { DEFAULT_SILENCE_WINDOW_MS } from './runtime/liveness'
import { readProviderConfig } from './runtime/provider-config'
import {
  listProfileIds,
  listProviderHomes,
  deriveProviderHome,
  homePathsForProvider,
  providerHomesRoot,
  savedMethodsFolder,
} from './connections/homes'
import {
  createProviderModules,
  desktopProviderInputs,
  providerAuthFromModules,
  providerVersionsFromModules,
  providerProgramPathsFromModules,
} from './providers'
import { readSavedMethods, savedMethodsUseOf } from './saved-methods'
import { createSavedMethodService } from './saved-method-service'
import { createMethodChangeStore } from './db/method-changes'
import {
  createMemoryService,
  stageKnowledgeFile,
  sweepKnowledgeStages,
} from './runtime/agent-memory'
import { ApiKeys, askTheProvider } from './runtime/api-keys'
import { listProcesses, memoryOf } from './runtime/process-listing'
import { scheduleAttemptsIn } from './schedule-attempts-file'
import { readProfileExecutionIn, writeProfileExecution } from './profile-execution-file'
import { turnsTheAppCutIn } from './turns-the-app-cut-file'
import { providerAccountsFile, readKeptAccounts, writeKeptAccounts } from './provider-accounts-file'
import { readKeptRules, removeKeptRule, type WhereRulesAreKept } from './kept-rules'
import { startSettingsLocator } from './providers'
import { settingsLocations } from './settings-locations'
import { snapshotFor } from './provider-snapshots'
import { ASSET_SCHEME_PRIVILEGES, installAssetProtocol } from './asset-protocol'
import { THEME_SCHEME_PRIVILEGES, installThemeProtocol } from './themes/asset-protocol'
import {
  DEFAULT_THEME_BACKGROUND,
  BUILT_IN_THEME_IDS,
  HIDDEN_BASE_THEME_IDS,
  themeDefaultsFor,
} from './themes/defaults'
import { registerThemeIpc } from './themes/ipc'
import { themePictureSampler } from './themes/picture-samples'
import { themeRoots } from './themes/state'
import { ThemeStore } from './themes/store'
import { themeProblem } from './themes/words'
import { THEMES_CHANNELS } from '../shared/theme-library'
import { installCspHeaders, rendererCsp } from '../shared/content-security-policy'
import { RuntimeHost, type RuntimeHostDeps } from './runtime/runtime-host'
import {
  closeRuntimeHostReaders,
  closeStartupPlugins,
  HostInitializationCleanupFailed,
  type RuntimeHostReaders,
} from './runtime/host-initialization'
import { appMenuTemplate } from './app-menu'
import { nativeTitleBarOptions, updateNativeTitleBar } from './native-title-bar'
import { checkSessionCwd, resolveSessionCwd } from './runtime/scratch-cwd'
import { captionHandedPaths, classifyDroppedPaths, classifyHandedPath } from './runtime/handed-path'
import {
  pastePicture,
  pastedImagesRoot,
  sweepPastedImages,
  tooManyPixels,
} from './runtime/pasted-image'
import {
  createDraftWriter,
  keepDraftedPastes,
  savedDraftsBook,
  type DraftWriter,
} from './drafts-file'
import { restoreSavedDrafts } from './saved-drafts'
import { LAST_DRAFT_SAVE_CHANNEL } from '../shared/saved-drafts'
import { keepTheSystemZone, readTheSystemZoneNow } from './system-zone'
import { LOCAL_ZONE_MOVED_CHANNEL, readLocalTimeFrom, type LocalZone } from '../shared/local-time'
import { resourcesRoot } from './resources/resources'
import { readSessionInstructions } from './runtime/instructions'
import { profileBundleSpans, thisConversationSpans } from './runtime/factory-text'
import { toolsToldInTextFor } from './runtime/agent-tools'
import { publishProfileBundle } from './runtime/profile-bundle'
import { brobotWorkspace, ensureWorkspace, workspaceOwnFilesIn } from './runtime/workspace'
import {
  installNavigationGuard,
  installSessionRelease,
  type AppDocument,
} from './window-navigation'
import { startUpdates } from './updates-in-the-app'
import { startWorkspaces } from './workspaces-in-the-app'
import { takeUpdateWorkspaces, updateSettingsOf, updateWorkspacesToReopen } from './update-settings'
import { startProviderSnapshots } from './provider-snapshots'
import { signInChangesIn } from './sign-in-changes'
import { archivedConversationsIn } from './archived-file'
import {
  defaultDataFolder,
  nameTheAppToWindows,
  pinTheDataFolder,
  workspaceStartup,
  workspaceOf,
} from './data-folder'
import { WorkspaceUnavailable } from './workspace-startup'
import { nodeFs as recoveryFiles } from './recovery/files'
import { prepareCheckpointReplacement, captureAfterCompaction } from './recovery/replace-checkpoint'

const updateReopenAtLaunch =
  app.isPackaged && !app.commandLine.hasSwitch('brobot-hidden')
    ? updateWorkspacesToReopen(
        updateSettingsOf({
          appData: app.getPath('appData'),
          userData: app.getPath('userData'),
          hidden: false,
        }).file,
        process.execPath,
        app.getVersion(),
      )
    : null

try {
  pinTheDataFolder(app, updateReopenAtLaunch?.folders[0])
  workspaceStartup(app)?.assertDatabase()
} catch (error) {
  try {
    const message = workspaceLaunchMessage(error)
    if (app.commandLine.hasSwitch('brobot-hidden')) console.error(message)
    else dialog.showErrorBox('BroCrew', message)
  } finally {
    app.exit(1)
  }
}
nameTheAppToWindows(app)

const STDERR_FD = 2

protocol.registerSchemesAsPrivileged([
  ASSET_SCHEME_PRIVILEGES,
  THEME_SCHEME_PRIVILEGES,
  PLUGIN_SCHEME,
])

const spawnedReader = createSpawnedReader({
  now: () => Date.now(),
  rootPid: process.pid,
  chromiumPids: () => new Set(app.getAppMetrics().map((metric) => metric.pid)),
  read: (done) =>
    void execFile(
      'ps',
      [...PS_ARGS],
      {
        encoding: 'utf8',
        timeout: PS_TIMEOUT_MS,
        maxBuffer: PS_MAX_BUFFER_BYTES,
        killSignal: 'SIGKILL',
      },
      (error, stdout) => done(error, stdout),
    ),
})

let db: AppDatabase | null = null
let startFailed = false

let recoveryService: RecoveryService | null = null
let theDataOpened = false
let recoveryCalls: RecoveryCalls | null = null
let recoveryWindow: BrowserWindow | null = null
let workingOnNow: WorkingOn | null = null
let workingTimer: ReturnType<typeof setTimeout> | null = null
let workingShown: WorkingOn | null = null
let checkingTheData = false
let closedWhileCheckingSaid = false
let saidItDidNotStart = false
let saidOpenedForRecovery = false
let stoppingTheStart: Promise<void> | null = null
const recoveryCopyVerifier = verifyInAWorker((request) =>
  startRecoveryVerifier({
    workerData: request,
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
  }),
)
const recoveryWork = new Set<Promise<unknown>>()
const recoveryCaptureAbort = new AbortController()
const launchCompaction = workspaceCompaction((maintenance) =>
  startStorageWorker({
    workerData: { maintenance },
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
  }),
)
const recoveryCopyHasher = verifyInAWorker((request) =>
  startRecoveryVerifier({
    workerData: { ...request, hashOnly: true },
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
  }),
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
    const historyClose = recoveryCalls?.close() ?? Promise.resolve()
    const recoveryDrain = (async () => {
      await Promise.all([
        launchCompaction.stop(),
        recoveryCopyHasher.stop(),
        recoveryCopyVerifier.stop(),
      ])
      await Promise.allSettled([...recoveryWork])
    })()
    const [drained, closed] = await Promise.allSettled([recoveryDrain, historyClose])
    if (drained.status === 'rejected') throw drained.reason
    if (closed.status === 'rejected') throw closed.reason
  })()
  return stoppingRecoveryWork
}

let keepTheRecoveryWindowHidden: boolean | null = null
let theOneAppAnswer: HostGateVerdict = 'unknown'
let thisBuildsMigrations: readonly BuildMigration[] | null = null

/**
 * Provider sessions live in the main process. Create the host after `ready` for `userData`;
 * tear it down before quit so no provider child outlives the window.
 */
let host: RuntimeHost | null = null
let startingRuntimeHost: Promise<RuntimeHost> | undefined
let stopRuntimeHostServices: (() => Promise<void>) | undefined
let hostInitializationCleanupFailure: HostInitializationCleanupFailed | undefined
const pluginSupervisor = new PluginSupervisorAttachment()
let updates: ReturnType<typeof startUpdates> | null = null
let transcriptRetention: TranscriptRetentionHost | undefined
let eventRetention: EventRetention | undefined
let workspaceDatabase: Awaited<ReturnType<typeof composeSqliteHostDatabase>> | undefined
let firstListAcceptedAt: number | undefined
let recoveryMaintenance: Promise<unknown> = Promise.resolve()
let recoveryStartSucceeded = false
let recoveryStartRecorded: Promise<void> | undefined
function withRecoveryCopies<T>(work: () => Promise<T>): Promise<T> {
  const next = recoveryMaintenance.then(work)
  recoveryMaintenance = next.catch(() => undefined)
  return next
}

let signalFirstWindowLoad!: () => void
const firstWindowLoad = new Promise<void>((resolve) => {
  signalFirstWindowLoad = resolve
})
let themes: ThemeStore | null = null
let stopThemeIpc: (() => void) | undefined
let stopProviderSetup: (() => Promise<void>) | undefined
const appSetupWindows = new WeakSet<WebContents>()
let stopStorageIpc: (() => void) | undefined
let stopVoiceIpc: (() => void) | undefined
const storageAppWindows = new WeakSet<WebContents>()
let dockLabel: Promise<DockLabelHost> | undefined

let soleAtThisLaunch = false

let recordedConversation: ((sessionId: string) => boolean) | null = null

let draftWriter: DraftWriter | null = null

const draftReaders = new Set<number>()

async function theLastDraftSaves(): Promise<void> {
  const writer = draftWriter
  if (writer === null) return
  const windows = BrowserWindow.getAllWindows().filter(
    (window) =>
      !window.isDestroyed() &&
      !window.webContents.isDestroyed() &&
      draftReaders.has(window.webContents.id),
  )
  writer.expectQuitSaves(windows.length)
  for (const window of windows) {
    try {
      window.webContents.send(LAST_DRAFT_SAVE_CHANNEL)
    } catch {
      // A window already on its way out has handed over what it had, on `pagehide`.
    }
  }
  const outcome = await writer.quitSaves()
  if (outcome === 'failed') throw new Error('the last unsent drafts could not be written to disk')
}

function resolveMigrationsFolder(): string {
  const candidates = [
    join(__dirname, 'migrations'),
    join(app.getAppPath(), 'out/main/migrations'),
    join(app.getAppPath(), 'src/main/db/migrations'),
  ]
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'meta', '_journal.json'))) return candidate
  }
  throw new Error(`Could not locate Drizzle migrations. Looked in:\n  ${candidates.join('\n  ')}`)
}

function initDatabase(): AppDatabase {
  const existing = workspaceStartup(app)
  existing?.assertDatabase()
  const dbPath = join(app.getPath('userData'), 'brobot2.sqlite')
  const migrationsFolder = resolveMigrationsFolder()
  const database = prepareSqliteWorkspace(
    {
      file: dbPath,
      folder: app.getPath('userData'),
      migrationsFolder,
      build: theBuildsMigrations(),
      existing,
    },
    {
      beginMigration: () => pluginStartupTrace.begin('database-migration', 'startup'),
      timeMigration: (run) => mainThreadWork.timed('database migrations before the window', run),
    },
  )
  db = database
  recoveryStartRecorded = withRecoveryCopies(() =>
    recordSuccessfulStart(app.getPath('userData'), theBuildsMigrations(), {
      ownership: theOneAppAnswer,
      currentAppVersion: app.getVersion(),
    }),
  )
  void recoveryStartRecorded.catch((error) =>
    console.warn('BroCrew could not record its successful start:', error),
  )
  if (presentation.hidden) sayAtOnce(OPENED_NORMALLY_LINE)
  return database
}

function theBuildsMigrations(): readonly BuildMigration[] {
  if (thisBuildsMigrations === null) {
    throw new Error("the start-up check never read this build's migrations")
  }
  return thisBuildsMigrations
}

function migrationsAppliedOrNull(): number | null {
  if (!db) return null
  try {
    const row = db.prepare('SELECT count(*) AS c FROM __drizzle_migrations').get() as
      { c: number } | undefined
    return row?.c ?? null
  } catch {
    return null
  }
}

async function readAppInfo(): Promise<AppInfo> {
  const opened = workspaceDatabase
  if (opened === undefined) throw new Error('Database not initialised')
  return opened.completions.accept(
    async () => {
      const counts = await opened.facts.counts()
      const dataFolder = otherDataFolder(
        app.getPath('userData'),
        defaultDataFolder(app.getPath('appData')),
      )
      return appInfoSchema.parse({
        name: 'BroCrew',
        windowTitle: windowTitleFor(presentation, dataFolder),
        workspace: workspaceOf(app.getPath('userData'), dataFolder === null),
        version: shownVersion(app.getVersion(), app.isPackaged),
        step: 'Step 0',
        build: { ...buildIdentity(), branches: buildBranches() },
        db: {
          migrationsApplied: counts.migrationsApplied ?? 0,
          providerSessionCount: counts.providerSessionCount,
        },
      })
    },
    () => undefined,
  )
}

function builtInSkillsResources(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'built-in-skills')
    : join(app.getAppPath(), 'resources', 'built-in-skills')
}

const pluginController = productionPluginController()

async function createRuntimeHost(database: AppDatabase): Promise<RuntimeHost> {
  const acquiredReaders: RuntimeHostReaders = {}
  const stopProviderServices = new AbortController()
  let skillsConversion: Promise<void> | undefined
  let closeSharedSkills: (() => void) | undefined
  let readersTransferred = false
  let madeHost: RuntimeHost | undefined
  const stopServices = async () => {
    stopProviderServices.abort()
    if (skillsConversion !== undefined) await Promise.allSettled([skillsConversion])
  }
  stopRuntimeHostServices = stopServices
  try {
    const shippedSkills = keptShippedSkills(builtInSkillsResources())
    const shippedVersion = (): string | null => {
      try {
        return shippedSkills().catalogue.version
      } catch {
        return null
      }
    }
    const userData = app.getPath('userData')
    const sharedSkills = new SharedSkillLibrary(userData)
    const skillsReady = firstWindowLoad.then(() => {
      if (stopProviderServices.signal.aborted) return
      return (skillsConversion = convertSharedSkills(userData, database))
    })
    void skillsReady.catch(() => console.warn('Skills could not be read.'))
    try {
      ensureWorkspace(userData)
    } catch (error) {
      console.warn(
        `the BroCrew workspace could not be prepared: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    keepDraftedPastes(database, userData, Date.now())
    void sweepPastedImages(pastedImagesRoot(userData), Date.now()).catch(() => 0)

    const originalStore = createSessionStore(database, Date.now, mainThreadWork)
    const committed = committedChangesOf(database)
    const writeLog = createDatabaseWriteLog()
    const stopWriteLog = committed.listen((change) => {
      if (!change.resync && change.write) writeLog.record(change.write, change.tables)
    })
    app.once('will-quit', () => {
      stopWriteLog()
      writeLog.stop()
    })
    const store = timedMethods(originalStore, 'store', mainThreadWork, (name, call) =>
      committed.withWriter(name, call),
    )
    const sharedDiscovery = new SharedSkillDiscovery(
      userData,
      skillsReady,
      shippedSkills,
      undefined,
      (profileId) => profileSkillAccess(store, profileId),
    )
    closeSharedSkills = () => sharedDiscovery.close()
    let wallsAheadFailed = false
    const readTheWallsAhead = (): void => {
      if (stopProviderServices.signal.aborted || !database.open) return
      let whole = true
      try {
        whole = store.readAheadProviderWalls(Date.now(), 15)
      } catch (error) {
        if (!wallsAheadFailed)
          console.warn(
            `the provider limits could not be read ahead: ${error instanceof Error ? error.message : String(error)}`,
          )
        wallsAheadFailed = true
      }
      setTimeout(readTheWallsAhead, whole ? 5_000 : 0).unref()
    }
    setTimeout(readTheWallsAhead, 0).unref()
    const ruleFolders = (): string[] => {
      const records = store.recorded()
      return SUPPORTED_PROVIDERS.flatMap((provider) =>
        providerKnowledge[provider].keptRules.projectFolders(records),
      )
    }
    const locations = settingsLocations(locateOffTheMainThread)
    const whereRulesAreKept = (): WhereRulesAreKept => {
      const records = store.recorded()
      return {
        projectFiles: providerRecord((provider) =>
          locations.known(providerKnowledge[provider].keptRules.projectFolders(records)),
        ),
        homes: listProviderHomes(userData).map((home) => ({
          provider: home.provider,
          path: home.path,
        })),
        personsOwn: SUPPORTED_PROVIDERS.map((provider) => userProviderHomePath(provider)),
      }
    }
    const apiKeys = new ApiKeys(userData, Date.now, store)
    app.once('will-quit', () => stopProviderServices.abort())
    recordedConversation = (sessionId) => db === null || store.recordedOne(sessionId) !== null
    const retention = (transcriptRetention ??= new TranscriptRetentionHost(
      userData,
      providerProcessesAreInFlight,
      Date.now,
      transcriptStartupWasInterrupted(store),
    ))
    setImmediate(() => retention.start())
    let knowledgeChanged: (slug: string) => void = () => {}
    const methodKnowledge = await createSavedMethodService({
      homesRoot: providerHomesRoot(userData),
      folderOf: (slug) => savedMethodsFolder(userData, slug),
      identities: () => store.agentIdentities(),
      changes: createMethodChangeStore(database, Date.now),
      now: Date.now,
      stage: stageKnowledgeFile,
      sweep: sweepKnowledgeStages,
      changed: (slug) => knowledgeChanged(slug),
    })
    const providerHomePaths: Pick<RuntimeHostDeps, 'providerHomePath'> = {
      providerHomePath: (provider, profileId) =>
        deriveProviderHome(userData, { profileId, provider }),
    }
    const memoryKnowledge = (acquiredReaders.memoryKnowledge = await createMemoryService({
      store,
      inputsOf: (slug) => ({
        profileId: slug,
        homesRoot: providerHomesRoot(userData),
        homeOf: (provider) => providerHomePaths.providerHomePath(provider, slug),
      }),
      now: Date.now,
      reconcile: createMemoryAmendmentObserver(database, Date.now).reconcile,
      changed: (slug) => knowledgeChanged(slug),
    }))
    const providerModules = createProviderModules(
      (provider) => homePathsForProvider(userData, provider),
      desktopProviderInputs({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        platform: process.platform,
        arch: process.arch,
        managedRoot: providerHomesRoot(userData),
        signal: stopProviderServices.signal,
        commandLine: app.commandLine,
        keys: {
          read: (provider) => apiKeys.read(provider),
          current: (provider) => apiKeys.current(provider),
          status: (provider) => apiKeys.status(provider),
        },
      }),
      (provider) => ({
        list: () => listProviderConnections(database, provider, apiKeys.status(provider).set),
        resolve: (connectionId) =>
          resolveProviderConnection(database, {
            provider,
            connectionId,
            keySaved: apiKeys.status(provider).set,
          }),
      }),
    )
    const providerAuth = providerAuthFromModules(providerModules)
    const databaseModule = composeSqliteHostDatabase(
      database,
      store,
      userData,
      Date.now,
      {
        startEventRetention: () => {
          return startEventRetention(
            database,
            () =>
              startStorageWorker({
                workerData: {
                  maintenance: { kind: 'trim', file: databaseFile(app.getPath('userData')) },
                },
                resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
              }),
            async (result) => {
              if (result.removed > 0) console.info('BroCrew trimmed old event history:', result)
            },
            (error) => console.warn('BroCrew could not trim old event history:', error),
          )
        },
        drainReaders: async () => {
          const started = await startingThisHost
          await started.closeAll()
        },
      },
      newProviderSessionId,
    )
    recoveryCaptureAbort.signal.throwIfAborted()
    const runtimeDeps: RuntimeHostDeps = {
      plugins: pluginController,
      pluginAttachments: {
        agent: (occupied) =>
          new WorkspacePluginAttachments(
            pluginSupervisor,
            pluginWorkspaceIdentity(app.getPath('userData')),
          ).agent(occupied),
      },
      skillImports: (from, to) => sharedSkills.recentImports(from, to),
      sharedSkillsRoot: () => sharedDiscovery.root(),
      prepareSharedSkills: () => sharedDiscovery.prepareLaunch(),
      beforeSkillDiscovery: () => sharedDiscovery.library.beforeOffer(),
      closeSharedSkills: () => sharedDiscovery.close(),
      skillsForAPerson: sharedDiscovery.window,
      savedMethods: methodKnowledge,
      memoryKnowledge,
      afterFirstWindowLoad: firstWindowLoad,
      deferStartupUntilListPaint: true,
      transcriptsCleared: (from, to) =>
        transcriptRetention?.recent(from, to) ?? Promise.resolve([]),
      workSearchReader: (acquiredReaders.workSearchReader = startWorkSearch(database.name)),
      pastWorkSearchReader: (acquiredReaders.pastWorkSearchReader = startPastWorkSearch()),
      windowReader: (acquiredReaders.windowReader = startWindowReader(database.name)),
      filesLibraries: (acquiredReaders.filesLibraries = new FilesLibraryWindows(() =>
        startFilesLibrary(database.name),
      )),
      filesLibraryRevision: () => {
        if (store.canReadFreshSnapshot?.() !== true) return null
        const stamp = database
          .prepare(
            'SELECT total_changes() AS writes, data_version AS version FROM pragma_data_version',
          )
          .get()
        return JSON.stringify(stamp)
      },
      teamProfileGraphs: (acquiredReaders.teamProfileGraphs = new TeamProfileGraphWindows(
        (admission, failure) => startTeamProfileGraph(database.name, admission, failure),
      )),
      teamProfileGraphRevision: () => {
        if (store.canReadFreshSnapshot?.() !== true) return null
        return JSON.stringify(
          database
            .prepare(
              'SELECT total_changes() AS writes, data_version AS version FROM pragma_data_version',
            )
            .get(),
        )
      },
      themes: themes ?? undefined,
      mainThreadWork,
      store,
      databaseCompletions: databaseModule.completions,
      work: databaseModule.work,
      notes: databaseModule.notes,
      catalogue: databaseModule.catalogue,
      sessionModels: databaseModule.sessionModels,
      sessionAdoption: databaseModule.sessionAdoption,
      attachments: databaseModule.attachments,
      ledger: databaseModule.ledger,
      historyPages: databaseModule.historyPages,
      digest: databaseModule.digest,
      limitsWriterStamp: limitsWriterSampler(
        database,
        () => store.canReadFreshSnapshot?.() === true,
      ),
      windowWriterStamp: windowWriterSampler(
        database,
        () => store.canReadFreshSnapshot?.() === true,
      ),
      limitsReader: (acquiredReaders.limitsReader = new LimitsReaderLifetime(
        database.name,
        startLimitsReader,
        (message) =>
          broadcastRuntime(
            () => BrowserWindow.getAllWindows(),
            LIMITS_DISPLAY_CHANGED_CHANNEL,
            message,
            (error) =>
              console.error('BroCrew could not tell a window its limits reading changed:', error),
            mainThreadWork,
            'window provider broadcast',
          ),
      )),
      signInChanges: signInChangesIn(database),
      archived: archivedConversationsIn(database),
      protectedPlaceOf: (folder) => {
        const places = thePlacesOnThisComputer({
          userData,
          providerHomesRoot: providerHomesRoot(userData),
          workspaceList: workspaceListFile({
            appData: app.getPath('appData'),
            userData,
            hidden: presentation.hidden,
            packaged: app.isPackaged,
          }),
          workspaceOf: brobotWorkspace,
        })
        return aProtectedPlace(folder, places)
      },
      createRuntime: (provider) => providerModules[provider].createRuntime(),
      prepareProviderLaunch: (provider, profileId, connection) => {
        transcriptRetention?.beforeLaunch()
        return providerModules[provider].prepareLaunch(profileId, connection)
      },
      connectionFor: (provider, connectionId) => {
        const connections = providerModules[provider].connections
        if (!connections) throw new Error('Provider connection services were not bound')
        return databaseModule.workspace.connections.resolve({
          provider,
          connectionId,
          keySaved: apiKeys.status(provider).set,
        })
      },
      listConnections: () =>
        Object.values(providerModules).flatMap((module) => module.connections?.list() ?? []),
      beforeProviderLaunch: async () => {
        transcriptRetention?.beforeLaunch()
      },
      prepareProviderHome: async (provider, profileId) => {
        transcriptRetention?.beforeLaunch()
        return providerModules[provider].home.prepare(profileId)
      },
      prepareBuiltInSkills: ({ pack, ...input }) =>
        prepareBuiltInSkills({
          ...input,
          managedRoot: providerHomesRoot(userData),
          shipped: shippedSkills,
          ...(pack?.kind === 'read' ? { skills: pack.pack.skills } : {}),
        }),
      readTextPack: () => readTextPack(process.env, app.isPackaged, shippedVersion),
      recordStartAttempt: (line) => logInfo('launch', line.stage, { ...line }),
      ...providerHomePaths,
      listProfiles: (provider) => listProfileIds(userData, provider),
      providerAuth,
      apiKeys,
      loginRenewal: providerAuth.loginRenewal,
      programFound: providerProgramPathsFromModules(providerModules),
      askTheProvider: (provider, key) => askTheProvider(provider, key),
      providerVersions: providerVersionsFromModules(providerModules),
      keptRules: async () => {
        const folders = ruleFolders()
        await locations.refresh(folders)
        const unfound = locations.unfound(folders).length
        if (unfound > 0) {
          throw new Error(
            `where ${String(unfound)} folders keep their rules could not be found just now`,
          )
        }
        return readKeptRules(whereRulesAreKept())
      },
      removeKeptRule: (input) => removeKeptRule(whereRulesAreKept(), input),
      listProcesses,
      usageKept: databaseModule.workspace.usageKept,
      profileExecution: {
        read: () => readProfileExecutionIn(database, userData),
        write: (kept) => writeProfileExecution(database, kept),
        owned: soleAtThisLaunch,
      },
      scheduleAttempts: scheduleAttemptsIn(database),
      turnsTheAppCut: turnsTheAppCutIn(database),
      accountsKept: {
        read: () => readKeptAccounts(providerAccountsFile(userData)),
        write: (accounts) => writeKeptAccounts(providerAccountsFile(userData), accounts),
      },
      providersMoved: (message) =>
        broadcastRuntime(
          () => BrowserWindow.getAllWindows(),
          PROVIDERS_CHANGED_CHANNEL,
          message,
          (error) => console.error('BroCrew could not tell a window a provider fact moved:', error),
          mainThreadWork,
          'window provider broadcast',
        ),
      openExternal: (url) => shell.openExternal(url),
      revealPath: (path) => shell.showItemInFolder(path),
      openPath: (path) => shell.openPath(path),
      providerHomesRoot: () => providerHomesRoot(userData),
      resourcesRoot: () => resourcesRoot(userData),
      makeWorkerPieceFolder: (piece) => makeWorkerPieceFolder(userData, piece),
      stopWorkerCommands: (cwd, occupied) => stopWorkerCommands(userData, cwd, occupied),
      whichBuild: () => ({ ...buildIdentity(), schema: migrationsAppliedOrNull() }),
      providerSnapshot: (provider, model) => snapshotFor(provider, model),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      readInstructions: (provider, cwd, providerHome, context, launchPack) => {
        const pack = launchPack ?? readTextPack(process.env, app.isPackaged, shippedVersion)
        const savedMethods =
          context.profileSlug === null
            ? undefined
            : readSavedMethods(savedMethodsFolder(userData, context.profileSlug), Date.now())
        const launchContext = savedMethods === undefined ? context : { ...context, savedMethods }
        const composed = profileBundleSpans(
          pack.kind === 'read' ? { ...context, factoryText: factoryTextOf(pack.pack) } : context,
          provider,
        )
        const bundle = publishProfileBundle(provider, providerHome, composed.text)
        const read = readSessionInstructions({
          provider,
          identity: { profileSlug: context.profileSlug, displayName: context.displayName },
          cwd,
          providerHome,
          bundle,
          bundleComposed: composed,
          thisConversation: thisConversationSpans(
            launchContext,
            toolsToldInTextFor(provider),
            provider,
          ),
          workspaceFile: providerKnowledge[provider].instructions.workspaceFile?.(
            brobotWorkspace(userData),
          ),
          workspaceOwnFiles: workspaceOwnFilesIn(userData),
        })
        return {
          instructions: read.instructions,
          systemHint: read.systemHint ?? undefined,
          ...(read.firstTurnLead === null ? {} : { firstTurnLead: read.firstTurnLead }),
          memoryLoaded: read.memoryLoaded,
          profileFile: read.profileFile,
          ...(savedMethods === undefined ? {} : { savedMethods: savedMethodsUseOf(savedMethods) }),
          ...(pack.kind === 'none'
            ? {}
            : {
                textPack:
                  pack.kind === 'read'
                    ? { folder: pack.pack.folder, refused: null }
                    : { folder: pack.folder, refused: pack.refusal },
              }),
          context,
        }
      },
      exportDirectory: () => join(userData, 'exports'),
      newSessionId: newProviderSessionId,
      nativeTranscriptPath,
      userHomeSessions: () => discoverUserHomeSessions(),
      indexedDescriptions: () => indexedHomeDescriptions(),
      discoverSessions: async () => {
        const parts = []
        for (const home of listProviderHomes(userData)) {
          parts.push(await discoverSessionsIn(home.provider, home.path, home.profileId))
        }
        return {
          found: parts.flatMap((part) => part.found),
          skipped: parts.flatMap((part) => part.skipped),
        }
      },
      readProviderConfig,
      liveness: { windowMs: readSilenceWindowMs() },
      announce: (change) => windowChangeNotices.announce(change),
      statesMoved: (message) =>
        broadcastRuntime(
          () => BrowserWindow.getAllWindows(),
          RUNTIME_STATES_CHANNEL,
          message,
          (error) => console.error('BroCrew could not tell a window what moved:', error),
          mainThreadWork,
          'window state broadcast',
        ),
      readProcessMemory: (pids: readonly number[]) =>
        process.platform === 'win32'
          ? listProcesses().then((rows) => memoryOf(pids, rows))
          : withDeadline(
              new Promise<ReadonlyMap<number, number>>((resolve, reject) => {
                execFile(
                  'ps',
                  psArgsFor(pids),
                  { encoding: 'utf8', timeout: PS_TIMEOUT_MS, killSignal: 'SIGKILL' },
                  (error, listing) => {
                    const sizes = residentSizesIn(error, listing)
                    if (sizes === null) reject(error)
                    else resolve(sizes)
                  },
                )
              }),
              PS_READ_DEADLINE_MS,
              'the process memory read',
            ),
    }
    recoveryCaptureAbort.signal.throwIfAborted()
    readersTransferred = true
    const startingThisHost = RuntimeHost.create(
      runtimeDeps,
      AbortSignal.any([recoveryCaptureAbort.signal, stopProviderServices.signal]),
    )
    const runtimeHost = (madeHost = await startingThisHost)
    workspaceDatabase = databaseModule
    knowledgeChanged = () => runtimeHost.agentKnowledgeChanged()
    runtimeHost.fillQuestionCopies()
    return runtimeHost
  } catch (cause) {
    await stopServices()
    const cleanup: unknown[] = []
    if (madeHost !== undefined) {
      try {
        await madeHost.closeAll()
      } catch (error) {
        cleanup.push(error)
      }
      try {
        await madeHost.drainArchiveWork()
      } catch (error) {
        cleanup.push(error)
      }
    }
    if (!readersTransferred) {
      try {
        await closeRuntimeHostReaders(acquiredReaders)
      } catch (error) {
        cleanup.push(error)
      }
      try {
        closeSharedSkills?.()
      } catch (error) {
        cleanup.push(error)
      }
    }
    const failure =
      cleanup.length === 0 ? cause : new HostInitializationCleanupFailed(cause, cleanup)
    if (failure instanceof HostInitializationCleanupFailed)
      hostInitializationCleanupFailure = failure
    throw failure
  }
}

function readSilenceWindowMs(): number {
  const raw = Number(process.env['BROBOT_SILENCE_WINDOW_MS'])
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_SILENCE_WINDOW_MS
}

const CHOOSE_CWD_OPTIONS: OpenDialogOptions = {
  title: 'Choose a folder for this conversation',
  buttonLabel: 'Use this folder',
  properties: ['openDirectory', 'createDirectory'],
}

const CHOOSE_BUNDLE_OPTIONS: OpenDialogOptions = {
  title: 'Choose a BroCrew session bundle',
  buttonLabel: 'Restore this conversation',
  filters: [
    { name: 'BroCrew session bundle', extensions: [BUNDLE_SUFFIX.split('.').pop() ?? 'json'] },
  ],
  properties: ['openFile'],
}

const CHOOSE_ATTACHMENT_OPTIONS: OpenDialogOptions = {
  title: 'Choose a file or folder to hand to the agent',
  buttonLabel: 'Attach',
  properties: ['openFile', 'openDirectory'],
}

const CHOOSE_WORKSPACE_OPTIONS: OpenDialogOptions = {
  title: 'Choose a workspace folder',
  buttonLabel: 'Choose',
  properties: ['openDirectory', 'createDirectory'],
}

const presentation = launchPresentation((name) => app.commandLine.hasSwitch(name))

const windowChangeNotices = changeNotices(
  (message) =>
    broadcastRuntime(
      () => BrowserWindow.getAllWindows(),
      RUNTIME_CHANGED_CHANNEL,
      message,
      (error) => console.error('BroCrew could not tell a window that something moved:', error),
      mainThreadWork,
      'window change broadcast',
    ),
  (flush) => setImmediate(flush),
)

const mainThreadWork = new MainThreadWork()

const whatTheAppWasDoing = new WhatTheAppWasDoing(true)

let thePageIsVisible = true

let theScreenIsLocked = false

let lookAtTheWindow: () => void = () => {}

let thePageReceipt: PageReceipt | null = null
let debugChoiceRead: Promise<void> = Promise.resolve()

function intoTheStallLog(line: string): void {
  logWarn('stall', line)
}

if (presentation.hidden) {
  process.on('uncaughtException', (error) => {
    console.error(`${KEPT_OUT_OF_SIGHT} an uncaught exception`, error)
  })
}

async function pick(
  owner: BrowserWindow | null,
  options: OpenDialogOptions,
): Promise<{ canceled: boolean; filePaths: string[] }> {
  if (presentation.hidden) {
    console.info(`${KEPT_OUT_OF_SIGHT} a picker was asked for and answered cancelled`)
    return { canceled: true, filePaths: [] }
  }
  return owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options)
}

function registerIpc(runtimeHost: RuntimeHost, localZone: () => LocalZone | null): void {
  stopProviderSetup = registerProviderSetup(
    ipcMain,
    providerSetupServices({
      platform: process.platform,
      systemRoot: process.env.SystemRoot,
      ...setupProcesses(process.platform, process.env.SystemRoot),
    }),
    (event) =>
      !event.sender.isDestroyed() &&
      appSetupWindows.has(event.sender) &&
      event.senderFrame === event.sender.mainFrame,
    (provider, kind) => runtimeHost.providerSetupCompleted(provider, kind),
  )
  const storageData = app.getPath('userData')
  let storagePlugins: string | null = null
  try {
    storagePlugins = pluginSupervisorRoot({
      appData: app.getPath('appData'),
      workspaceRoot: storageData,
      hidden: presentation.hidden,
      scratchRoot: app.commandLine.getSwitchValue('plugin-global-root'),
    })
  } catch {
    // An unavailable plugin root remains unavailable in Storage too.
  }
  const loggingState = async () => {
    await debugChoiceRead
    return {
      debug: debugIsOn(),
      path: appLogFile(storageData),
      servicePath: storagePlugins ? serviceLogFile(storagePlugins) : null,
    }
  }
  ipcMain.handle(LOGGING_CHANNELS.get, loggingState)
  ipcMain.handle(LOGGING_CHANNELS.setDebug, async (_event, debug: unknown) => {
    if (typeof debug !== 'boolean') throw new Error('Invalid debug choice.')
    await saveDebugChoice(storageData, debug)
    setDebug(debug)
    return loggingState()
  })
  const storage = new StorageService(
    {
      data: storageData,
      workspace: brobotWorkspace(storageData),
      providers: providerHomesRoot(storageData),
      output: join(storageData, WORKER_OUTPUT_DIRNAME),
      database: [
        databaseFile(storageData),
        ...SIDECARS.map((suffix) => databaseFile(storageData) + suffix),
      ],
      backups: [backupsDir(storageData), recoveryDir(storageData)],
      recovery: recoveryDir(storageData),
      plugins: storagePlugins,
      sharedPlugins:
        !presentation.hidden && storagePlugins
          ? join(app.getPath('appData'), '@brobot2', 'shared')
          : null,
      cache: httpCacheFolder(session.defaultSession.storagePath),
      resources: resourcesRoot(storageData),
    },
    (roots, request) =>
      startStorageWorker({
        workerData: { roots, request },
        resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
      }),
  )
  stopStorageIpc = registerStorageIpc(ipcMain, storage, {
    reveal: (path) => shell.showItemInFolder(path),
    clearCache: () => clearHttpCache(storage, () => session.defaultSession.clearCache()),
    pruneBackups: () =>
      withRecoveryCopies(async () => {
        if (!recoveryStartSucceeded || theOneAppAnswer !== 'sole')
          throw new StorageFailure('unavailable')
        let failed = false
        await prune(app.getPath('userData'), theBuildsMigrations(), {
          ownership: 'sole',
          currentAppVersion: app.getVersion(),
          warn: (line) => {
            failed = true
            console.warn(line)
          },
        })
        if (failed) throw new StorageFailure('unavailable')
      }),
    isAppWindow: (event) =>
      storageAppWindows.has(event.sender) &&
      !event.sender.isDestroyed() &&
      event.senderFrame === event.sender.mainFrame,
  })
  stopVoiceIpc = registerVoiceIpc(
    ipcMain,
    new VoiceService((state) => {
      if (process.platform !== 'darwin') throw new Error('Voice input requires macOS')
      const binary = app.isPackaged
        ? join(process.resourcesPath, '..', 'Helpers', 'brocrew-voice')
        : join(app.getAppPath(), 'resources', 'voice', process.arch, 'brocrew-voice')
      return runVoiceHelper(binary, state)
    }),
    (event) =>
      storageAppWindows.has(event.sender) &&
      !event.sender.isDestroyed() &&
      event.senderFrame === event.sender.mainFrame,
    (url) => shell.openExternal(url),
  )
  installPluginUiRpc(pluginIpcMain)
  registerPluginSettings(
    ipcMain,
    (event) => BrowserWindow.fromWebContents(event.sender),
    pluginController,
  )
  ipcMain.handle(RECOVERY_RETENTION_CHANNELS.read, () =>
    withRecoveryCopies(() =>
      retainedCopyInfo(app.getPath('userData'), theBuildsMigrations(), {
        ownership: theOneAppAnswer,
        currentAppVersion: app.getVersion(),
      }),
    ),
  )
  ipcMain.handle(RECOVERY_RETENTION_CHANNELS.delete, (_event, id: unknown) =>
    withRecoveryCopies(async () => {
      if (
        !recoveryStartSucceeded ||
        typeof id !== 'string' ||
        !(await deleteRetainedCopy(app.getPath('userData'), theBuildsMigrations(), id, {
          ownership: theOneAppAnswer,
          currentAppVersion: app.getVersion(),
        }))
      )
        throw new Error('The recovery copy could not be deleted.')
    }),
  )
  ipcMain.handle(TRANSCRIPT_RETENTION_CHANNELS.read, () => transcriptRetention!.read())
  ipcMain.handle(TRANSCRIPT_RETENTION_CHANNELS.set, (_event, period: unknown) => {
    if (!isTranscriptRetention(period)) throw new Error('Invalid transcript retention.')
    return transcriptRetention!.set(period)
  })
  ipcMain.handle('app:info', () => readAppInfo())
  const attentionWindows = new WeakMap<BrowserWindow, AttentionSignals>()
  ipcMain.handle(ATTENTION_SIGNALS_CHANNEL, (event, signal: unknown) => {
    if (!isAttentionSignal(signal)) throw new Error('Invalid attention signal.')
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window === null || window.isDestroyed()) return
    let signals = attentionWindows.get(window)
    if (signals === undefined) {
      signals = new AttentionSignals({
        platform: process.platform,
        isFocused: () => window.isFocused(),
        badge: (count) => {
          if (process.platform === 'darwin') app.dock?.setBadge(count === 0 ? '' : String(count))
          else if (process.platform === 'linux') app.setBadgeCount(count)
        },
        bounce: (kind) => app.dock?.bounce(kind),
        cancelBounce: (id) => app.dock?.cancelBounce(id),
        flash: (active) => {
          if (!window.isDestroyed()) window.flashFrame(active)
        },
        overlay: (count) => {
          if (window.isDestroyed()) return
          const png = attentionOverlay(count)
          window.setOverlayIcon(
            png === null ? null : nativeImage.createFromBuffer(png),
            count === 0 ? '' : `${count} item${count === 1 ? '' : 's'} waiting on you`,
          )
        },
      })
      const owned = signals
      window.on('focus', () => owned.focused())
      window.once('closed', () => owned.clear())
      window.webContents.on('render-process-gone', () => owned.reloaded())
      window.webContents.on('did-navigate', () => owned.reloaded())
      attentionWindows.set(window, signals)
    }
    signals.update(signal)
  })
  const database = db
  if (database === null) throw new Error('Database not initialised')
  const writer = createDraftWriter(database)
  draftWriter = writer
  ipcMain.handle('app:saved-drafts', (event) => {
    const reader = event.sender
    if (!draftReaders.has(reader.id)) {
      const forget = (): void => void draftReaders.delete(reader.id)
      reader.once('render-process-gone', forget)
      reader.once('destroyed', forget)
    }
    draftReaders.add(reader.id)
    return restoreSavedDrafts(savedDraftsBook(database), {
      exists: (sessionId) => recordedConversation?.(sessionId) ?? true,
    })
  })
  ipcMain.handle('app:save-drafts', (_event, saved: unknown) => writer.write(saved))
  ipcMain.handle('app:local-zone', () => localZone())
  ipcMain.handle('app:choose-cwd', async (event): Promise<ChosenCwd> => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = await pick(owner, CHOOSE_CWD_OPTIONS)
    const picked = result.canceled ? undefined : result.filePaths[0]
    if (picked === undefined) return null
    const verdict = checkSessionCwd(picked)
    return verdict.ok ? { path: verdict.path } : { path: picked, refusal: verdict.reason }
  })
  ipcMain.handle('app:choose-bundle', async (event): Promise<string | null> => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    const options = {
      ...CHOOSE_BUNDLE_OPTIONS,
      defaultPath: join(app.getPath('userData'), 'exports'),
    }
    const result = await pick(owner, options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(
    'app:choose-attachment',
    async (event, input: { cwd?: string } = {}): Promise<ChosenAttachment> => {
      const owner = BrowserWindow.fromWebContents(event.sender)
      const result = await pick(owner, CHOOSE_ATTACHMENT_OPTIONS)
      const picked = result.canceled ? undefined : result.filePaths[0]
      if (picked === undefined) return null
      const verdict = await classifyHandedPath(picked, input.cwd ?? '')
      return 'refusal' in verdict ? { refusal: verdict.refusal } : { handed: verdict.handed }
    },
  )

  ipcMain.handle(
    'app:classify-attachments',
    async (_event, input: { handed?: HandedPath[]; cwd?: string } = {}): Promise<HandedPath[]> =>
      await captionHandedPaths(Array.isArray(input.handed) ? input.handed : [], input.cwd ?? ''),
  )

  ipcMain.handle(
    'app:hand-dropped-paths',
    async (_event, input: { paths?: unknown; cwd?: string } = {}): Promise<DroppedPathVerdict[]> =>
      await classifyDroppedPaths(Array.isArray(input.paths) ? input.paths : [], input.cwd ?? ''),
  )

  ipcMain.handle(
    'app:paste-image',
    async (_event, input: { cwd?: string } = {}): Promise<DroppedPathVerdict> => {
      const image = clipboard.readImage()
      if (image.isEmpty()) return { refusal: NO_IMAGE_ON_CLIPBOARD }
      const size = image.getSize()
      const refusal = tooManyPixels(size.width, size.height)
      if (refusal !== null) return { refusal }
      const root = pastedImagesRoot(app.getPath('userData'))
      return await pastePicture(root, image.toPNG(), input.cwd ?? '', Date.now())
    },
  )
  thePageReceipt = aPageReceipt({
    closing: () => runtimeHost.closing,
    log: intoTheStallLog,
    visibility: (visible) => {
      thePageIsVisible = visible
      lookAtTheWindow()
    },
  })
  const libraryWindows = new WeakSet<Electron.WebContents>()
  registerRuntimeIpc({
    ipc: {
      handle: (channel, listener) =>
        ipcMain.handle(channel, async (event, ...args) => {
          const kind = aCommandsKind(args[0])
          const finishFirstList =
            kind === 'listConversations' && firstListAcceptedAt === undefined
              ? pluginStartupTrace.begin('first-list', 'startup')
              : undefined
          try {
            const answer = await mainThreadWork.timed(`command ${kind}`, () =>
              listener(event, ...args),
            )
            if (kind === 'listConversations') {
              const refused = 'refused' in (answer as ListingAnswer)
              if (!refused) {
                firstListAcceptedAt ??= performance.now()
                await eventRetention?.firstListAccepted(firstListAcceptedAt)
              }
              finishFirstList?.(refused ? 'refused' : undefined)
            }
            return answer
          } catch (error) {
            finishFirstList?.(error)
            throw error
          }
        }),
    },
    host: runtimeHost,
    sinkFor: (event) => {
      const sink = webContentsSink(event.sender, mainThreadWork)
      if (!libraryWindows.has(event.sender)) {
        libraryWindows.add(event.sender)
        const closeLibrary = () => {
          void runtimeHost.closeFilesLibraryWindow(sink.ownerId)
          void runtimeHost.closeTeamProfileGraphWindow(sink.ownerId)
        }
        event.sender.on('render-process-gone', closeLibrary)
        event.sender.once('destroyed', closeLibrary)
      }
      return sink
    },
    pageReceipt: thePageReceipt,
  })
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1200,
    height: 840,
    ...nativeTitleBarOptions(process.platform, themes?.titleBar()),
    show: false,
    title: 'BroCrew',
    backgroundColor: themes?.background() ?? DEFAULT_THEME_BACKGROUND,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  appSetupWindows.add(window.webContents)
  storageAppWindows.add(window.webContents)
  if (presentation.hidden) keepOutOfSight(window)
  window.webContents.once('did-finish-load', () => signalFirstWindowLoad())
  window.on('ready-to-show', () => {
    if (!presentation.hidden) window.show()
  })
  thePageIsVisible = true
  const sight = (): void => {
    if (window.isDestroyed()) return
    const inUse =
      window.isVisible() &&
      !window.isMinimized() &&
      window.isFocused() &&
      thePageIsVisible &&
      !theScreenIsLocked
    if (inUse) whatTheAppWasDoing.inSight()
    else whatTheAppWasDoing.outOfSight()
  }
  lookAtTheWindow = sight
  window.on('show', sight)
  window.on('hide', sight)
  window.on('minimize', sight)
  window.on('restore', sight)
  window.on('focus', sight)
  window.on('blur', sight)
  window.on('closed', () => whatTheAppWasDoing.outOfSight())
  installAppNavigation(window)
  logWhenThePageStopsAnswering(window, intoTheStallLog)

  const entry = appDocument()
  installNavigationGuard(window.webContents, entry, (url) => void shell.openExternal(url))

  const ownerId = sinkOwnerId(window.webContents)
  const releaseSessions = (): void => {
    void host?.closeSessionsForOwner(ownerId)
  }
  installSessionRelease(window.webContents, releaseSessions)

  if (entry.devServerUrl !== undefined) {
    void window.loadURL(entry.devServerUrl)
  } else {
    void window.loadFile(entry.indexHtml)
  }
}

function appDocument(): AppDocument {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  return {
    indexHtml: join(__dirname, '../renderer/index.html'),
    ...(devServerUrl ? { devServerUrl } : {}),
  }
}

function isDevServer(): boolean {
  return appDocument().devServerUrl !== undefined
}

const SAY_WORKING_AFTER_MS = 2000

function sayAtOnce(line: string): void {
  const bytes = Buffer.from(`${line}\n`, 'utf8')
  try {
    for (let written = 0; written < bytes.length;) {
      written += writeSync(STDERR_FD, bytes, written, bytes.length - written)
    }
  } catch {
    console.error(line)
  }
}

function theRecoveryService(launchOwnership: HostGateVerdict): RecoveryService {
  const existing = workspaceStartup(app)
  existing?.assertDatabase()
  const { commit } = buildIdentity()
  const userData = app.getPath('userData')
  theOneAppAnswer = launchOwnership
  const recoveryFs = existing
    ? { ...recoveryFiles, mkdir: existing.mkdir.bind(existing) }
    : recoveryFiles
  const deps: CoordinatorDeps = {
    database: createSqliteRecoveryEvidence({
      fs: recoveryFs,
      verifyCopy: recoveryCopyVerifier.verify,
    }),
    userData,
    buildMigrationsFolder: resolveMigrationsFolder(),
    appVersion: app.getVersion(),
    build: commit === '' ? null : commit,
    packaged: app.isPackaged,
    ...(existing
      ? {
          requireExistingDatabase: true,
          fs: recoveryFs,
        }
      : {}),
    ownership: () => Promise.resolve(launchOwnership),
    log: sayAtOnce,
    working: (what) => sayWorkingIfItTakesLong(what),
    progress: (done, total) => recoveryCalls?.progress(done, total),
    verifyCopy: recoveryCopyVerifier.verify,
    hashCopy: recoveryCopyHasher.verify,
    signal: recoveryCaptureAbort.signal,
  }
  const asked = app.commandLine.getSwitchValue(RECOVERY_FAULT_SWITCH)
  if (asked === '') return createRecoveryService(deps)
  if (app.isPackaged) {
    console.warn(`BroCrew ignored --${RECOVERY_FAULT_SWITCH}: a packaged build takes no test fault`)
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
  return createRecoveryServiceForTests({ ...rest, migrationsFolder: buildMigrationsFolder, faults })
}

async function theVerdictBeforeTheData(launchOwnership: HostGateVerdict): Promise<StartupVerdict> {
  const service = theRecoveryService(launchOwnership)
  recoveryService = service
  checkingTheData = true
  try {
    const verdict = await withRecoveryWork(() => service.inspect())
    workspaceStartup(app)?.assertDatabase()
    if (verdict.kind === 'open') {
      thisBuildsMigrations = await buildLineage(resolveMigrationsFolder())
    }
    return verdict
  } finally {
    checkingTheData = false
    if (workingTimer !== null) clearTimeout(workingTimer)
    workingTimer = null
    workingOnNow = null
  }
}

async function compactDataBeforeOpen(): Promise<void> {
  const userData = app.getPath('userData')
  const existing = workspaceStartup(app)
  existing?.assertDatabase()
  const { commit } = buildIdentity()
  const recoveryFs = existing
    ? { ...recoveryFiles, mkdir: existing.mkdir.bind(existing) }
    : recoveryFiles
  const options = {
    database: createSqliteRecoveryEvidence({
      fs: recoveryFs,
      verifyCopy: recoveryCopyVerifier.verify,
    }),
    userData,
    ownership: theOneAppAnswer,
    appVersion: app.getVersion(),
    signal: recoveryCaptureAbort.signal,
    ...(existing ? { fs: recoveryFs } : {}),
  }
  checkingTheData = true
  const finishCompaction = pluginStartupTrace.begin('workspace-compaction', 'startup')
  try {
    await withRecoveryWork(() =>
      withRecoveryCopies(() =>
        launchCompaction.run(
          databaseFile(userData),
          (needed) => prepareCheckpointReplacement(options, theBuildsMigrations(), needed),
          () => {
            sayWorkingIfItTakesLong('checkpoint')
            return captureAfterCompaction({
              ...options,
              build: commit === '' ? null : commit,
              verifyCopy: recoveryCopyVerifier.verify,
              hashCopy: recoveryCopyHasher.verify,
              progress: (done, total) => recoveryCalls?.progress(done, total),
            })
          },
          (done, total) => {
            sayWorkingIfItTakesLong('compact')
            recoveryCalls?.progress(done, total)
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
    checkingTheData = false
    if (workingTimer !== null) clearTimeout(workingTimer)
    workingTimer = null
    workingOnNow = null
  }
  existing?.assertDatabase()
}

function sayWorkingIfItTakesLong(what: WorkingOn): void {
  if (recoveryCalls !== null) {
    if (workingShown !== null && workingShown !== what) showRecovery({ kind: 'working', what })
    return
  }
  workingOnNow = what
  if (presentation.hidden || workingTimer !== null) return
  workingTimer = setTimeout(() => {
    workingTimer = null
    if (workingOnNow !== null && recoveryCalls === null) {
      showRecovery({ kind: 'working', what: workingOnNow })
    }
  }, SAY_WORKING_AFTER_MS)
}

function endInRecovery(verdict: StartupVerdict): void {
  if (closedWhileCheckingSaid) return
  if (!saidItDidNotStart) {
    saidItDidNotStart = true
    sayAtOnce(FAIL_LINE)
    sayAtOnce(whyItDidNotStart(verdict))
  }
  theDataOpened = false
  if (presentation.hidden) {
    if (host === null && db === null && !saidOpenedForRecovery) {
      saidOpenedForRecovery = true
      sayAtOnce(OPENED_FOR_RECOVERY_LINE)
    }
    keepTheRecoveryWindowHidden ??= keepsTheRecoveryWindow(
      app.commandLine.hasSwitch(KEEP_RECOVERY_WINDOW_SWITCH),
      app.isPackaged,
      sayAtOnce,
    )
    if (!keepTheRecoveryWindowHidden) {
      startFailed = true
      endTheProcess(1)
      return
    }
  }
  showRecovery(verdict)
  for (const window of BrowserWindow.getAllWindows()) {
    if (window !== recoveryWindow) window.destroy()
  }
}

async function endAFailedStart(error: unknown, ownership: HostGateVerdict): Promise<void> {
  if (closedWhileCheckingSaid) return
  try {
    workspaceStartup(app)?.assertDatabase()
  } catch (refusal) {
    error = refusal
  }
  if (error instanceof WorkspaceUnavailable) {
    try {
      const message = workspaceLaunchMessage(error)
      if (presentation.hidden) sayAtOnce(message)
      else dialog.showErrorBox('BroCrew', message)
    } finally {
      startFailed = true
      endTheProcess(1)
    }
    return
  }
  theDataOpened = false
  try {
    const endsOn = whatAFailedStartEndsOn(error, ownership)
    void stopWhatTheStartStarted().catch((failure: unknown) => {
      sayAtOnce(`BroCrew could not finish its failed-start cleanup: ${inspect(failure)}`)
    })
    endInRecovery(await endsOn)
  } catch (failure) {
    sayAtOnce(`BroCrew could not end its failed start in the recovery window: ${inspect(failure)}`)
    startFailed = true
    endTheProcess(1)
  }
}

async function whatAFailedStartEndsOn(
  error: unknown,
  ownership: HostGateVerdict,
): Promise<StartupVerdict> {
  if (error instanceof MigrationFailed) {
    return { kind: 'failed', reason: 'migration-failed', canRetry: true, detail: error.message }
  }
  if (error instanceof NewerDatabaseError || error instanceof UnreadableDatabaseError) {
    const again = await theVerdictBeforeTheData(ownership).catch(() => null)
    if (again !== null && again.kind !== 'open' && again.kind !== 'working') return again
    if (error instanceof NewerDatabaseError) {
      const { inTheDatabase, inTheBuild } = error.fit
      return {
        kind: 'newer',
        workspace: error.folder,
        newer: { inTheDatabase: inTheDatabase.count, inTheBuild: inTheBuild.count, madeBy: null },
        offers: null,
      }
    }
    return { kind: 'failed', reason: 'database-unreadable', canRetry: true, detail: error.message }
  }
  sayAtOnce(`BroCrew failed to start: ${inspect(error)}`)
  return {
    kind: 'failed',
    reason: 'start-failed',
    canRetry: true,
    detail: error instanceof Error ? error.message : String(error),
  }
}

function stopWhatTheStartStarted(): Promise<void> {
  stoppingTheStart ??= (async () => {
    const failures: unknown[] = []
    await stopRuntimeHostServices?.()
    await stopProviderSetup?.()
    await transcriptRetention?.stop()
    stopThemeIpc?.()
    stopThemeIpc = undefined
    stopStorageIpc?.()
    stopStorageIpc = undefined
    stopVoiceIpc?.()
    stopVoiceIpc = undefined
    void dockLabel?.then((label) => label.stop())
    await themes?.close().catch(() => undefined)
    if (startingRuntimeHost !== undefined) {
      try {
        await startingRuntimeHost
      } catch (error) {
        if (error instanceof HostInitializationCleanupFailed) failures.push(error)
      }
    }
    const started = host
    if (started !== null)
      for (const [what, step] of [
        ['stop its archive work', () => started.stopSweeping()],
        ['close its conversations', () => started.closeAll()],
        ['drain its archive work', () => started.drainArchiveWork()],
      ] as const) {
        try {
          await step()
        } catch (error) {
          sayAtOnce(`BroCrew failed to ${what} after its failed start: ${inspect(error)}`)
        }
      }
    try {
      await closeStartupPlugins(pluginController, pluginSupervisor)
    } catch (error) {
      failures.push(error)
    }
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1)
      throw new AggregateError(failures, 'Failed-start resources did not finish closing')
  })()
  return stoppingTheStart
}

function sayClosedWhileChecking(): void {
  if (closedWhileCheckingSaid) return
  closedWhileCheckingSaid = true
  sayAtOnce(FAIL_LINE)
  sayAtOnce(CLOSED_WHILE_CHECKING)
}

function showRecovery(verdict: StartupVerdict): void {
  workingShown = verdict.kind === 'working' ? verdict.what : null
  if (recoveryCalls !== null) {
    recoveryCalls.settle(verdict)
  } else {
    if (recoveryService === null) throw new Error('the start-up check never ran')
    const service = recoveryService
    recoveryCalls = createRecoveryCalls({
      service: {
        inspect: () => withRecoveryWork(() => service.inspect()),
        restore: (checkpointId, progress) =>
          withRecoveryWork(() => service.restore(checkpointId, progress)),
        returnToNewer: (progress) => withRecoveryWork(() => service.returnToNewer(progress)),
        retry: () =>
          withRecoveryWork(async () => {
            await stoppingTheStart
            return service.retry()
          }),
      },
      verdict,
      openReader: (database) => createHistoryReader(database),
      zone: () => readTheSystemZoneNow(),
      sendVerdict: (settled) => tellTheWindow(recoveryWindow, { verdict: settled }),
      sendProgress: (done, total) => tellTheWindow(recoveryWindow, { done, total }),
      quit: () => quitFromRecovery(),
      relaunch: () => relaunchIntoANormalStart(),
      reveal: (path) => shell.showItemInFolder(path),
    })
    registerRecoveryIpc(ipcMain, () => recoveryWindow, recoveryCalls)
  }
  openTheRecoveryWindow()
}

function openTheRecoveryWindow(): void {
  if (recoveryWindow !== null) return
  const opened = openRecoveryWindow({
    hidden: presentation.hidden,
    openExternal: (url) => void shell.openExternal(url),
    release: () => recoveryCalls?.close(),
    onClosed: () => {
      if (recoveryWindow !== opened) return
      recoveryWindow = null
      quitFromRecovery()
    },
  })
  recoveryWindow = opened
}

function quitFromRecovery(): void {
  if (checkingTheData) sayClosedWhileChecking()
  recoveryCalls?.close()
  endTheProcess(1)
}

function relaunchIntoANormalStart(): void {
  recoveryCalls?.close()
  app.relaunch()
  endTheProcess(0)
}

async function handOverToTheAppWindow(): Promise<void> {
  const handed = recoveryWindow
  if (handed === null) return
  await recoveryCalls?.close()
  if (recoveryWindow !== handed) return
  recoveryWindow = null
  handed.close()
}

function showThisStartsWindow(): void {
  if (startFailed) return
  if (theDataOpened) createWindow()
  else if (recoveryCalls !== null) openTheRecoveryWindow()
}

async function letGoOfOldCopies(): Promise<void> {
  return withRecoveryCopies(async () => {
    try {
      await recoveryStartRecorded
      const removed = await prune(app.getPath('userData'), theBuildsMigrations(), {
        ownership: theOneAppAnswer,
        currentAppVersion: app.getVersion(),
      })
      if (removed.length > 0) {
        console.info(`BroCrew let go of ${String(removed.length)} old recovery copies`)
      }
    } catch (error) {
      console.warn('BroCrew could not let go of its old recovery copies:', error)
    }
  })
}

function endTheProcess(code: number): void {
  if (host === null && db === null) {
    void stopRecoveryWork()
      .then(() => app.exit(code))
      .catch((error: unknown) => {
        sayAtOnce(`BroCrew could not finish its recovery work before closing: ${inspect(error)}`)
      })
    return
  }
  app.quit()
}

let recordingOlderModels: Promise<void> | undefined

function startRecordingWhatTheOlderOnesRan(runtimeHost: RuntimeHost): void {
  recordingOlderModels = runtimeHost
    .recordWhatTheOlderOnesRan()
    .then(({ recorded, noRecordLeft }) => {
      if (recorded > 0) console.info(`recorded the model of ${recorded} older conversation(s)`)
      if (noRecordLeft > 0) {
        console.info(
          `${noRecordLeft} older conversation(s) have no transcript left that names a model`,
        )
      }
    })
    .catch((error: unknown) => {
      console.warn('recording what the older conversations ran failed:', error)
    })
}

function startTitlingTheOlderFiles(runtimeHost: RuntimeHost): void {
  void runtimeHost
    .titleTheOlderFiles()
    .then(({ titled, retitled }) => {
      if (titled > 0) console.info(`titled ${titled} file(s) kept before titles were taken`)
      if (retitled > 0) {
        console.info(`titled again ${retitled} file(s) an older reader had titled`)
      }
    })
    .catch((error: unknown) => {
      console.warn('titling the files kept before titles were taken failed:', error)
    })
}

function startRederive(runtimeHost: RuntimeHost): void {
  const sessionId = process.env['BROBOT_REDERIVE']
  if (sessionId === undefined || sessionId === '') return
  void runtimeHost
    .rebuildLedger(sessionId)
    .then((result) => {
      console.info(
        `re-derive ${sessionId}: ${result.outcome}` +
          (result.status ? ` (now ${result.status.derived ?? 'not derived'})` : ''),
      )
    })
    .catch((error: unknown) => {
      console.warn('re-derive failed:', error)
    })
}

function showTheLogoInTheDock(): void {
  if (!app.dock) return
  const logo = join(__dirname, '../../build/icon-1024.png')
  const image = nativeImage.createFromPath(logo)
  if (image.isEmpty()) {
    console.error(`BroCrew could not read its logo at ${logo}, so the Dock shows Electron's icon`)
    return
  }
  app.dock.setIcon(image)
}

function startTheDockLabel(): void {
  const userData = app.getPath('userData')
  const dock = app.dock
  const defaultFolder = defaultDataFolder(app.getPath('appData'))
  const startingColour = startingColourFromList({
    here: userData,
    listFile: workspaceListFile({
      appData: app.getPath('appData'),
      userData,
      hidden: presentation.hidden,
      packaged: app.isPackaged,
    }),
    defaultFolder,
  })
  dockLabel = Promise.resolve(
    startDockLabel({
      folder: userData,
      workspaceName: () => carefulWorkspaceName(userData, samePath(userData, defaultFolder)),
      startingColour,
      iconPath: app.isPackaged
        ? join(process.resourcesPath, 'icon-1024.png')
        : join(__dirname, '../../build/icon-1024.png'),
      images: nativeImage,
      ...(dock && !presentation.hidden
        ? {
            dock: {
              show: (image: NativeImage) => dock.setIcon(image),
              restore: () =>
                app.isPackaged
                  ? dock.setIcon(null as unknown as NativeImage)
                  : showTheLogoInTheDock(),
            },
          }
        : {}),
    }),
  )
  ipcMain.handle(DOCK_LABEL_CHANNELS.read, async () => (await dockLabel!).read())
  ipcMain.handle(DOCK_LABEL_CHANNELS.set, async (_event, change: unknown) => {
    if (!isDockLabelChange(change)) throw new Error('Invalid Dock label change.')
    return (await dockLabel!).set(change)
  })
}

function start(ownership: HostGateVerdict): void {
  soleAtThisLaunch = ownership === 'sole'
  openLog(appLogFile(app.getPath('userData')))
  electronLog.initialize()
  debugChoiceRead = readDebugChoice(app.getPath('userData')).then(setDebug)
  void publishWorkspacePresence(
    app.getPath('userData'),
    process.platform,
    {},
    {
      details: () =>
        updates?.workspaceUpdates.details() ?? {
          folder: app.getPath('userData'),
          pid: process.pid,
          executable: process.execPath,
          startedAt: performance.timeOrigin,
          name: workspaceOf(app.getPath('userData'), false).name,
          ready: false,
          owner: null,
        },
      receive: async (request) => {
        if (updates === null) throw new Error('BroCrew is still starting this workspace')
        await updates.workspaceUpdates.receive(request)
      },
    },
  ).catch((error: unknown) =>
    console.warn('BroCrew could not announce this open workspace:', error),
  )

  app.on('before-quit', () => {
    if (checkingTheData) sayClosedWhileChecking()
  })
  app.on('before-quit', (event) => lifetime.beforeQuit(event))
  app.on('window-all-closed', () => lifetime.windowAllClosed(process.platform))
  app.on('will-quit', () => lifetime.noteQuitPhase('will-quit'))
  app.on('quit', () => lifetime.noteQuitPhase('quit'))

  app
    .whenReady()
    .then(async () => {
      if (!app.isPackaged) showTheLogoInTheDock()
      if (presentation.hidden) app.dock?.hide()
      installCspHeaders(session.defaultSession.webRequest, rendererCsp(isDevServer()))
      app.setAboutPanelOptions({
        applicationName: PERSONS_TITLE,
        applicationVersion: shownVersion(app.getVersion(), app.isPackaged),
      })
      Menu.setApplicationMenu(
        Menu.buildFromTemplate(
          appMenuTemplate({
            appName: PERSONS_TITLE,
            devTools: !app.isPackaged,
            defaultLook: () => {
              void themes?.showDefault().catch(() => undefined)
            },
          }),
        ),
      )
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) showThisStartsWindow()
      })
      try {
        const watch = startStallWatch({
          work: mainThreadWork,
          log: intoTheStallLog,
          lifecycle: whatTheAppWasDoing,
        })
        startWatchHealth({
          watch,
          log: intoTheStallLog,
          andAlso: () =>
            thePageReceipt === null
              ? null
              : pageHeardSays(thePageReceipt.takeHeard(), performance.now()),
        })
        powerMonitor.on('lock-screen', () => {
          theScreenIsLocked = true
          lookAtTheWindow()
        })
        powerMonitor.on('unlock-screen', () => {
          theScreenIsLocked = false
          lookAtTheWindow()
        })
        powerMonitor.on('suspend', () => whatTheAppWasDoing.asleep())
        powerMonitor.on('resume', () => whatTheAppWasDoing.awake())
      } catch (error) {
        console.warn('the stall watch could not start:', error)
      }
      let finishStartupPhase = pluginStartupTrace.begin('workspace-recovery', 'startup')
      const verdict = await theVerdictBeforeTheData(ownership)
      finishStartupPhase(verdict.kind === 'open' ? undefined : verdict.kind)
      if (closedWhileCheckingSaid) return
      if (verdict.kind !== 'open') {
        endInRecovery(verdict)
        return
      }
      await compactDataBeforeOpen()
      if (closedWhileCheckingSaid || recoveryCaptureAbort.signal.aborted) return
      const startBegan = performance.now()
      const localZone = keepTheSystemZone((moved) => {
        for (const window of BrowserWindow.getAllWindows()) {
          try {
            if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
              window.webContents.send(LOCAL_ZONE_MOVED_CHANNEL, moved)
            }
          } catch (error) {
            console.error('BroCrew could not tell a window that the time zone moved:', error)
          }
        }
        host?.placeTheWakeUpsAgain()
      })
      readLocalTimeFrom(localZone)
      finishStartupPhase = pluginStartupTrace.begin('themes-database-runtime-host')
      themes = new ThemeStore({
        assertWorkspace: () => workspaceStartup(app)?.assertDatabase(),
        ...themeRoots({
          appData: app.getPath('appData'),
          userData: app.getPath('userData'),
          resources: app.isPackaged ? process.resourcesPath : join(__dirname, '../../resources'),
          hidden: presentation.hidden,
        }),
        ...themeDefaultsFor(app.getPath('userData')),
        writesItsDefault: true,
        warn: (line) => console.warn(line),
        builtInIds: BUILT_IN_THEME_IDS,
        hiddenBases: HIDDEN_BASE_THEME_IDS,
        forceDefault: app.commandLine.hasSwitch('default-theme'),
        loader: { sample: themePictureSampler(nativeImage) },
        problem: themeProblem,
        trash: (path) => shell.trashItem(path),
        openFolder: async (path) => {
          if (await shell.openPath(path)) throw new Error('themes folder could not be opened')
        },
      })
      await themes.start()
      workspaceStartup(app)?.assertDatabase()
      stopThemeIpc = registerThemeIpc(ipcMain, themes, (change) => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (window.isDestroyed() || window.webContents.isDestroyed()) continue
          try {
            window.setBackgroundColor(themes?.background() ?? DEFAULT_THEME_BACKGROUND)
            if (appSetupWindows.has(window.webContents))
              updateNativeTitleBar(window, process.platform, themes?.titleBar())
            window.webContents.send(THEMES_CHANNELS.changed, change)
          } catch {
            // A closed window does not stop the other windows from receiving the change.
          }
        }
      })
      startingRuntimeHost = createRuntimeHost(initDatabase())
      host = await startingRuntimeHost
      if (recoveryCaptureAbort.signal.aborted) {
        await stopWhatTheStartStarted()
        return
      }
      finishStartupPhase()
      registerIpc(host, localZone)
      startTheDockLabel()
      updates = startUpdates({
        app,
        host,
        hidden: presentation.hidden,
        prepareForQuit: () => lifetime.prepareForQuit(),
        quitting: () => lifetime.shuttingDown !== null,
      })
      const openWorkspace = startWorkspaces({
        app,
        hidden: presentation.hidden,
        pickFolder: async (event) => {
          const picked = await pick(
            BrowserWindow.fromWebContents(event.sender),
            CHOOSE_WORKSPACE_OPTIONS,
          )
          return picked.canceled ? null : (picked.filePaths[0] ?? null)
        },
      })
      startProviderSnapshots()
      installAssetProtocol(session.defaultSession.protocol)
      installThemeProtocol(session.defaultSession.protocol, themes)
      theDataOpened = true
      if (updateReopenAtLaunch !== null) {
        const file = updateSettingsOf({
          appData: app.getPath('appData'),
          userData: app.getPath('userData'),
          hidden: false,
        }).file
        const folders = takeUpdateWorkspaces(
          file,
          process.execPath,
          app.getVersion(),
          app.getPath('userData'),
        )
        for (const folder of folders) {
          if (folder === app.getPath('userData')) continue
          const failure = await openWorkspace(folder)
          if (failure !== null)
            console.error(`BroCrew could not reopen ${folder} after updating: ${failure}`)
        }
      }
      try {
        const root = pluginSupervisorRoot({
          appData: app.getPath('appData'),
          workspaceRoot: app.getPath('userData'),
          hidden: presentation.hidden,
          scratchRoot: app.commandLine.getSwitchValue('plugin-global-root'),
        })
        if (root && ownership === 'sole') {
          finishStartupPhase = pluginStartupTrace.begin('workspace-admission')
          pluginController.start({
            devSource: !app.isPackaged
              ? { isPackaged: app.isPackaged, appData: app.getPath('appData') }
              : undefined,
            root,
            workspaceRoot: app.getPath('userData'),
            sharedDataOwner: sharedDataOwner({
              appData: app.getPath('appData'),
              root,
              workspaceRoot: app.getPath('userData'),
              hidden: presentation.hidden,
              label: !presentation.hidden
                ? await carefulWorkspaceName(
                    app.getPath('userData'),
                    samePath(app.getPath('userData'), defaultDataFolder(app.getPath('appData'))),
                  ).catch(() => undefined)
                : undefined,
            }),
            resourcesRoot: app.isPackaged
              ? process.resourcesPath
              : join(__dirname, '../../resources'),
            build: buildIdentity().id,
            appVersion: app.getVersion(),
            supervisor: pluginSupervisor,
          })
          finishStartupPhase()
        }
      } catch (error) {
        pluginStartupTrace.failure('workspace-admission', error)
        console.warn('[plugins] plugin-initialization-failed')
      }
      createWindow()
      await handOverToTheAppWindow()

      startRederive(host)
      startTitlingTheOlderFiles(host)
      startRecordingWhatTheOlderOnesRan(host)
      let itself = whatTheAppItselfHolds([])
      const intoTheMemoryLog = (message: string): void => logWarn('memory', message)
      const unrefdInterval = (fn: () => void, ms: number): unknown => {
        const timer = setInterval(fn, ms)
        timer.unref()
        return timer
      }
      const stopInterval = (handle: unknown): void =>
        clearInterval(handle as ReturnType<typeof setInterval>)
      startMemoryWatch({
        sample: () => {
          spawnedReader.refresh()
          itself = whatTheAppItselfHolds(app.getAppMetrics())
          return itself.bytes
        },
        detail: () =>
          `[${itself.said}] ${whatItsAgentsHoldApart(
            !spawnedReader.everRead()
              ? 'not-read-yet'
              : spawnedReader.failed()
                ? 'unreadable'
                : spawnedReader.snapshot(),
          )}`,
        log: intoTheMemoryLog,
        setInterval: unrefdInterval,
        clearInterval: stopInterval,
      })
      const agentsFloor = agentsMemoryFloorFor(totalmem())
      setTimeout(() => {
        startMemoryWatch({
          floorBytes: agentsFloor,
          stepBytes: AGENTS_MEMORY_STEP_BYTES,
          rearmBelowBytes: agentsFloor - AGENTS_MEMORY_STEP_BYTES,
          headline: theAgentsHeadline,
          sample: () =>
            spawnedReader.everRead() && !spawnedReader.failed()
              ? totalBytes(spawnedReader.snapshot())
              : 0,
          detail: () =>
            theAgentsDetail(
              spawnedReader.snapshot(),
              (heads) => host?.whoseAgentsAre(heads) ?? new Map<number, string>(),
              itself.bytes,
            ),
          log: intoTheMemoryLog,
          setInterval: unrefdInterval,
          clearInterval: stopInterval,
        })
      }, AGENTS_LINE_LAG_MS).unref()

      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
        process.on(signal, () => lifetime.quitSignal(signal))
      }

      mainThreadWork.add('the start', performance.now() - startBegan)
      recoveryStartSucceeded = true
      void letGoOfOldCopies()
      sayAtOnce(READY_LINE)
      eventRetention = await workspaceDatabase!.lifecycle.startEventRetention()
      if (firstListAcceptedAt !== undefined)
        await eventRetention.firstListAccepted(firstListAcceptedAt)
    })
    .catch((error: unknown) => {
      pluginStartupTrace.failure('app-startup', error, 'all')
      void endAFailedStart(error, ownership)
    })
}

const lifetime = createAppLifetime({
  holdQuit: () => updates?.workspaceUpdates.holdQuit() ?? false,
  recordOpenSessions: async () => {
    if (startingRuntimeHost !== undefined) await startingRuntimeHost.catch(() => undefined)
    await host?.recordOpenForQuit()
  },
  announceClosing: () => {
    for (const window of BrowserWindow.getAllWindows()) {
      try {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
          window.webContents.send(APP_CLOSING_CHANNEL)
        }
      } catch (error) {
        console.error('BroCrew could not tell a window it is closing:', error)
      }
    }
  },
  closeAllSessions: async () => {
    const failures: unknown[] = []
    try {
      await stopRuntimeHostServices?.()
      if (startingRuntimeHost !== undefined) await startingRuntimeHost.catch(() => undefined)
      await (stoppingTheStart ?? host?.closeAll() ?? Promise.resolve())
    } catch (error) {
      failures.push(error)
    }
    try {
      await closeStartupPlugins(pluginController, pluginSupervisor)
    } catch (error) {
      failures.push(error)
    }
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1)
      throw new AggregateError(failures, 'Host and plugin shutdown did not finish')
  },
  keepUnsentDrafts: () => theLastDraftSaves(),
  stopArchiveWork: () => {
    void eventRetention?.stop()
    void stopRecoveryWork()
    void stopProviderSetup?.()
    updates?.stop()
    void transcriptRetention?.stop()
    host?.stopSweeping()
    stopThemeIpc?.()
    stopThemeIpc = undefined
    stopStorageIpc?.()
    stopStorageIpc = undefined
    stopVoiceIpc?.()
    stopVoiceIpc = undefined
    void dockLabel?.then((label) => label.stop())
    void themes?.close().catch(() => undefined)
  },
  drainArchiveWork: async () => {
    await eventRetention?.stop()
    await stopRecoveryWork()
    await stopProviderSetup?.()
    await updates?.drain()
    await transcriptRetention?.stop()
    await (stoppingTheStart ?? host?.drainArchiveWork() ?? Promise.resolve())
    await themes?.close()
  },
  closeDatabase: async () => {
    await stopRuntimeHostServices?.()
    if (startingRuntimeHost !== undefined) await startingRuntimeHost.catch(() => undefined)
    if (hostInitializationCleanupFailure !== undefined) throw hostInitializationCleanupFailure
    await recordingOlderModels
    const opened = workspaceDatabase
    if (opened === undefined) {
      if (db !== null) closeDatabase(db)
    } else {
      await opened.completions.seal()
      await opened.lifecycle.close()
      workspaceDatabase = undefined
    }
    db = null
  },
  stopCommands: () => stopOrphanedCommands(app.getPath('userData')),
  quit: () => app.quit(),
  quitAfterShutdown: () => {
    if (!theDataOpened || startFailed) {
      app.exit(1)
      return
    }
    if (!updates?.finishQuit()) app.quit()
  },
  exit: (code) => app.exit(code),
  armLastResort: (withinMs) =>
    armLastResortExit(
      {
        spawn,
        now: () => Date.now(),
        execPath: process.execPath,
        pid: process.pid,
        env: process.env,
      },
      withinMs,
    ),
  log: (message, error) => {
    const line = error === undefined ? message : `${message} ${inspect(error)}`
    try {
      const bytes = Buffer.from(`${line}\n`, 'utf8')
      for (let written = 0; written < bytes.length;) {
        written += writeSync(STDERR_FD, bytes, written, bytes.length - written)
      }
    } catch {
      console.error(line)
    }
  },
  now: () => Date.now(),
})

void runAsSoleInstance({
  requestLock: () => app.requestSingleInstanceLock(),
  onSecondLaunch: (handler) => app.on('second-instance', () => handler()),
  focusExisting: () => {
    if (startFailed) return
    const [existing] = BrowserWindow.getAllWindows()
    if (existing === undefined) {
      showThisStartsWindow()
      return
    }
    if (presentation.hidden) {
      console.info(`${KEPT_OUT_OF_SIGHT} a second launch asked this app to come forward`)
      return
    }
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    app.focus({ steal: true })
  },
  announce: (message) => {
    if (startFailed) return
    if (presentation.hidden) {
      console.info(`${KEPT_OUT_OF_SIGHT} ${message}`)
      return
    }
    const [existing] = BrowserWindow.getAllWindows()
    void (existing === undefined
      ? dialog.showMessageBox({ type: 'info', message })
      : dialog.showMessageBox(existing, { type: 'info', message }))
  },
  standDown: () => app.exit(0),
  start,
  log: sayAtOnce,
})

async function locateOffTheMainThread(
  folders: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const worker = await startSettingsLocator()
  return new Promise((resolve, reject) => {
    let settled = false
    const settle = (then: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      then()
    }
    const timer = setTimeout(
      () => settle(() => reject(new Error('the search for kept rules did not answer in time'))),
      10_000 + 1_500 * folders.length,
    )
    worker.once('message', (pairs: [string, string][]) => settle(() => resolve(new Map(pairs))))
    worker.once('error', (error: Error) => settle(() => reject(error)))
    worker.once('exit', (code: number) =>
      settle(() => reject(new Error(`the search for kept rules stopped (exit ${String(code)})`))),
    )
    worker.postMessage(folders)
  })
}
