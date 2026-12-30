import type { DesktopAttentionTarget } from '../../shared/desktop-attention'
import type { AsksWindow } from '../../shared/asked-of-window'
import type { WaitingByConversation } from '../../shared/attention-signals'
import type { WorkspacePluginAttachments } from '../plugins/attachments'
import type {
  FilesLibraryWindows,
  TeamProfileGraphWindows,
  PastWorkSearchReader,
  LimitsReaderLifetime,
  WorkSearchReader,
  LimitsWriterStamp,
  WindowWriterSampler,
  WindowStoreReader,
  ModelLinkReader,
} from '../database/index'
import type { SessionStore } from '../db/session-store'
import type { TranscriptRead } from '../../shared/last-exchange'
import type { PluginInstructionSource } from '../plugins/instructions'
import type { SkillsWindow } from '../../shared/skills-window'
import type { SkillImportNotice } from '../../shared/recent-activity'
import type { StartAttemptLine } from '../start-attempt-line'
import type { ThemeStore } from '../themes/store'
import type { TextOfRecording } from '../dictation/recordings'
import type { MainThreadWork } from '../stall-watch'
import type { TextPackRead } from '../skills/text-pack'
import type { SessionRef } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ArchivedConversations } from '../archived-file'
import type { TheBuildRunning } from './factory-text'
import type { MessagePathPlace } from '../message-paths'
import type { ServerFiles } from '../remote-server/named-files'
import type { DocumentServer } from './person-documents'
import type { AgentDoor, AgentFolderOps } from '../agent-launch'
import type { SignInChanges } from '../sign-in-changes'
import type { ListedProcess } from './process-listing'
import type {
  RuntimeChangeMessage,
  RuntimeStatesMessage,
  KeptRuleNamed,
  KeptRuleRemoved,
  KeptRules,
  ProviderVersion,
  ProvidersChangedMessage,
} from '../../shared/runtime-ipc'
import type { Discovery, ProviderDescription } from '../adopt/discover-sessions'
import type { UserHomeDiscovery } from '../adopt/user-homes'
import type { SavedMethodService } from '../saved-method-service'
import type { PromptSkillsReading } from '../skills/shared-discovery'
import type { MemoryService } from './agent-memory'
import type { SnapshotAnswer } from '../../shared/provider-snapshots'
import type { KeptUsage } from '../provider-usage-file'
import type { KeptAccounts } from '../provider-accounts-file'
import type { LivenessOptions } from './liveness'
import type { ScheduleAttemptsPersistence } from './schedule-attempts-owner'
import type { KeptProfileExecution, ProfileExecutionRead } from '../profile-execution-file'
import type { KeptCuts } from '../turns-the-app-cut-file'

/** The seams the host is built on — all injected, so the whole host runs against `FakeRuntime`. */
/** Where the person's pause is kept, so it is still on after a restart. */
export interface PauseKept {
  read(): PauseNow
  write(now: PauseNow): void
}

/** The person's assistant as this workspace keeps it, the conversation also while it is off. */
export interface AssistantKept {
  read(): { readonly on: boolean; readonly conversation: string | null }
  write(now: { readonly on: boolean; readonly conversation: string | null }): void
}

/** `since`: when the person pressed the pause that is on. A pause an older version kept has none. */
export interface PauseNow {
  readonly paused: boolean
  readonly since?: number
}

/** Where a deleted conversation may still run: its server, and the number it has there. */
export interface LeftOnAServer {
  readonly provider: Provider
  readonly connectionId: string
  readonly serverSessionKey: string
}

/** Where those are kept until each is closed there, or its server is removed. */
export interface LeftOnServersKept {
  read(): readonly LeftOnAServer[]
  write(left: readonly LeftOnAServer[]): void
}

export interface RuntimeHostDeps {
  readPromptSkills?(): PromptSkillsReading | undefined
  closeSharedSkills?: () => void
  skillsForAPerson?: SkillsWindow
  savedMethods?: SavedMethodService
  savedMethodsFolderFor?(profile: string): string
  readSavedMethodsFor?: AgentFolderOps['readSavedMethodsFor']
  readCurrentAgentRules?: SessionStore['readCurrentAgentRules']
  writeDirectAgentRules?: SessionStore['writeDirectAgentRules']
  skillImports?: (from: number, to: number) => Promise<readonly SkillImportNotice[]>

  readonly themes?: Pick<ThemeStore, 'refresh' | 'snapshot' | 'raw' | 'save' | 'set'>
  readonly textOfRecording?: TextOfRecording
  /** Times the host's synchronous work on the main thread. */
  mainThreadWork?: Pick<MainThreadWork, 'start' | 'timed'>
  /** The door: which connection a conversation is on, and starting an agent on it. */
  door: AgentDoor
  /**
   * A build run from its source reads a text pack once per launch, and hands that one reading to the
   * skills and the instructions alike, so a pack that changes during the launch cannot give it the
   * skills of one reading and the core of another. Absent: no pack.
   */
  readTextPack?: () => TextPackRead
  /** Each provider's installed program by full path, or null when none; asked when needed. */
  programFound?: Readonly<Partial<Record<Provider, () => string | null>>>
  /**
   * Only the path; it creates nothing. Use it, not the door's launch, to answer a
   * question: the launch prepares the home, copies credentials and can throw.
   */
  providerHomePath(provider: Provider, profileId: string, connectionId?: string): string
  /**
   * Profile ids, default first. A provider filter limits the others to profiles with
   * a home on that provider. Absent: the default profile alone.
   */
  listProfiles?(provider?: Provider): string[]
  /** The same profiles, read with the disk work off the main thread. Absent: `listProfiles`. */
  readProfiles?(): Promise<string[]>
  /**
   * Not guessed, because memory paths are checked against it. Absent: no memory
   * entry can be changed.
   */
  providerHomesRoot?(): string
  /** Awaited before the host is constructed; owns memory operations and their shutdown. */
  memoryKnowledge?: MemoryService
  /** Asks the person's window to do something; only the assistant is handed it. */
  askWindow?: AsksWindow
  /** Whether the person has an assistant here, and which. Absent: this host has none. */
  assistant?: AssistantKept
  /** The standing rules the assistant is made with. */
  assistantText?(): string
  /** Each provider's program version. Absent: each says it cannot be told. */
  providerVersions?(
    connection?: ProviderConnection,
  ): Promise<Readonly<Record<Provider, ProviderVersion>>>
  /**
   * One connection's own provider version, through the same reader as {@link providerVersions} and
   * without reading any other provider's. Absent: it cannot be told.
   */
  providerVersion?(connection: ProviderConnection): Promise<ProviderVersion>
  /**
   * Rules an Always allow kept beyond its conversation, on this computer or on the server of the
   * connection named. Absent: the list is empty.
   */
  keptRules?(connectionId?: string): Promise<KeptRules>
  /**
   * The files on a connection's server that texts of a conversation there name, and one of them
   * brought here until it is let go. Absent, or null for a connection that is gone: none are read.
   */
  filesOnServer?(connectionId: string, cwd: string): ServerFiles | null
  /** A shown file can use another enabled connection to the same SSH address. */
  documentsOnServer?(connectionId: string, shownFile?: boolean): DocumentServer | null
  removeKeptRule?(input: KeptRuleNamed): KeptRuleRemoved | Promise<KeptRuleRemoved>
  /**
   * One listing of this computer's processes, for measuring the ones this app started.
   * Absent: nothing is measured, and the answer says so.
   */
  listProcesses?(): Promise<readonly ListedProcess[]>
  /** Each provider's newest usage readings, kept across a restart. Absent: this run only. */
  usageKept?: {
    read(): KeptUsage
    write(usage: KeptUsage): void
  }
  /**
   * What was done about each stopped conversation's scheduled jobs, kept across a
   * restart. Absent: this run only.
   */
  scheduleAttempts?: ScheduleAttemptsPersistence
  /**
   * How each profile runs its work: normal or as a service. Settled against the
   * database as the host starts. Absent: every profile is normal.
   */
  profileExecution?: {
    read(): ProfileExecutionRead
    write(kept: KeptProfileExecution): void
    /** Whether this app is the only one open on this data; only then is it written. */
    readonly owned: boolean
  }
  /**
   * Turns the app cut while they ran, and what was done about each, kept across a
   * restart. Absent: no cut turn is continued.
   */
  turnsTheAppCut?: {
    read(): KeptCuts
    write(kept: KeptCuts): void
  }
  /** How long a launch waits to learn which account it runs on; ACCOUNT_WAIT_MS when absent. */
  accountWaitMs?: number
  /**
   * The Claude account each usage reading came from, kept across a restart.
   * Absent: nothing is kept; live readings still name their account until a restart.
   */
  accountsKept?: {
    read(): KeptAccounts
    write(accounts: KeptAccounts): void
  }
  /** Tells every window a provider's login or usage moved. Absent: nobody is told. */
  providersMoved?(message: ProvidersChangedMessage): void
  /** Opens a URL in the browser; injected so the renderer decides nothing about what opens. */
  openExternal?(url: string): Promise<void>
  /** Shows a path selected in the file manager, without opening it. */
  revealPath?(path: string): void
  /**
   * Opens a file in its default app, answering `''` or the computer's error. Only a document a
   * message named, on the allowlist, is ever handed to it (`message-paths.ts`).
   */
  openPath?(path: string): Promise<string>
  /** Where a message's paths are read from; this computer when absent. */
  messagePathPlace?: MessagePathPlace
  /**
   * Where piece resources are kept, inside userData. Absent: the host keeps and reads
   * none, and refuses to keep one (resource-store-unavailable) rather than pick a folder.
   */
  resourcesRoot?(): string
  /** Reap commands in a worker's own output folder after its provider has stopped. */
  stopWorkerCommands?(cwd: string, occupied: () => readonly string[]): Promise<void>
  /**
   * Which build is running, kept with what each launch was given. A read that throws
   * loses only that record, not the launch.
   */
  whichBuild?(): TheBuildRunning
  /** App-owned: a renderer is not trusted with a destination. */
  exportDirectory(): string
  /** Host-owned session id (not the provider ref — Claude has none until its first turn). */
  newSessionId(): string
  /**
   * Conversations in the app-owned provider homes this app has not recorded; the host
   * does only the database half of adoption.
   */
  discoverSessions(): Discovery
  /** The provider's own file for a session, or null when none is found. */
  nativeTranscriptPath(provider: Provider, providerHome: string, ref: SessionRef): string | null
  /** What is in the user's own provider homes now, with sizes and provider titles. */
  userHomeSessions?: () => UserHomeDiscovery
  /** Claude's own index captions, by session id. Absent: Claude rows have no caption. */
  indexedDescriptions?: () => Promise<Map<string, ProviderDescription>>
  /** Read what is really in a provider home — the sandboxed renderer cannot look for itself. */
  readProviderConfig: AgentFolderOps['readProviderConfig']
  /**
   * Required: a host that silently stopped recording would look like a working one.
   * Tests not about persistence pass NULL_SESSION_STORE.
   */
  store: SessionStore
  /** The window's display reads use their own read-only connection. */
  limitsReader?: LimitsReaderLifetime
  afterFirstWindowLoad?: Promise<void>
  /** Production startup repairs wait until the first full list has been served. */
  deferStartupUntilFirstList?: boolean
  windowReader?: WindowStoreReader
  /** Reads the ledger for the once-only model link off the main thread. */
  modelLinkReader?: ModelLinkReader
  /** How long that read may take before the link is given up; tests shorten it. */
  modelLinkDeadlineMs?: number
  filesLibraries?: FilesLibraryWindows
  filesLibraryRevision?: () => string | null
  teamProfileGraphs?: TeamProfileGraphWindows
  teamProfileGraphRevision?: () => string | null
  windowWriterStamp?: WindowWriterSampler
  workSearchReader?: WorkSearchReader
  pastWorkSearchReader?: Pick<PastWorkSearchReader, 'read' | 'close'>
  readAgentTranscript?(
    session: string,
    query: TranscriptRead,
  ): ReturnType<PastWorkSearchReader['readTranscript']>
  limitsWriterStamp?: () => LimitsWriterStamp | null
  /** The same real controller that makes Settings → Plugins available. */
  plugins?: PluginInstructionSource
  pluginAttachments?: Pick<WorkspacePluginAttachments, 'agent'>
  /** The instruction files, for a look at what a launch would append. */
  readInstructions?: AgentFolderOps['readInstructions']
  /**
   * What the bundled provider itself puts in front of a model, as this build captured
   * it, by model or null for the default.
   */
  providerSnapshot?(provider: Provider, model: string | null): SnapshotAnswer
  /** The host's clock, injected so a test can pin the moment an event is recorded. */
  now?: () => number
  /** How long teardown waits for a session to drain or stop before carrying on. */
  closeDrainTimeoutMs?: number
  /** How long an interrupt waits on the provider; see DEFAULT_INTERRUPT_WAIT_MS. */
  interruptWaitMs?: number
  /** How long a launch may go unanswered; also overrides the resume limit unless given separately. */
  launchTimeoutMs?: number
  /** Per-provider resume limits, before the shared launch limit or provider default. */
  resumeTimeouts?: Partial<Record<Provider, number>>
  /** Takes each launch's timing line; nothing is recorded when not given. */
  recordStartAttempt?: (line: StartAttemptLine) => void
  /** A clock that only moves forward, for a launch's phases; `performance.now` when not given. */
  monotonicNow?: () => number
  /** How long a message waits for work already on its way to the same conversation. */
  deliveryWaitMs?: number
  /** How long a person's command waits for the provider's command list. */
  commandListWaitMs?: number
  /** How long after a provider's stated reset the waiting work goes. */
  afterALimitResetsMs?: number
  /** How often, at most, work waiting on a usage limit is checked again. */
  lookAtTheLimitAgainMs?: number
  /** When each provider's sign-in last changed, kept across a restart. Absent: this run only. */
  signInChanges?: SignInChanges
  /**
   * Conversations a person archived: left out of the rail, Team and the person's queue,
   * and kept stopped. Absent: kept in memory for this run.
   */
  archived?: ArchivedConversations
  /** How long a running conversation stays idle before its process is stopped. */
  idleStopAfterMs?: number
  /** How long this app waits between two starts it makes by itself. */
  startGapMs?: number
  /**
   * How long after a conversation's program stopped mid-turn it is started again — see
   * {@link A_PROGRAM_IS_STARTED_AGAIN_AFTER_MS}.
   */
  aProgramStartsAgainAfterMs?: number
  /** How far apart a provider's limit continuations go — see {@link LIMIT_WAKES_APART_MS}. */
  limitWakesApartMs?: number
  /**
   * Silence window, clock and timers for liveness, injected so tests drive it
   * without sleeping.
   */
  liveness?: LivenessOptions
  /**
   * Tells windows that a listed population moved. A callback because the host imports
   * no Electron and holds no windows. Called through theWorldMoved, which catches a
   * throw. Call it after the write it reports, or the window re-reads the old state.
   */
  announce?: (change: RuntimeChangeMessage) => void
  /** Where the person's pause is kept across restarts. Absent: kept nowhere, off at every start. */
  pause?: PauseKept
  /** Absent: kept nowhere, so what a delete leaves on an away server is not closed there. */
  leftOnServers?: LeftOnServersKept
  /** Tells the composition root how much waits on a person (count, unread). */
  desktopRequestsRead?: (requests: readonly DesktopAttentionTarget[]) => void
  waitingCountMoved?: (
    count: number,
    unread: number,
    byConversation: WaitingByConversation,
    asked: number,
  ) => void
  /**
   * Tells every window the states that moved and the files kept; `moved` may be empty
   * when only files changed. Absent: no state is published.
   */
  statesMoved?: (message: RuntimeStatesMessage) => void
  /**
   * Resident bytes per pid for the provider processes this app started; a gone pid is
   * left out. Absent: processMemory reports none.
   */
  readProcessMemory?: (pids: readonly number[]) => Promise<ReadonlyMap<number, number>>
}
