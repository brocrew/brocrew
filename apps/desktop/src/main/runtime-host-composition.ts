import { desktopRemindersChanged, desktopRequestsRead } from './attention-signals-ipc'
import type { WaitingByConversation } from '../shared/attention-signals'
import { toolRepliesFolder } from './runtime/tool-families/long-replies'
import { makeTempFolder } from './temp-files/folder'
import { keepTheWallsReadAhead } from './provider-walls-ahead'
import { wholeOpenRequests, type RestoreSavedDraftsDeps } from './saved-drafts'
import { providerKnowledge } from './providers/index'
import { WorkspacePluginAttachments } from './plugins/attachments'
import { withoutToolsOf } from './plugins/instructions'
import { pluginWorkspaceIdentity } from './plugins/supervisor/client'
import { productionPluginController } from './plugins/production'
import { PluginSupervisorAttachment } from './plugins/supervisor/client'
import { profileSkillAccess, SharedSkillDiscovery } from './skills/shared-discovery'
import { convertSharedSkills } from './skills/shared-conversion'
import { SharedSkillLibrary, type ProviderHomePath } from './skills/shared-library'
import { keepTranscriptsForever } from './transcript-retention'
import { stopWorkerCommands } from './command-cleanup'
import { keptShippedSkills } from './skills/prepare-built-in-skills'
import { readTextPack } from './skills/text-pack'
import { createDatabaseWriteLog, logInfo, logWarn } from './logging/log'
import { broadcastRuntime } from './runtime/window-broadcast'
import { changeNotices } from './runtime/change-notices'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { app, BrowserWindow, shell, type WebContents } from 'electron'
import { ipcMain } from './app-ipc'
import { asksTheWindow } from './ask-the-window'
import { onAServer, providerRecord, SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import { withDeadline } from '@brobot2/runtime'
import { PROVIDERS_CHANGED_CHANNEL, RUNTIME_STATES_CHANNEL } from '../shared/runtime-ipc'
import type { desktopPhoneAccess } from './phone/desktop-phone-access'
import { buildIdentity } from './build-identity'
import { LIMITS_DISPLAY_CHANGED_CHANNEL } from '../shared/limits-display'
import { LimitsReaderLifetime } from './database/limits-reader-lifetime'
import { limitsWriterSampler } from './db/fresh-limits-snapshot'
import { windowWriterSampler } from './database/window-writer-stamp'
import { startLimitsReader } from './db/start-limits-reader'
import { startWindowReader } from './db/start-window-reader'
import { startSessionModelReader } from './db/start-session-model-reader'
import { startFilesLibrary } from './db/start-files-library'
import { FilesLibraryWindows, filesLibraryRevision } from './database/files-library-windows'
import { announceTurnEndings } from './runtime/turn-ending-notices'
import {
  TeamProfileGraphWindows,
  teamProfileGraphRevision,
} from './database/team-profile-graph-windows'
import { startTeamProfileGraph } from './db/start-team-profile-graph'
import { startWorkSearch } from './db/start-work-search'
import { startPastWorkSearch } from './db/start-past-work-search'
import { MainThreadWork, timedMethods } from './stall-watch'
import { PS_READ_DEADLINE_MS, PS_TIMEOUT_MS, psArgsFor, residentSizesIn } from './process-tree'
import type { AppDatabase } from './db/connection'
import { newProviderSessionId } from './ids'
import { discoverSessionsIn } from './adopt/discover-sessions'
import {
  indexedHomeDescriptions,
  discoverUserHomeSessions,
  userProviderHomePath,
} from './adopt/user-homes'
import { nativeTranscriptPath } from './archive/native-file'
import { createSessionStore } from './db/session-store'
import { createSqliteMemoryAmendmentJournal } from './database/sqlite/agents/knowledge'
import { committedChangesOf } from './database/committed-changes'
import { agentFoldersOver } from './agent-folders'
import { withAgentLaunch } from './agent-launch'
import { agentHostLinkOver } from './remote-server/link'
import { pluginHome } from './plugins/root-layout'
import {
  listProfileIds,
  listProviderHomes,
  providerHomesRoot,
  readProfileIds,
  savedMethodsFolder,
} from './profiles'
import {
  createProviderModules,
  doorOverModules,
  desktopProviderInputs,
  providerVersionFromModules,
  providerVersionsFromModules,
  providerProgramPathsFromModules,
} from './providers'
import { createSavedMethodService } from './saved-method-service'
import { createMethodChangeStore } from './database/sqlite/agents/method-changes'
import {
  createMemoryService,
  type CloseMemoryJournal,
  stageKnowledgeFile,
  sweepKnowledgeStages,
} from './runtime/agent-memory'
import {
  ApiKeys,
  anotherConnectionToServer,
  createConnections,
  deriveProviderHome,
  homePathsForProvider,
  keyConnectionIds,
  listProviderConnections,
  registeredKinds,
  removedProviderConnection,
  resolveProviderConnection,
} from './connections'
import { listProcesses, memoryOf } from './runtime/process-listing'
import { usageKeptIn } from './provider-usage-file'
import { scheduleAttemptsIn } from './schedule-attempts-file'
import { readProfileExecution, writeProfileExecution } from './profile-execution-file'
import { turnsTheAppCutIn } from './turns-the-app-cut-file'
import { providerAccountsFile, readKeptAccounts, writeKeptAccounts } from './provider-accounts-file'
import {
  agentsOwnRuleFolders,
  readKeptRules,
  removeKeptRule,
  ruleFoldersOf,
  type WhereRulesAreKept,
} from './kept-rules'
import { serverRules } from './remote-server/kept-rules'
import { documentsThere } from './remote-server/documents-there'
import { filesOnServer } from './remote-server/named-files'
import { startSettingsLocator } from './providers'
import { locateOffTheMainThread, settingsLocations } from './settings-locations'
import { snapshotFor } from './provider-snapshots'
import { ThemeStore } from './themes/store'
import type { TextOfRecording } from './dictation/recordings'
import { RuntimeHost, type RuntimeHostDeps } from './runtime/runtime-host'
import { agentFolder, dropUnusedFolder, resolveSessionCwd } from './runtime/scratch-cwd'
import { resourcesRoot } from './resources/resources'
import { signInChangesIn } from './sign-in-changes'
import { archivedConversationsIn } from './archived-file'
import {
  assistantKeptIn,
  assistantTextIn,
  leftOnServersKeptIn,
  pauseKeptIn,
  updateSettingsOf,
} from './update-settings'
import { HIDDEN_LAUNCH_SWITCH } from './launch-presentation'
import { askingAs } from './window-read-askers'

/** What composeRuntimeHost reads from index.ts; getters for the bindings index.ts reassigns. */
export interface RuntimeHostWiring {
  firstWindowLoad: Promise<void>
  /** Whether it is the app's own window, and not one that recovers a workspace. */
  isSetupWindow?: (contents: WebContents) => boolean
  /** What the app was doing over the last so many ms, for a slow read's line. */
  appOverTheLast?: Parameters<typeof startWindowReader>[1]
  firstListAccepted: Promise<void>
  mainThreadWork: MainThreadWork
  pluginController: ReturnType<typeof productionPluginController>
  pluginSupervisor: PluginSupervisorAttachment
  /** The root this workspace's plugins are kept under, or none; it throws when it cannot be told. */
  pluginRoot?: () => string | null
  windowChangeNotices: ReturnType<typeof changeNotices>
  phoneNotices?: Pick<ReturnType<typeof desktopPhoneAccess>, 'providersMoved' | 'statesMoved'>
  waitingCountMoved: (
    count: number,
    unread: number,
    byConversation: WaitingByConversation,
    asked: number,
  ) => void
  migrationsAppliedOrNull: () => number | null
  themes: () => ThemeStore | null
  textOfRecording?: TextOfRecording
  /** The plugins that speak while a person has someone else do it. */
  silentPlugins?: () => readonly string[]
  soleAtThisLaunch: () => boolean
  databaseClosed: () => boolean
  assertStarting?: (database: AppDatabase) => void
  acquiredHost?: (host: RuntimeHost) => void
  keepMemoryJournal?: (database: AppDatabase, close: CloseMemoryJournal) => void
  keepDraftLookups: (lookups: Pick<RestoreSavedDraftsDeps, 'exists' | 'openRequests'>) => void
}

function agentHostFile(): string {
  return join(
    app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'),
    'brocrew-server',
    'server.mjs',
  )
}

/** A file or folder this build ships beside its code. */
function shippedFile(name: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, name)
    : join(app.getAppPath(), 'resources', name)
}

export async function composeRuntimeHost(
  database: AppDatabase,
  wiring: RuntimeHostWiring,
): Promise<RuntimeHost> {
  const {
    firstWindowLoad,
    firstListAccepted,
    mainThreadWork,
    pluginController,
    pluginSupervisor,
    windowChangeNotices,
    waitingCountMoved,
    migrationsAppliedOrNull,
    themes,
    textOfRecording,
    silentPlugins,
    soleAtThisLaunch,
    databaseClosed,
    keepDraftLookups,
  } = wiring
  const shippedSkills = keptShippedSkills(shippedFile('built-in-skills'))
  const shippedVersion = (): string | null => {
    try {
      return shippedSkills().catalogue.version
    } catch {
      return null
    }
  }
  const userData = app.getPath('userData')
  const settings = updateSettingsOf({
    appData: app.getPath('appData'),
    userData,
    hidden: app.commandLine.hasSwitch(HIDDEN_LAUNCH_SWITCH),
  })
  const providerHomePaths: Pick<RuntimeHostDeps, 'providerHomePath'> = {
    providerHomePath: (provider, profileId) =>
      deriveProviderHome(userData, { profileId, provider }),
  }
  const skillHome: ProviderHomePath = providerHomePaths.providerHomePath
  const sharedSkills = new SharedSkillLibrary(userData, skillHome)
  const skillsReady = firstWindowLoad.then(() => convertSharedSkills(userData, database, skillHome))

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
    new SharedSkillLibrary(userData, skillHome),
    (profileId) => profileSkillAccess(store, profileId),
  )
  let wallsAheadFailed = false
  const readTheWallsAhead = (): boolean => {
    if (!database.open) return true
    try {
      return store.readAheadProviderWalls(Date.now(), 15)
    } catch (error) {
      if (!wallsAheadFailed)
        console.warn(
          `the provider limits could not be read ahead: ${error instanceof Error ? error.message : String(error)}`,
        )
      wallsAheadFailed = true
      return true
    }
  }
  void firstListAccepted.then(() => {
    keepTheWallsReadAhead(readTheWallsAhead, (heard) => committed.listen(() => heard()))
  })
  const agentsRuleFolders = (provider: Provider) =>
    agentsOwnRuleFolders(provider, listProviderHomes(userData))
  /** The folders to look in for kept rules, on this computer or on one connection's server. */
  const ruleFolders = (connectionId?: string): string[] => {
    const onServers = new Map<string, boolean>()
    const recorded = ruleFoldersOf(
      store.recorded(),
      ({ sessionId, provider }) => {
        const id = store.connectionOf(sessionId)
        if (id === null) return undefined
        if (!onServers.has(id)) {
          const connection =
            listProviderConnections(database, provider).find((one) => one.id === id) ??
            removedProviderConnection(database, provider, id)
          onServers.set(id, onAServer(connection))
        }
        return onServers.get(id) ? id : undefined
      },
      connectionId,
    )
    return connectionId === undefined
      ? [...new Set([...recorded, ...SUPPORTED_PROVIDERS.flatMap(agentsRuleFolders)])]
      : recorded
  }
  const serverOf = (connectionId: string) =>
    SUPPORTED_PROVIDERS.flatMap((provider) => listProviderConnections(database, provider)).find(
      (one) => one.id === connectionId && onAServer(one),
    )
  const rulesOnServer = (connectionId: string) => {
    const connection = serverOf(connectionId)
    if (connection === undefined) throw new Error('That server was removed.')
    const { id, provider } = connection
    return {
      provider,
      ...serverRules(
        { host: connection.sshHost!, connection: id, provider },
        ruleFolders(connectionId),
      ),
    }
  }
  const locations = settingsLocations(async (folders) =>
    locateOffTheMainThread(await startSettingsLocator(), folders),
  )
  const whereRulesAreKept = (): WhereRulesAreKept => {
    const records = store.recorded()
    return {
      projectFiles: providerRecord((provider) =>
        locations.known([
          ...providerKnowledge[provider].keptRules.projectFolders(records),
          ...agentsRuleFolders(provider),
        ]),
      ),
      homes: listProviderHomes(userData).map((home) => ({
        provider: home.provider,
        path: home.path,
      })),
      personsOwn: SUPPORTED_PROVIDERS.map((provider) => userProviderHomePath(provider)),
    }
  }
  const apiKeys = await ApiKeys.open(userData, Date.now, () => keyConnectionIds(database))
  wiring.assertStarting?.(database)
  const stopProviderServices = new AbortController()
  app.once('will-quit', () => stopProviderServices.abort())
  const windowReader = startWindowReader(database.name, wiring.appOverTheLast)
  keepDraftLookups({
    exists: (sessionId) => databaseClosed() || store.recordedOne(sessionId) !== null,
    // Read before an archived asker's rows are left out of the person's lists.
    // On the window's worker, so main is not held while the routing rows are read cold.
    openRequests: async (requests) => {
      if (databaseClosed()) return null
      // A read the worker cannot take now says nothing is over, rather than losing every draft.
      const read = await windowReader
        .read({ kind: 'open-requests', requests: [...requests] })
        .catch((error: unknown) => {
          console.warn('The requests behind saved card words could not be read.', error)
          return null
        })
      if (read?.kind !== 'open-requests') return null
      return wholeOpenRequests({
        rows: read.open.map((requestId) => ({ requestId })),
        rowsUnread: read.rowsUnread,
        ledgersSkipped: read.ledgersSkipped,
      })
    },
  })
  void keepTranscriptsForever(userData).catch((error: unknown) =>
    console.warn('Transcripts could not be marked as kept for good.', error),
  )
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
  wiring.assertStarting?.(database)
  const memoryKnowledge = await createMemoryService({
    store,
    journal: createSqliteMemoryAmendmentJournal(store, database, Date.now),
    inputsOf: (slug) => ({
      profileId: slug,
      homesRoot: providerHomesRoot(userData),
      homeOf: (provider) => providerHomePaths.providerHomePath(provider, slug),
    }),
    now: Date.now,
    acquired: (close) => wiring.keepMemoryJournal?.(database, close),
    changed: (slug) => knowledgeChanged(slug),
  })
  wiring.assertStarting?.(database)
  const providerInputs = desktopProviderInputs({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    platform: process.platform,
    arch: process.arch,
    managedRoot: providerHomesRoot(userData),
    readableFolders: [resourcesRoot(userData), toolRepliesFolder()],
    signal: stopProviderServices.signal,
    commandLine: app.commandLine,
    keys: apiKeys,
  })
  const { modules: providerModules, access: providerAccess } = createProviderModules(
    (provider) => homePathsForProvider(userData, provider),
    providerInputs,
    (provider) => ({
      list: () => listProviderConnections(database, provider),
      resolve: (connectionId) =>
        resolveProviderConnection(database, {
          provider,
          connectionId,
          keySaved: apiKeys.status(provider).set,
          addedKeySaved: (id) => apiKeys.status(provider, id).set,
          signInHeld: () => providerAccess[provider].auth.signInHeld(),
        }),
    }),
  )
  const connections = createConnections({
    db: database,
    apiKeys,
    kinds: registeredKinds({
      claude: providerInputs.claude.auth,
      codex: { ...providerInputs.codex.auth, paths: homePathsForProvider(userData, 'codex') },
    }),
  })
  announceTurnEndings(database, (change) => windowChangeNotices.announce(change))
  // What a start reads and writes in an agent's folders, on this Mac.
  const agentFolders = agentFoldersOver({
    root: userData,
    providerHomes: providerHomesRoot(userData),
    savedMethodsFolder: (profile) => savedMethodsFolder(userData, profile),
    resolveCwd: (profileId, requested, address) =>
      resolveSessionCwd(userData, profileId, requested, address),
    agentFolder: (profileId, cwd) => agentFolder(userData, profileId, cwd),
    dropUnusedFolder: (profileId, cwd) => dropUnusedFolder(userData, profileId, cwd),
    tempFolder: () => makeTempFolder(userData),
    shipped: shippedSkills,
    readTextPack: () => readTextPack(process.env, app.isPackaged, shippedVersion),
    shared: {
      sharedSkillsRoot: () => sharedDiscovery.root(),
      prepareSharedSkills: () => sharedDiscovery.prepareLaunch(),
      beforeSkillDiscovery: () => sharedDiscovery.library.beforeOffer(),
    },
  })
  const serverLink = agentHostLinkOver(
    agentHostFile(),
    (plugin) => {
      try {
        const root = wiring.pluginRoot?.()
        return root ? pluginHome(root, plugin) : undefined
      } catch {
        return undefined
      }
    },
    (connection) => runtimeHost.takeInAnswersFrom(connection),
  )
  const pastWorkSearchReader = startPastWorkSearch(database.name)
  const runtimeHost = new RuntimeHost({
    plugins: silentPlugins ? withoutToolsOf(silentPlugins, pluginController) : pluginController,
    pluginAttachments: {
      agent: (occupied, caller) =>
        new WorkspacePluginAttachments(
          pluginSupervisor,
          pluginWorkspaceIdentity(app.getPath('userData')),
          silentPlugins,
        ).agent(occupied, caller),
    },
    skillImports: (from, to) => sharedSkills.recentImports(from, to),
    readPromptSkills: () => sharedDiscovery.promptSkillsAtHand(),
    closeSharedSkills: () => sharedDiscovery.close(),
    skillsForAPerson: sharedDiscovery.window,
    savedMethods: methodKnowledge,
    memoryKnowledge,
    readCurrentAgentRules: (profile) => store.readCurrentAgentRules(profile),
    writeDirectAgentRules: (...args) => store.writeDirectAgentRules(...args),
    afterFirstWindowLoad: firstWindowLoad,
    deferStartupUntilFirstList: true,
    workSearchReader: startWorkSearch(database.name),
    pastWorkSearchReader,
    readAgentTranscript: (session, query) => pastWorkSearchReader.readTranscript(session, query),
    windowReader,
    modelLinkReader: startSessionModelReader(database.name),
    filesLibraries: new FilesLibraryWindows(() => startFilesLibrary(database.name)),
    filesLibraryRevision: filesLibraryRevision(
      database,
      () => store.canReadFreshSnapshot?.() === true,
      () => windowChangeNotices.announce({ what: 'files' }),
    ),
    teamProfileGraphs: new TeamProfileGraphWindows((admission, failure) =>
      startTeamProfileGraph(database.name, admission, failure),
    ),
    teamProfileGraphRevision: teamProfileGraphRevision(
      database,
      () => store.canReadFreshSnapshot?.() === true,
      () => windowChangeNotices.announce({ what: 'team-graph' }),
    ),
    themes: themes() ?? undefined,
    textOfRecording,
    mainThreadWork,
    store,
    limitsWriterStamp: limitsWriterSampler(database, () => store.canReadFreshSnapshot?.() === true),
    windowWriterStamp: windowWriterSampler(database, () => store.canReadFreshSnapshot?.() === true),
    limitsReader: new LimitsReaderLifetime(database.name, startLimitsReader, (message) =>
      broadcastRuntime(
        () => BrowserWindow.getAllWindows(),
        LIMITS_DISPLAY_CHANGED_CHANNEL,
        message,
        (error) =>
          console.error('BroCrew could not tell a window its limits reading changed:', error),
        mainThreadWork,
        'window provider broadcast',
      ),
    ),
    signInChanges: signInChangesIn(database),
    archived: archivedConversationsIn(database),
    door: withAgentLaunch(
      doorOverModules(
        providerAccess,
        connections,
        (provider, connectionId) => removedProviderConnection(database, provider, connectionId),
        (provider, connectionId) => apiKeys.revision(provider, connectionId),
        apiKeys,
        serverLink,
      ),
      agentFolders,
      serverLink,
    ),
    readTextPack: () => readTextPack(process.env, app.isPackaged, shippedVersion),
    recordStartAttempt: (line) => logInfo('launch', line.stage, { ...line }),
    ...providerHomePaths,
    // Timed so a read on the main thread is told apart in the stall table. The agents command reads
    // with the disk work off it; only the part before the first wait is timed there.
    listProfiles: (provider) =>
      mainThreadWork.timed('profile folders', () => listProfileIds(userData, provider)),
    readProfiles: () => mainThreadWork.timed('profile folders', () => readProfileIds(userData)),
    programFound: providerProgramPathsFromModules(providerModules),
    providerVersions: providerVersionsFromModules(providerModules),
    providerVersion: providerVersionFromModules(providerModules),
    keptRules: async (connectionId) => {
      if (connectionId !== undefined) {
        const there = rulesOnServer(connectionId)
        return { ...providerRecord(() => []), [there.provider]: await there.read() }
      }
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
    filesOnServer: (connectionId, cwd) => {
      const connection = serverOf(connectionId)
      return connection === undefined ? null : filesOnServer(connection, cwd)
    },
    documentsOnServer: (connectionId, shownFile) => {
      const connection =
        serverOf(connectionId) ??
        (shownFile ? anotherConnectionToServer(database, connectionId) : undefined)
      if (connection === undefined) return null
      const { sshHost, name } = connection
      return { host: sshHost!, name, files: documentsThere(sshHost!) }
    },
    removeKeptRule: (input) =>
      input.connectionId === undefined
        ? removeKeptRule(whereRulesAreKept(), input)
        : rulesOnServer(input.connectionId).remove(input),
    listProcesses,
    usageKept: usageKeptIn(database),
    profileExecution: {
      read: () => readProfileExecution(database),
      write: (kept) => writeProfileExecution(database, kept),
      owned: soleAtThisLaunch(),
    },
    scheduleAttempts: scheduleAttemptsIn(database),
    turnsTheAppCut: turnsTheAppCutIn(database),
    accountsKept: {
      read: () => readKeptAccounts(providerAccountsFile(userData)),
      write: (accounts) => writeKeptAccounts(providerAccountsFile(userData), accounts),
    },
    providersMoved: (message) => {
      broadcastRuntime(
        () => BrowserWindow.getAllWindows(),
        PROVIDERS_CHANGED_CHANNEL,
        message,
        (error) => console.error('BroCrew could not tell a window a provider fact moved:', error),
        mainThreadWork,
        'window provider broadcast',
      )
      wiring.phoneNotices?.providersMoved(message)
    },
    askWindow: asksTheWindow(
      () => BrowserWindow.getAllWindows().find((one) => wiring.isSetupWindow?.(one.webContents)),
      ipcMain,
    ),
    assistant: assistantKeptIn(userData),
    assistantText: () => assistantTextIn(settings.file, shippedFile('assistant.md')),
    openExternal: (url) => shell.openExternal(url),
    revealPath: (path) => shell.showItemInFolder(path),
    openPath: (path) => shell.openPath(path),
    providerHomesRoot: () => providerHomesRoot(userData),
    resourcesRoot: () => resourcesRoot(userData),
    stopWorkerCommands: (cwd, occupied) => stopWorkerCommands(userData, cwd, occupied),
    whichBuild: () => ({ ...buildIdentity(), schema: migrationsAppliedOrNull() }),
    providerSnapshot: (provider, model) => snapshotFor(provider, model),
    savedMethodsFolderFor: (profile) => savedMethodsFolder(userData, profile),
    readSavedMethodsFor: agentFolders.readSavedMethodsFor,
    readInstructions: agentFolders.readInstructions,
    exportDirectory: () => join(userData, 'exports'),
    newSessionId: newProviderSessionId,
    nativeTranscriptPath,
    userHomeSessions: () => discoverUserHomeSessions(),
    indexedDescriptions: () => indexedHomeDescriptions(),
    discoverSessions: () =>
      listProviderHomes(userData)
        .map((home) => discoverSessionsIn(home.provider, home.path, home.profileId))
        .reduce(
          (all, part) => ({
            found: [...all.found, ...part.found],
            skipped: [...all.skipped, ...part.skipped],
          }),
          { found: [], skipped: [] },
        ),
    readProviderConfig: agentFolders.readProviderConfig,
    announce: (change) => {
      if (change.what === 'scheduled-work') desktopRemindersChanged()
      windowChangeNotices.announce(change)
    },
    desktopRequestsRead,
    waitingCountMoved,
    pause: pauseKeptIn(userData),
    leftOnServers: leftOnServersKeptIn(userData),
    statesMoved: (message) => {
      broadcastRuntime(
        () => BrowserWindow.getAllWindows(),
        RUNTIME_STATES_CHANNEL,
        message,
        (error) => console.error('BroCrew could not tell a window what moved:', error),
        mainThreadWork,
        'window state broadcast',
      )
      wiring.phoneNotices?.statesMoved(message)
    },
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
  })
  pluginController.receiveMessages(runtimeHost.messageFromPlugin)
  // The link reads in a worker while the window opens; only a send or reopen of a conversation it
  // may still name waits for it. A failed link leaves the marker unset, so the next start retries.
  runtimeHost
    .linkOlderConversations((message) => logInfo('database', message))
    .catch((error: unknown) =>
      logWarn('database', `conversation model link did not finish: ${String(error)}`),
    )
  wiring.acquiredHost?.(runtimeHost)
  knowledgeChanged = () => runtimeHost.agentKnowledgeChanged()
  void askingAs('first listing', () => runtimeHost.readForWindow(() => undefined, 'listing')).catch(
    () => {},
  )
  return runtimeHost
}
