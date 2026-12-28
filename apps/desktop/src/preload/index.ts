import { command, subscription } from './runtime-command'
import { loggingClient } from '../shared/logging'
import type { HandedPath, SentFile } from '../shared/attachment-contracts'
import { LISTING_POSTED_KIND, type ListingPosting } from '../shared/answer-repeats'
import { isAfterTheUpdate, type AfterTheUpdate } from '../shared/updates'
import { providerSetupBridge } from './provider-setup'
import {
  RECOVERY_RETENTION_CHANNELS,
  type RetainedRecoveryCopy,
  type RecoveryRetentionClient,
} from '../shared/recovery-retention'
import { pluginsBridge } from './plugins'
import { storageBridge } from './storage'
import { voiceBridge } from './voice'
import { attentionBridge } from './attention'
import { phoneAccessBridge } from './phone-access'
import { DOCK_LABEL_CHANNELS, type DockLabel, type DockLabelChange } from '../shared/dock-label'
import {
  APP_NAVIGATE_CHANNEL,
  isNavigationDirection,
  type NavigationDirection,
} from '../shared/app-navigation'

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { themesBridge } from './themes'
import { themeBeforePaint } from './theme-before-paint'
import type { AppInfo } from '@brobot2/shared'
import {
  UPDATES_CHANNELS,
  type UpdateRestartWorkspace,
  type UpdatesSettingsChange,
  type UpdatesSnapshot,
} from '../shared/updates'
import {
  WORKSPACES_CHANNELS,
  type NewWorkspace,
  type WorkspaceChanged,
  type WorkspaceDeleted,
  type WorkspaceDeleteVerdict,
  type WorkspaceFolderVerdict,
  type WorkspaceOpened,
  type WorkspaceRename,
  type WorkspaceRow,
} from '../shared/workspaces'
import {
  PAGE_RECEIPT_KIND,
  type PagePerformanceReport,
  type PageReportAnswer,
} from '../shared/page-performance'

import { LIMITS_DISPLAY_CHANGED_CHANNEL, type LimitsDisplayChanged } from '../shared/limits-display'

import { forestBridge } from './forest'
import { LAST_DRAFT_SAVE_CHANNEL, type SavedDrafts } from '../shared/saved-drafts'
import { LOCAL_ZONE_MOVED_CHANNEL, type LocalZone } from '../shared/local-time'
import {
  APP_CLOSING_CHANNEL,
  PROVIDERS_CHANGED_CHANNEL,
  RUNTIME_CHANGED_CHANNEL,
  RUNTIME_COMMAND_CHANNEL,
  RUNTIME_EVENT_CHANNEL,
  RUNTIME_LIVENESS_CHANNEL,
  RUNTIME_STATES_CHANNEL,
  type ProvidersChangedMessage,
  type RuntimeStatesMessage,
  type RuntimeChangeMessage,
  type CreateSessionInput,
  type ChosenAttachment,
  type DroppedPathVerdict,
  type RuntimeBridge,
  type RuntimeEventMessage,
  type SessionLivenessMessage,
  type ChosenCwd,
} from '../shared/runtime-ipc'

/**
 * The renderer sees only the frozen `api` below (contextIsolation and sandbox are on).
 * Forwarders never hand over the IpcRendererEvent, whose sender is privileged.
 * Commands are validated in main.
 */

if (process.isMainFrame) themeBeforePaint(ipcRenderer)

const runtime = Object.freeze<RuntimeBridge>({
  providerLaunchChoices: (input) => command({ kind: 'providerLaunchChoices', ...input }),
  resolveProviderLaunch: (input) => command({ kind: 'resolveProviderLaunch', ...input }),
  skills: (request) => command({ kind: 'skills', request }),
  createSession: ((input: CreateSessionInput & { readonly answerARefusal?: true }) =>
    command({ kind: 'createSession', ...input })) as RuntimeBridge['createSession'],

  send: (input) => command({ kind: 'send', ...input }),
  sendInterrupting: (input) => command({ kind: 'sendInterrupting', ...input }),
  queueMessage: (input) => command({ kind: 'queueMessage', ...input }),
  cancelQueuedMessage: (input) => command({ kind: 'cancelQueuedMessage', ...input }),
  takeBackAndStop: (input) => command({ kind: 'takeBackAndStop', ...input }),

  respondPermission: (input) => command({ kind: 'respondPermission', ...input }),

  resolveLink: (target) => command({ kind: 'resolveLink', target }),
  decideMoveRequest: (input) => command({ kind: 'decideMoveRequest', ...input }),
  respondUserInput: (input) => command({ kind: 'respondUserInput', ...input }),
  /** A person's answer to a to-do an agent asked of them. */
  answerAction: (input) => command({ kind: 'answerAction', ...input }),

  interrupt: (input) => command({ kind: 'interrupt', ...input }),
  pause: (act) => command({ kind: 'pause', act }),

  stopBackgroundWork: (input) => command({ kind: 'stopBackgroundWork', ...input }),

  close: (input) => command({ kind: 'close', ...input }),

  compact: (input) => command({ kind: 'compact', ...input }),
  refreshConfig: (input) => command({ kind: 'refreshConfig', ...input }),

  setApprovalMode: (input) => command({ kind: 'setApprovalMode', ...input }),
  endPlanMode: (input) => command({ kind: 'endPlanMode', ...input }),
  setSessionSetting: (input) => command({ kind: 'setSessionSetting', ...input }),

  listResumable: () => command({ kind: 'listResumable' }),
  listUnresumable: () => command({ kind: 'listUnresumable' }),
  adoptSessions: () => command({ kind: 'adoptSessions' }),
  exportSession: (input) => command({ kind: 'exportSession', ...input }),
  importBundleFile: (input) => command({ kind: 'importBundleFile', ...input }),

  resume: (input) => command({ kind: 'resume', ...input }),
  /** Draws one conversation in this window and starts nothing. */
  look: (input) => command({ kind: 'look', ...input }),
  stopLooking: (input) => command({ kind: 'stopLooking', ...input }),
  /** A first message from a conversation's view, and the start it causes. */
  startAndSend: (input) => command({ kind: 'startAndSend', ...input }),
  cancelLaunch: (input) => command({ kind: 'cancelLaunch', ...input }),
  attachOpen: () => command({ kind: 'attachOpen' }),
  /** Take over a conversation nobody owns. */
  claim: (input) => command({ kind: 'claim', ...input }),
  /** Hand a conversation back to nobody. */
  release: (input) => command({ kind: 'release', ...input }),
  decisionsForAPerson: () => command({ kind: 'decisionsForAPerson' }),
  readLimitsDisplay: () => command({ kind: 'readLimitsDisplay' }),
  onLimitsDisplayChanged: (listener: (message: LimitsDisplayChanged) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, message: LimitsDisplayChanged): void =>
      listener(message)
    ipcRenderer.on(LIMITS_DISPLAY_CHANGED_CHANNEL, handler)
    return () => ipcRenderer.removeListener(LIMITS_DISPLAY_CHANGED_CHANNEL, handler)
  },
  /** This run's publisher, which every stamped answer and notice names. */
  currentEpoch: () => command({ kind: 'currentEpoch' }),
  /** The person's queue as one stamped publication: eight parts, each with its own coverage. */
  personsQueue: () => command({ kind: 'personsQueue' }),
  /** Both halves of the listing as one stamped publication. */
  listConversations: () => command({ kind: 'listConversations' }),
  // Outside the command map: main reads it as `listConversations` and posts what that answers.
  listConversationsPosted: (restart) =>
    ipcRenderer.invoke(RUNTIME_COMMAND_CHANNEL, {
      kind: LISTING_POSTED_KIND,
      ...(restart === undefined ? {} : { restart }),
    }) as Promise<ListingPosting>,
  listRecentConversations: () => command({ kind: 'listRecentConversations' }),
  workGivenBy: (input) =>
    command({
      kind: 'workGivenBy',
      sessionId: input.sessionId,
    }),
  whoCalledWhom: (input) =>
    command({
      kind: 'whoCalledWhom',
      sessionId: input.sessionId,
    }),
  whatBecameOfHeldMessages: (input) =>
    command({
      kind: 'whatBecameOfHeldMessages',
      messages: input.messages.map(({ to, messageId }) => ({ to, messageId })),
    }),
  readWorkspace: () => command({ kind: 'readWorkspace' }),
  readScheduledWork: () => command({ kind: 'readScheduledWork' }),
  cancelScheduledWork: (input) => command({ kind: 'cancelScheduledWork', ...input }),
  dismissScheduledReminder: (input) => command({ kind: 'dismissScheduledReminder', ...input }),
  claimScheduledReminderToast: (input) =>
    command({ kind: 'claimScheduledReminderToast', ...input }),
  whatIsBeingDone: () => command({ kind: 'whatIsBeingDone' }),
  whatEachConversationIsWaitingOn: () =>
    command({
      kind: 'whatEachConversationIsWaitingOn',
    }),
  ...forestBridge,
  processMemory: () => command({ kind: 'processMemory' }),
  recentActivity: (input) =>
    command({
      kind: 'recentActivity',
      from: input.from,
      to: input.to,
    }),
  digest: (from, to) => command({ kind: 'digest', from, to }),

  listLibrary: (input) => command({ kind: 'listLibrary', ...input }),
  listStarredConversations: () => command({ kind: 'listStarredConversations' }),
  setStarredConversation: ({ target: selection, starred }) => {
    const target =
      'recordId' in selection
        ? { recordId: selection.recordId }
        : { provider: selection.provider, providerSessionId: selection.providerSessionId }
    return command({ kind: 'setStarredConversation', target, starred })
  },
  /** Fill in one recorded conversation's prior messages from its own provider file. */
  importRecordedSession: (input) => command({ kind: 'importRecordedSession', ...input }),
  importUserHomeSession: (input) => command({ kind: 'importUserHomeSession', ...input }),
  rebuildLedger: (input) => command({ kind: 'rebuildLedger', ...input }),

  readWorkflowOutput: (input) => command({ kind: 'readWorkflowOutput', ...input }),
  // One instruction file the provider reported, by its index.
  readInstructionSource: (input) => command({ kind: 'readInstructionSource', ...input }),
  // Reveal a path in the file manager; the renderer names which one, main holds the path.
  revealPath: (input) => command({ kind: 'revealPath', ...input }),
  // One config file, by the name the config gave it, not a path.
  readConfigFile: (input) => command({ kind: 'readConfigFile', ...input }),
  readCommandOutput: (input) => command({ kind: 'readCommandOutput', ...input }),
  readToolAnswer: (input) => command({ kind: 'readToolAnswer', ...input }),
  // By id alone: main finds the resource itself.
  readResource: (input) => command({ kind: 'readResource', ...input }),
  // By id alone; both schemas are strict.
  drawResource: (input) => command({ kind: 'drawResource', resourceId: input.resourceId }),
  revealResource: (input) => command({ kind: 'revealResource', resourceId: input.resourceId }),
  documents: () => command({ kind: 'documents' }),
  openDocument: (input) => command({ kind: 'openDocument', id: input.id }),
  documentNow: (input) => command({ kind: 'documentNow', id: input.id }),
  // Paths a message wrote, named by their text: main resolves, opens or shows them.
  resolveMessagePaths: (input) =>
    command({
      kind: 'resolveMessagePaths',
      sessionId: input.sessionId,
      texts: [...input.texts],
    }),
  openMessagePath: (input) =>
    command({
      kind: 'openMessagePath',
      sessionId: input.sessionId,
      text: input.text,
      ...(input.panel ? { panel: true } : {}),
    }),
  revealMessagePath: (input) =>
    command({
      kind: 'revealMessagePath',
      sessionId: input.sessionId,
      text: input.text,
    }),
  // The files kept in one scope: a tree, one conversation or one piece.
  filesKept: (input) => command({ kind: 'filesKept', ...input }),
  filesLibrary: (request) => command({ kind: 'filesLibrary', request }),
  teamProfileGraph: (request) => command({ kind: 'teamProfileGraph', request }),
  searchWork: (input) => command({ kind: 'searchWork', ...input }),
  readChildWork: (input) => command({ kind: 'readChildWork', ...input }),
  readChildState: (input) => command({ kind: 'readChildState', ...input }),
  sendToChild: (input) => command({ kind: 'sendToChild', ...input }),
  earlierHistory: (input) => command({ kind: 'earlierHistory', ...input }),
  targetHistory: (input) => command({ kind: 'targetHistory', ...input }),
  latestHistory: (input) => command({ kind: 'latestHistory', ...input }),
  capabilities: () => command({ kind: 'capabilities' }),
  providerCatalogue: () => command({ kind: 'providerCatalogue' }),
  providerConnections: () => command({ kind: 'providerConnections' }),
  connectionKinds: (provider) => command({ kind: 'connectionKinds', provider }),
  connectionViews: (provider) => command({ kind: 'connectionViews', provider }),
  updateProviderConnection: (input) => command({ kind: 'updateProviderConnection', ...input }),
  profiles: () => command({ kind: 'profiles' }),
  createAgent: (input) => command({ kind: 'createAgent', ...input }),
  agentIdentities: () => command({ kind: 'agentIdentities' }),
  setAgentProvider: (input) => command({ kind: 'setAgentProvider', ...input }),
  setAgentDisplayName: (input) => command({ kind: 'setAgentDisplayName', ...input }),
  readConversationIdentity: (input) => command({ kind: 'readConversationIdentity', ...input }),
  readConversationIdentities: ({ sessionIds }) =>
    command({ kind: 'readConversationIdentities', sessionIds: [...sessionIds] }),
  readConversationTasks: ({ sessionId, cursor }) =>
    command({ kind: 'readConversationTasks', sessionId, cursor }),
  readAllConversationTasks: ({ sessionId, filter, text, cursor }) =>
    command({ kind: 'readAllConversationTasks', sessionId, filter, text, cursor }),
  readConversationTitleHistory: ({ sessionId, before }) =>
    command({
      kind: 'readConversationTitleHistory',
      sessionId,
      before:
        before === undefined
          ? undefined
          : { generation: before.generation, ordinal: before.ordinal },
    }),
  renameConversation: (input) => command({ kind: 'renameConversation', ...input }),
  setCurrentRules: (input) => command({ kind: 'setCurrentRules', ...input }),
  takeBackWork: (input) => command({ kind: 'takeBackWork', ...input }),
  closeWork: (input) => command({ kind: 'closeWork', ...input }),
  modelList: (input) => command({ kind: 'modelList', ...input }),
  addHandAddedModel: (input) => command({ kind: 'addHandAddedModel', ...input }),
  deleteHandAddedModel: (input) => command({ kind: 'deleteHandAddedModel', ...input }),
  apiKeyStatus: (input) => command({ kind: 'apiKeyStatus', ...input }),
  setApiKey: (input) => command({ kind: 'setApiKey', ...input }),
  removeApiKey: (input) => command({ kind: 'removeApiKey', ...input }),
  checkApiKey: (input) => command({ kind: 'checkApiKey', ...input }),
  addProviderConnection: (input) => command({ kind: 'addProviderConnection', ...input }),
  addServerConnection: (input) => command({ kind: 'addServerConnection', ...input }),
  removeProviderConnection: (input) => command({ kind: 'removeProviderConnection', ...input }),
  providerVersions: (tryStarting) =>
    command({ kind: 'providerVersions', ...(tryStarting && { tryStarting }) }),
  keptRules: (connectionId) =>
    command({ kind: 'keptRules', ...(connectionId === undefined ? {} : { connectionId }) }),
  removeKeptRule: (input) =>
    command({
      kind: 'removeKeptRule',
      provider: input.provider,
      file: input.file,
      kept: input.kept,
      ...(input.connectionId === undefined ? {} : { connectionId: input.connectionId }),
    }),
  providerSetup: () => command({ kind: 'providerSetup' }),
  providerUsage: () => command({ kind: 'providerUsage' }),
  providerResources: () => command({ kind: 'providerResources' }),
  removeAgent: (input) => command({ kind: 'removeAgent', ...input }),
  archiveConversation: (input) => command({ kind: 'archiveConversation', ...input }),
  restoreConversation: (input) => command({ kind: 'restoreConversation', ...input }),
  checkDeleteConversation: (input) => command({ kind: 'checkDeleteConversation', ...input }),
  // Copied so only a plain array crosses the bridge.
  deleteConversation: (input) =>
    command({
      kind: 'deleteConversation',
      sessionId: input.sessionId,
      parts: [...input.parts],
    }),
  instructAgent: (input) => command({ kind: 'instructAgent', ...input }),
  agentInstructions: (input) => command({ kind: 'agentInstructions', ...input }),
  agentMethods: (input) =>
    command({
      kind: 'agentMethods',
      profileId: input.profileId,
      offset: input.offset,
      limit: input.limit,
    }),
  agentMethodBody: (input) =>
    command({
      kind: 'agentMethodBody',
      profileId: input.profileId,
      key: input.key,
    }),
  agentMethodChanges: (input) =>
    command({
      kind: 'agentMethodChanges',
      profileId: input.profileId,
      offset: input.offset,
      limit: input.limit,
    }),
  removeAgentMethod: (input) =>
    command({
      kind: 'removeAgentMethod',
      profileId: input.profileId,
      selection: {
        key: input.selection.key,
      },
    }),
  undoAgentMethod: (input) =>
    command({
      kind: 'undoAgentMethod',
      profileId: input.profileId,
      changeId: input.changeId,
    }),
  checkInterruptedAgentMethods: (input) =>
    command({
      kind: 'checkInterruptedAgentMethods',
      profileId: input.profileId,
    }),
  agentOwnNotes: (input) => command({ kind: 'agentOwnNotes', ...input }),
  agentOwnNotesUnread: (input) => command({ kind: 'agentOwnNotesUnread', ...input }),
  saveOwnNotes: (input) => command({ kind: 'saveOwnNotes', ...input }),
  undoOwnNotes: (input) => command({ kind: 'undoOwnNotes', ...input }),
  markOwnNotesSeen: (input) => command({ kind: 'markOwnNotesSeen', ...input }),
  agentRulesUnread: (input) => command({ kind: 'agentRulesUnread', ...input }),
  undoAgentRules: (input) => command({ kind: 'undoAgentRules', ...input }),
  markAgentRulesSeen: (input) => command({ kind: 'markAgentRulesSeen', ...input }),
  agentMemory: (input) => command({ kind: 'agentMemory', ...input }),
  whatThisAgentWasGiven: (sessionId) => command({ kind: 'whatThisAgentWasGiven', sessionId }),
  whatTheModelGot: (sessionId, ordinal) => command({ kind: 'whatTheModelGot', sessionId, ordinal }),
  amendAgentMemory: (input) =>
    command({
      kind: 'amendAgentMemory',
      profileId: input.profileId,
      provider: input.provider,
      entry: input.entry,
      act: input.act,
      text: input.text,
    }),
  undoAgentMemory: (input) =>
    command({
      kind: 'undoAgentMemory',
      profileId: input.profileId,
      sourceId: input.sourceId,
    }),
  checkInterruptedMemory: (input) =>
    command({
      kind: 'checkInterruptedMemory',
      profileId: input.profileId,
    }),
  decideInstruction: (input) => command({ kind: 'decideInstruction', ...input }),
  decideMcpServerRequest: (input) => command({ kind: 'decideMcpServerRequest', ...input }),
  registerExternalMcpServer: (input) => command({ kind: 'registerExternalMcpServer', ...input }),
  removeExternalMcpServer: (input) => command({ kind: 'removeExternalMcpServer', ...input }),
  setDefaultApprovalMode: (input) => command({ kind: 'setDefaultApprovalMode', ...input }),

  onLiveness: subscription<SessionLivenessMessage>(RUNTIME_LIVENESS_CHANNEL),

  checkProviderAuth: (input) => command({ kind: 'checkProviderAuth', ...input }),
  reprovisionProviderAuth: (input) => command({ kind: 'reprovisionProviderAuth', ...input }),
  signInProvider: (input) => command({ kind: 'signInProvider', ...input }),
  cancelProviderSignIn: (input) => command({ kind: 'cancelProviderSignIn', ...input }),

  onEvent: subscription<RuntimeEventMessage>(RUNTIME_EVENT_CHANNEL),

  /**
   * Passed through unvalidated: main is the only sender, and each subscriber ignores a
   * subject it does not know.
   */
  onChanged: subscription<RuntimeChangeMessage>(RUNTIME_CHANGED_CHANNEL),

  onProvidersChanged: subscription<ProvidersChangedMessage>(PROVIDERS_CHANGED_CHANNEL),

  /** What an agent is doing moved, and which files were kept. */
  onStates: subscription<RuntimeStatesMessage>(RUNTIME_STATES_CHANNEL),
})

const api = Object.freeze({
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info') as Promise<AppInfo>,
  /** The page's own freeze report, for the stall log; main says what it did with it. */
  recordPagePerformance: (report: PagePerformanceReport): Promise<PageReportAnswer> =>
    ipcRenderer.invoke(RUNTIME_COMMAND_CHANNEL, {
      kind: PAGE_RECEIPT_KIND,
      version: 1,
      sequence: report.sequence,
      visibility: report.visibility,
      samples: report.samples.map((one) => ({
        kind: one.kind,
        startMs: one.startMs,
        durationMs: one.durationMs,
        count: one.count,
        component: one.component,
        attribution: one.attribution,
        input: one.input,
        conversation: one.conversation,
        loadedItems: one.loadedItems,
        fileCount: one.fileCount,
        contextUsed: one.contextUsed,
        ...(one.kind === 'starved'
          ? { timerLateMs: one.timerLateMs, frameLateMs: one.frameLateMs }
          : {}),
      })),
      health:
        report.health === null
          ? null
          : {
              observing: report.health.observing,
              entries: report.health.entries,
              probes: report.health.probes,
            },
      dropped: report.dropped,
    }) as Promise<PageReportAnswer>,
  /** The drafts the last run kept; restoreSavedDrafts says what is dropped or marked missing. */
  savedDrafts: (): Promise<SavedDrafts | null> =>
    ipcRenderer.invoke('app:saved-drafts') as Promise<SavedDrafts | null>,
  /**
   * Takes plain data only: a Vue proxy cannot cross the bridge, so kept-drafts.ts copies
   * the fields out first.
   */
  saveDrafts: (saved: SavedDrafts): Promise<void> =>
    ipcRenderer.invoke('app:save-drafts', saved) as Promise<void>,
  /**
   * The quit's last ask for the book; main is told once this listens, since an earlier ask is lost.
   */
  onLastDraftSave: (listener: () => void): (() => void) => {
    const forward = (): void => listener()
    ipcRenderer.on(LAST_DRAFT_SAVE_CHANNEL, forward)
    ipcRenderer.send('app:answers-last-draft-save')
    return () => {
      ipcRenderer.off(LAST_DRAFT_SAVE_CHANNEL, forward)
    }
  },
  /**
   * The system time zone as main last read it, so times match the menu bar; null until a
   * read succeeds.
   */
  localZone: (): Promise<LocalZone | null> =>
    ipcRenderer.invoke('app:local-zone') as Promise<LocalZone | null>,
  onLocalZone: subscription<LocalZone>(LOCAL_ZONE_MOVED_CHANNEL),
  /** Open the native folder picker for a new conversation's cwd. */
  chooseCwd: (): Promise<ChosenCwd> => ipcRenderer.invoke('app:choose-cwd') as Promise<ChosenCwd>,
  /**
   * Pick a file or folder to hand the agent. cwd sets the outside caption; send checks it
   * again against the session's own cwd.
   */
  chooseAttachment: (input: { cwd?: string } = {}): Promise<ChosenAttachment> =>
    ipcRenderer.invoke('app:choose-attachment', input) as Promise<ChosenAttachment>,
  /**
   * Refresh the outside caption against a folder that changed; a path that cannot be
   * classified keeps its old caption, so send can still refuse it.
   */
  classifyAttachments: (input: { handed: HandedPath[]; cwd?: string }): Promise<HandedPath[]> =>
    ipcRenderer.invoke('app:classify-attachments', input) as Promise<HandedPath[]>,
  /**
   * Only the preload can reach webUtils. '' means the File has no path on this machine
   * (dragged text, a web image); a throw on a non-File means the same.
   */
  pathForDroppedFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  /**
   * The picker's classifier (classifyHandedPath) for dropped paths; unlike
   * classifyAttachments it answers refusals.
   */
  handDroppedPaths: (input: {
    paths: string[]
    files?: SentFile[]
    cwd?: string
  }): Promise<DroppedPathVerdict[]> =>
    ipcRenderer.invoke('app:hand-dropped-paths', input) as Promise<DroppedPathVerdict[]>,
  /** Main reads the clipboard itself, so no bytes cross the bridge; one picture per call. */
  pasteImage: (input: { cwd?: string } = {}): Promise<DroppedPathVerdict> =>
    ipcRenderer.invoke('app:paste-image', input) as Promise<DroppedPathVerdict>,
  /** Null when cancelled. Main opens the picker on the app's exports folder. */
  chooseBundle: (): Promise<string | null> =>
    ipcRenderer.invoke('app:choose-bundle') as Promise<string | null>,
  onNavigate: (listener: (direction: NavigationDirection) => void): (() => void) => {
    const forward = (_event: IpcRendererEvent, direction: unknown): void => {
      if (isNavigationDirection(direction)) listener(direction)
    }
    ipcRenderer.on(APP_NAVIGATE_CHANNEL, forward)
    return () => {
      ipcRenderer.off(APP_NAVIGATE_CHANNEL, forward)
    }
  },
  /** See {@link APP_CLOSING_CHANNEL}. */
  onClosing: (listener: (toUpdate: AfterTheUpdate | false) => void): (() => void) => {
    const forward = (_event: IpcRendererEvent, toUpdate: unknown): void =>
      listener(isAfterTheUpdate(toUpdate) ? toUpdate : false)
    ipcRenderer.on(APP_CLOSING_CHANNEL, forward)
    return () => {
      ipcRenderer.off(APP_CLOSING_CHANNEL, forward)
    }
  },
  ...attentionBridge(ipcRenderer),
  ...phoneAccessBridge(ipcRenderer, process.argv),
  recoveryRetention: Object.freeze({
    read: (): Promise<RetainedRecoveryCopy | null> =>
      ipcRenderer.invoke(RECOVERY_RETENTION_CHANNELS.read) as Promise<RetainedRecoveryCopy | null>,
    deleteNow: (id: string): Promise<void> =>
      ipcRenderer.invoke(RECOVERY_RETENTION_CHANNELS.delete, id),
  } satisfies RecoveryRetentionClient),
  logging: loggingClient((channel, ...args) => ipcRenderer.invoke(channel, ...args)),
  dockLabel: Object.freeze({
    read: (): Promise<DockLabel> =>
      ipcRenderer.invoke(DOCK_LABEL_CHANNELS.read) as Promise<DockLabel>,
    set: (change: DockLabelChange): Promise<DockLabel> =>
      ipcRenderer.invoke(DOCK_LABEL_CHANNELS.set, change) as Promise<DockLabel>,
  }),
  runtime,
  themes: themesBridge(ipcRenderer),
  providerSetup: providerSetupBridge(ipcRenderer),
  plugins: pluginsBridge(ipcRenderer),
  storage: storageBridge(ipcRenderer),
  voice: voiceBridge(ipcRenderer, process.platform),
  updates: Object.freeze({
    read: (): Promise<UpdatesSnapshot> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.read) as Promise<UpdatesSnapshot>,
    checkNow: (): Promise<UpdatesSnapshot> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.checkNow) as Promise<UpdatesSnapshot>,
    set: (change: UpdatesSettingsChange): Promise<UpdatesSnapshot> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.set, change) as Promise<UpdatesSnapshot>,
    download: (): Promise<UpdatesSnapshot> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.download) as Promise<UpdatesSnapshot>,
    restartWhenQuiet: (): Promise<UpdatesSnapshot> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.restartWhenQuiet) as Promise<UpdatesSnapshot>,
    restartPlan: (): Promise<readonly UpdateRestartWorkspace[]> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.restartPlan) as Promise<
        readonly UpdateRestartWorkspace[]
      >,
    restartNow: (): Promise<UpdatesSnapshot> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.restartNow) as Promise<UpdatesSnapshot>,
    cancelRestart: (): Promise<UpdatesSnapshot> =>
      ipcRenderer.invoke(UPDATES_CHANNELS.cancelRestart) as Promise<UpdatesSnapshot>,
    onChanged: subscription<UpdatesSnapshot>(UPDATES_CHANNELS.changed),
  }),
  workspaces: Object.freeze({
    list: (): Promise<WorkspaceRow[]> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.list) as Promise<WorkspaceRow[]>,
    open: (path: string): Promise<WorkspaceOpened> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.open, path) as Promise<WorkspaceOpened>,
    create: (input: NewWorkspace): Promise<WorkspaceOpened> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.create, input) as Promise<WorkspaceOpened>,
    rename: (input: WorkspaceRename): Promise<WorkspaceChanged> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.rename, input) as Promise<WorkspaceChanged>,
    remove: (path: string): Promise<WorkspaceChanged> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.remove, path) as Promise<WorkspaceChanged>,
    checkFolder: (path: string, toMake = false): Promise<WorkspaceFolderVerdict | null> =>
      ipcRenderer.invoke(
        WORKSPACES_CHANNELS.checkFolder,
        path,
        toMake,
      ) as Promise<WorkspaceFolderVerdict | null>,
    folderFor: (name: string): Promise<string> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.folderFor, name) as Promise<string>,
    chooseFolder: (): Promise<string | null> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.chooseFolder) as Promise<string | null>,
    checkDelete: (path: string): Promise<WorkspaceDeleteVerdict> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.checkDelete, path) as Promise<WorkspaceDeleteVerdict>,
    delete: (path: string): Promise<WorkspaceDeleted> =>
      ipcRenderer.invoke(WORKSPACES_CHANNELS.delete, path) as Promise<WorkspaceDeleted>,
  }),
})

contextBridge.exposeInMainWorld('api', api)

export type BrobotApi = typeof api
