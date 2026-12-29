import { command, subscription } from './runtime-command'
import type {
  AddProviderConnectionInput,
  UpdatedProviderConnection,
  UpdateProviderConnectionInput,
} from '../shared/provider-connection-edit'
import { loggingClient } from '../shared/logging'
import type { DocumentNow, DocumentOpened, PersonDocument } from '../shared/person-documents'
import type { ResolveProviderLaunchInput, ProviderModelReadInput } from '../shared/provider-launch'
import type { DecideMoveRequestInput, MoveRequestAck } from '../shared/move-contracts'
import type { LedgerWalk, PersonsDecision } from '../shared/question-contracts'
import type { WhatEachConversationIsWaitingOn, WorkGivenOut } from '../shared/task-contracts'
import type {
  ConversationIdentityBatchInput,
  ConversationTitleHistoryInput,
} from '../shared/conversation-title'
import type {
  AllConversationTasksInput,
  ConversationTaskPageInput,
} from '../shared/conversation-task-page'
import type { HandedPath, SentFile } from '../shared/attachment-contracts'
import type { SessionSettingChanged } from '../shared/model-choice-contracts'
import type { ListingAnswer } from '../shared/listing-published'
import { LISTING_POSTED_KIND, type ListingPosting } from '../shared/answer-repeats'
import type { PublicationEpoch } from '../shared/data-version'
import type {
  ScheduledOccurrence,
  ScheduledWorkCancellation,
} from '../shared/scheduled-work-contract'
import type { PersonsQueueAnswer } from '../shared/persons-published'
import { isAfterTheUpdate, type AfterTheUpdate } from '../shared/updates'
import { providerSetupBridge } from './provider-setup'
import type { RulesBaseline } from '../shared/agent-rules'
import type { OwnNoteSave } from '../shared/own-notes'
import {
  RECOVERY_RETENTION_CHANNELS,
  type RetainedRecoveryCopy,
  type RecoveryRetentionClient,
} from '../shared/recovery-retention'
import { pluginsBridge } from './plugins'
import { storageBridge } from './storage'
import { voiceBridge } from './voice'
import { dictationBridge } from './dictation'
import { speakingBridge } from './speaking'
import type { SkillsRequest, SkillsReply } from '../shared/skills-window'
import { attentionBridge } from './attention'
import { phoneAccessBridge } from './phone-access'
import { DOCK_LABEL_CHANNELS, type DockLabel, type DockLabelChange } from '../shared/dock-label'
import {
  APP_NAVIGATE_CHANNEL,
  PRESSED_CHANNEL,
  isNavigationDirection,
  type NavigationDirection,
} from '../shared/app-navigation'
import type { LinkResolution } from '../shared/link-resolution'

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { themesBridge } from './themes'
import { themeBeforePaint } from './theme-before-paint'
import type { AppInfo, ProviderConnection } from '@brobot2/shared'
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
import type { ExternalMcpServerReach, ExternalMcpServerRow } from '../shared/external-mcp'

import {
  LIMITS_DISPLAY_CHANGED_CHANNEL,
  type LimitsDisplayAnswer,
  type LimitsDisplayChanged,
} from '../shared/limits-display'
import type { HeldMessage, HeldMessageFate } from '../shared/held-messages'
import type { WhoCalledWhom } from '../shared/who-called-whom'
import type { WorkspaceReading } from '../shared/workspace-reading'
import type { WhatIsBeingDone } from '../shared/what-is-being-done'

import { forestBridge } from './forest'
import { onAskedOfWindow } from './asked-of-window'
import type { AsksWindow } from '../shared/asked-of-window'
import type { DigestReading } from '../shared/digest'
import type { RecentActivityReading } from '../shared/recent-activity'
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
  type AdoptionReport,
  type ProvidersChangedMessage,
  type RuntimeStatesMessage,
  type ProcessMemory,
  type AnswerAck,
  type ApprovalModeDisclosure,
  type AuthState,
  type RuntimeChangeMessage,
  type ProviderAnswerAck,
  type ProviderProfileInput,
  type CheckProviderAuthInput,
  type ProgramToTry,
  type ProviderSignInResult,
  type ReprovisionOutcome,
  type CreateSessionInput,
  type ExportAsked,
  type ExportedSession,
  type EarlierHistoryInput,
  type HistoryWindow,
  type ChildWorkInput,
  type ChildSendResult,
  type ChildStateResult,
  type ChildWorkResult,
  type ResourceReading,
  type ResourceDrawing,
  type ResourceReveal,
  type FilesKeptForWindow,
  type FilesKeptScope,
  type WorkflowOutputResult,
  type InstructionSourceResult,
  type RevealResult,
  type MessagePath,
  type MessagePathAsk,
  type MessagePathPress,
  type MessagePathTarget,
  type OpenMessagePathResult,
  type ConfigFileResult,
  type SessionPathTarget,
  type CommandTail,
  type ToolAnswer,
  type ChosenAttachment,
  type DroppedPathVerdict,
  type ImportedBundle,
  type ImportedFromHome,
  type ImportedRecording,
  type RebuiltLedger,
  type LibraryPage,
  type LibraryQuery,
  type SetStarredConversation,
  type Provider,
  type ProviderCapabilityMap,
  type ProviderConfigInfo,
  type RespondPermissionInput,
  type ResumableSessionInfo,
  type ReleasedSession,
  type ResumedSession,
  type LookInput,
  type ResumeInput,
  type StartAndSendInput,
  type FirstMessageAnswer,
  type LaunchInput,
  type RespondUserInputInput,
  type AnswerActionInput,
  type RuntimeBridge,
  type RuntimeEventMessage,
  type SendInput,
  type CancelQueuedMessageInput,
  type QueueOutcome,
  type SessionLivenessMessage,
  type PauseAct,
  type SessionInput,
  type StopBackgroundWorkInput,
  type EndPlanModeInput,
  type ChosenCwd,
  type SetApprovalModeInput,
  type SetSessionSettingInput,
  type UnresumableSessionInfo,
  type AgentIdentities,
  type AgentIdentity,
  type NewAgent,
  KeptRuleNamed,
} from '../shared/runtime-ipc'
import type {
  MemoryAmendmentAsked,
  MemoryUndoAsked,
  MemoryCheckAsked,
} from '../shared/agent-memory'

type KeyOfConnection = { provider: Provider; connectionId?: string }

/**
 * The renderer sees only the frozen `api` below (contextIsolation and sandbox are on).
 * Forwarders never hand over the IpcRendererEvent, whose sender is privileged.
 * Commands are validated in main.
 */

declare const window: { addEventListener(on: 'click', heard: () => void, first: true): void }

if (process.isMainFrame) {
  themeBeforePaint(ipcRenderer)
  window.addEventListener('click', () => ipcRenderer.send(PRESSED_CHANNEL), true)
}

const runtime: RuntimeBridge = Object.freeze({
  providerLaunchChoices: (input: ProviderModelReadInput) =>
    command({ kind: 'providerLaunchChoices', ...input }),
  resolveProviderLaunch: (input: ResolveProviderLaunchInput) =>
    command({ kind: 'resolveProviderLaunch', ...input }),
  skills: (request: SkillsRequest): Promise<SkillsReply> => command({ kind: 'skills', request }),
  createSession: ((input: CreateSessionInput & { readonly answerARefusal?: true }) =>
    command({ kind: 'createSession', ...input })) as RuntimeBridge['createSession'],

  send: (input: SendInput) => command({ kind: 'send', ...input }),
  sendInterrupting: (input: SendInput) => command({ kind: 'sendInterrupting', ...input }),
  queueMessage: (input: SendInput): Promise<QueueOutcome> =>
    command({ kind: 'queueMessage', ...input }),
  cancelQueuedMessage: (input: CancelQueuedMessageInput): Promise<void> =>
    command({ kind: 'cancelQueuedMessage', ...input }),
  takeBackAndStop: (input: CancelQueuedMessageInput): Promise<void> =>
    command({ kind: 'takeBackAndStop', ...input }),

  respondPermission: (input: RespondPermissionInput): Promise<ProviderAnswerAck> =>
    command({ kind: 'respondPermission', ...input }),

  resolveLink: (target: string): Promise<LinkResolution> =>
    command({ kind: 'resolveLink', target }),
  decideMoveRequest: (input: DecideMoveRequestInput): Promise<MoveRequestAck> =>
    command({ kind: 'decideMoveRequest', ...input }),
  respondUserInput: (input: RespondUserInputInput): Promise<ProviderAnswerAck> =>
    command({ kind: 'respondUserInput', ...input }),
  /** A person's answer to a to-do an agent asked of them. */
  answerAction: (input: AnswerActionInput): Promise<AnswerAck> =>
    command({ kind: 'answerAction', ...input }),

  interrupt: (input: SessionInput): Promise<void> => command({ kind: 'interrupt', ...input }),
  pause: (act: PauseAct): Promise<boolean> => command({ kind: 'pause', act }),
  assistantConversation: (): Promise<string | null> => command({ kind: 'assistantConversation' }),
  chooseAssistant: ({ sessionId }: { sessionId: string | null }): Promise<string | null> =>
    command({ kind: 'chooseAssistant', sessionId }),

  stopBackgroundWork: (input: StopBackgroundWorkInput): Promise<boolean> =>
    command({ kind: 'stopBackgroundWork', ...input }),

  close: (input: SessionInput): Promise<void> => command({ kind: 'close', ...input }),

  compact: (input: SessionInput): Promise<void> => command({ kind: 'compact', ...input }),
  refreshConfig: (input: SessionInput): Promise<ProviderConfigInfo> =>
    command({ kind: 'refreshConfig', ...input }),

  setApprovalMode: (input: SetApprovalModeInput): Promise<ApprovalModeDisclosure> =>
    command({ kind: 'setApprovalMode', ...input }),
  endPlanMode: (input: EndPlanModeInput): Promise<void> =>
    command({ kind: 'endPlanMode', ...input }),
  setSessionSetting: (input: SetSessionSettingInput): Promise<SessionSettingChanged> =>
    command({ kind: 'setSessionSetting', ...input }),

  listResumable: (): Promise<ResumableSessionInfo[]> => command({ kind: 'listResumable' }),
  listUnresumable: (): Promise<UnresumableSessionInfo[]> => command({ kind: 'listUnresumable' }),
  adoptSessions: (): Promise<AdoptionReport> => command({ kind: 'adoptSessions' }),
  exportSession: (input: ExportAsked): Promise<ExportedSession> =>
    command({ kind: 'exportSession', ...input }),
  importBundleFile: (input: { path: string }): Promise<ImportedBundle> =>
    command({ kind: 'importBundleFile', ...input }),

  resume: (input: ResumeInput): Promise<ResumedSession> => command({ kind: 'resume', ...input }),
  /** Draws one conversation in this window and starts nothing. */
  look: (input: LookInput): Promise<ResumedSession> => command({ kind: 'look', ...input }),
  stopLooking: (input: SessionInput): Promise<void> => command({ kind: 'stopLooking', ...input }),
  /** A first message from a conversation's view, and the start it causes. */
  startAndSend: (input: StartAndSendInput): Promise<FirstMessageAnswer> =>
    command({ kind: 'startAndSend', ...input }),
  cancelLaunch: (input: LaunchInput): Promise<boolean> =>
    command({ kind: 'cancelLaunch', ...input }),
  attachOpen: (): Promise<ResumedSession[]> => command({ kind: 'attachOpen' }),
  /** Take over a conversation nobody owns. */
  claim: (input: SessionInput): Promise<ResumedSession> => command({ kind: 'claim', ...input }),
  /** Hand a conversation back to nobody. */
  release: (input: SessionInput): Promise<ReleasedSession> =>
    command({ kind: 'release', ...input }),
  decisionsForAPerson: (): Promise<LedgerWalk<PersonsDecision>> =>
    command({ kind: 'decisionsForAPerson' }),
  readLimitsDisplay: (): Promise<LimitsDisplayAnswer> => command({ kind: 'readLimitsDisplay' }),
  onLimitsDisplayChanged: (listener: (message: LimitsDisplayChanged) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, message: LimitsDisplayChanged): void =>
      listener(message)
    ipcRenderer.on(LIMITS_DISPLAY_CHANGED_CHANNEL, handler)
    return () => ipcRenderer.removeListener(LIMITS_DISPLAY_CHANGED_CHANNEL, handler)
  },
  /** This run's publisher, which every stamped answer and notice names. */
  currentEpoch: (): Promise<PublicationEpoch> => command({ kind: 'currentEpoch' }),
  /** The person's queue as one stamped publication: eight parts, each with its own coverage. */
  personsQueue: (): Promise<PersonsQueueAnswer> => command({ kind: 'personsQueue' }),
  /** Both halves of the listing as one stamped publication. */
  listConversations: (): Promise<ListingAnswer> => command({ kind: 'listConversations' }),
  // Outside the command map: main reads it as `listConversations` and posts what that answers.
  listConversationsPosted: (restart?: true): Promise<ListingPosting> =>
    ipcRenderer.invoke(RUNTIME_COMMAND_CHANNEL, {
      kind: LISTING_POSTED_KIND,
      ...(restart === undefined ? {} : { restart }),
    }) as Promise<ListingPosting>,
  listRecentConversations: () => command({ kind: 'listRecentConversations' }),
  workGivenBy: (input: { sessionId: string }): Promise<LedgerWalk<WorkGivenOut>> =>
    command({
      kind: 'workGivenBy',
      sessionId: input.sessionId,
    }),
  whoCalledWhom: (input: { sessionId: string }): Promise<WhoCalledWhom> =>
    command({
      kind: 'whoCalledWhom',
      sessionId: input.sessionId,
    }),
  whatBecameOfHeldMessages: (input: {
    messages: readonly HeldMessage[]
  }): Promise<readonly HeldMessageFate[]> =>
    command({
      kind: 'whatBecameOfHeldMessages',
      messages: input.messages.map(({ to, messageId }) => ({ to, messageId })),
    }),
  readWorkspace: (): Promise<WorkspaceReading> => command({ kind: 'readWorkspace' }),
  readScheduledWork: () => command({ kind: 'readScheduledWork' }),
  cancelScheduledWork: (input: ScheduledWorkCancellation) =>
    command({ kind: 'cancelScheduledWork', ...input }),
  dismissScheduledReminder: (input: ScheduledOccurrence) =>
    command({ kind: 'dismissScheduledReminder', ...input }),
  claimScheduledReminderToast: (input: ScheduledOccurrence) =>
    command({ kind: 'claimScheduledReminderToast', ...input }),
  whatIsBeingDone: (): Promise<WhatIsBeingDone> => command({ kind: 'whatIsBeingDone' }),
  whatEachConversationIsWaitingOn: (): Promise<WhatEachConversationIsWaitingOn> =>
    command({
      kind: 'whatEachConversationIsWaitingOn',
    }),
  ...forestBridge,
  processMemory: (): Promise<ProcessMemory> => command({ kind: 'processMemory' }),
  recentActivity: (input: { from: number; to: number }): Promise<RecentActivityReading> =>
    command({
      kind: 'recentActivity',
      from: input.from,
      to: input.to,
    }),
  digest: (from: number, to: number): Promise<DigestReading> =>
    command({ kind: 'digest', from, to }),

  listLibrary: (input: LibraryQuery): Promise<LibraryPage> =>
    command({ kind: 'listLibrary', ...input }),
  listStarredConversations: () => command({ kind: 'listStarredConversations' }),
  setStarredConversation: ({ target: selection, starred }: SetStarredConversation) => {
    const target =
      'recordId' in selection
        ? { recordId: selection.recordId }
        : { provider: selection.provider, providerSessionId: selection.providerSessionId }
    return command({ kind: 'setStarredConversation', target, starred })
  },
  /** Fill in one recorded conversation's prior messages from its own provider file. */
  importRecordedSession: (input: SessionInput): Promise<ImportedRecording> =>
    command({ kind: 'importRecordedSession', ...input }),
  importUserHomeSession: (input: {
    provider: Provider
    providerSessionId: string
  }): Promise<ImportedFromHome> => command({ kind: 'importUserHomeSession', ...input }),
  rebuildLedger: (input: SessionInput): Promise<RebuiltLedger> =>
    command({ kind: 'rebuildLedger', ...input }),

  readWorkflowOutput: (input: SessionInput & { taskId: string }): Promise<WorkflowOutputResult> =>
    command({ kind: 'readWorkflowOutput', ...input }),
  // One instruction file the provider reported, by its index.
  readInstructionSource: (
    input: SessionInput & { index: number },
  ): Promise<InstructionSourceResult> => command({ kind: 'readInstructionSource', ...input }),
  // Reveal a path in the file manager; the renderer names which one, main holds the path.
  revealPath: (input: SessionInput & { target: SessionPathTarget }): Promise<RevealResult> =>
    command({ kind: 'revealPath', ...input }),
  // One config file, by the name the config gave it, not a path.
  readConfigFile: (input: SessionInput & { name: string }): Promise<ConfigFileResult> =>
    command({ kind: 'readConfigFile', ...input }),
  readCommandOutput: (input: SessionInput & { toolCallId: string }): Promise<CommandTail | null> =>
    command({ kind: 'readCommandOutput', ...input }),
  readToolAnswer: (input: SessionInput & { toolCallId: string }): Promise<ToolAnswer | null> =>
    command({ kind: 'readToolAnswer', ...input }),
  // By id alone: main finds the resource itself.
  readResource: (input: { resourceId: string }): Promise<ResourceReading> =>
    command({ kind: 'readResource', ...input }),
  // By id alone; both schemas are strict.
  drawResource: (input: { resourceId: string }): Promise<ResourceDrawing> =>
    command({ kind: 'drawResource', resourceId: input.resourceId }),
  revealResource: (input: { resourceId: string }): Promise<ResourceReveal> =>
    command({ kind: 'revealResource', resourceId: input.resourceId }),
  documents: (): Promise<readonly PersonDocument[]> => command({ kind: 'documents' }),
  openDocument: (input: { id: string }): Promise<DocumentOpened> =>
    command({ kind: 'openDocument', id: input.id }),
  documentNow: (input: { id: string }): Promise<DocumentNow> =>
    command({ kind: 'documentNow', id: input.id }),
  // Paths a message wrote, named by their text: main resolves, opens or shows them.
  resolveMessagePaths: (input: MessagePathAsk): Promise<MessagePath[]> =>
    command({
      kind: 'resolveMessagePaths',
      sessionId: input.sessionId,
      texts: [...input.texts],
    }),
  openMessagePath: (input: MessagePathPress): Promise<OpenMessagePathResult> =>
    command({
      kind: 'openMessagePath',
      sessionId: input.sessionId,
      text: input.text,
      ...(input.panel ? { panel: true } : {}),
    }),
  revealMessagePath: (input: MessagePathTarget): Promise<RevealResult> =>
    command({
      kind: 'revealMessagePath',
      sessionId: input.sessionId,
      text: input.text,
    }),
  // The files kept in one scope: a tree, one conversation or one piece.
  filesKept: (input: FilesKeptScope): Promise<FilesKeptForWindow> =>
    command({ kind: 'filesKept', ...input }),
  filesLibrary: (request: import('../shared/files-library').FilesLibraryRequest) =>
    command({ kind: 'filesLibrary', request }),
  teamProfileGraph: (request: import('../shared/team-profile-graph').TeamProfileGraphRequest) =>
    command({ kind: 'teamProfileGraph', request }),
  searchWork: (input: {
    conversation: string
    query: import('../shared/work-search').WorkSearchQuery
  }) => command({ kind: 'searchWork', ...input }),
  readChildWork: (input: SessionInput & ChildWorkInput): Promise<ChildWorkResult> =>
    command({ kind: 'readChildWork', ...input }),
  readChildState: (input: SessionInput & { agentId: string }): Promise<ChildStateResult> =>
    command({ kind: 'readChildState', ...input }),
  sendToChild: (
    input: SessionInput & { agentId: string; text: string },
  ): Promise<ChildSendResult> => command({ kind: 'sendToChild', ...input }),
  earlierHistory: (input: EarlierHistoryInput): Promise<HistoryWindow> =>
    command({ kind: 'earlierHistory', ...input }),
  targetHistory: (input: Parameters<RuntimeBridge['targetHistory']>[0]) =>
    command({ kind: 'targetHistory', ...input }),
  latestHistory: (input: SessionInput): Promise<HistoryWindow> =>
    command({ kind: 'latestHistory', ...input }),
  capabilities: (): Promise<ProviderCapabilityMap> => command({ kind: 'capabilities' }),
  providerCatalogue: () => command({ kind: 'providerCatalogue' }),
  providerConnections: (): Promise<readonly ProviderConnection[]> =>
    command({ kind: 'providerConnections' }),
  connectionKinds: (provider: Provider) => command({ kind: 'connectionKinds', provider }),
  connectionViews: (provider?: Provider) => command({ kind: 'connectionViews', provider }),
  updateProviderConnection: (
    input: UpdateProviderConnectionInput,
  ): Promise<UpdatedProviderConnection> => command({ kind: 'updateProviderConnection', ...input }),
  profiles: (): Promise<string[]> => command({ kind: 'profiles' }),
  createAgent: (input: NewAgent): Promise<AgentIdentity> =>
    command({ kind: 'createAgent', ...input }),
  agentIdentities: (): Promise<AgentIdentities> => command({ kind: 'agentIdentities' }),
  setAgentProvider: (input: { profileId: string; provider: Provider | null }) =>
    command({ kind: 'setAgentProvider', ...input }),
  setAgentDisplayName: (input: { profileId: string; displayName: string | null }) =>
    command({ kind: 'setAgentDisplayName', ...input }),
  readConversationIdentity: (input: SessionInput) =>
    command({ kind: 'readConversationIdentity', ...input }),
  readConversationIdentities: ({ sessionIds }: ConversationIdentityBatchInput) =>
    command({ kind: 'readConversationIdentities', sessionIds: [...sessionIds] }),
  readConversationTasks: ({ sessionId, cursor }: ConversationTaskPageInput) =>
    command({ kind: 'readConversationTasks', sessionId, cursor }),
  readAllConversationTasks: ({ sessionId, filter, text, cursor }: AllConversationTasksInput) =>
    command({ kind: 'readAllConversationTasks', sessionId, filter, text, cursor }),
  readConversationTitleHistory: ({ sessionId, before }: ConversationTitleHistoryInput) =>
    command({
      kind: 'readConversationTitleHistory',
      sessionId,
      before:
        before === undefined
          ? undefined
          : { generation: before.generation, ordinal: before.ordinal },
    }),
  renameConversation: (input: { conversation: string; title: string }) =>
    command({ kind: 'renameConversation', ...input }),
  setCurrentRules: (input: { conversation: string; text: string }) =>
    command({ kind: 'setCurrentRules', ...input }),
  takeBackWork: (input: { piece: string }) => command({ kind: 'takeBackWork', ...input }),
  closeWork: (input: { piece: string }) => command({ kind: 'closeWork', ...input }),
  modelList: (input: ProviderModelReadInput) => command({ kind: 'modelList', ...input }),
  addHandAddedModel: (input: { provider: Provider; model: string }) =>
    command({ kind: 'addHandAddedModel', ...input }),
  deleteHandAddedModel: (input: { provider: Provider; model: string }) =>
    command({ kind: 'deleteHandAddedModel', ...input }),
  apiKeyStatus: (input: KeyOfConnection) => command({ kind: 'apiKeyStatus', ...input }),
  setApiKey: (input: KeyOfConnection & { key: string }) => command({ kind: 'setApiKey', ...input }),
  removeApiKey: (input: KeyOfConnection) => command({ kind: 'removeApiKey', ...input }),
  checkApiKey: (input: KeyOfConnection) => command({ kind: 'checkApiKey', ...input }),
  addProviderConnection: (input: AddProviderConnectionInput) =>
    command({ kind: 'addProviderConnection', ...input }),
  addServerConnection: (input: { provider: Provider; name: string; host: string }) =>
    command({ kind: 'addServerConnection', ...input }),
  removeProviderConnection: (input: { provider: Provider; connectionId: string }) =>
    command({ kind: 'removeProviderConnection', ...input }),
  providerVersions: (tryStarting?: ProgramToTry) =>
    command({ kind: 'providerVersions', ...(tryStarting && { tryStarting }) }),
  keptRules: (connectionId?: string) =>
    command({ kind: 'keptRules', ...(connectionId === undefined ? {} : { connectionId }) }),
  removeKeptRule: (input: KeptRuleNamed) =>
    command({
      kind: 'removeKeptRule',
      provider: input.provider,
      file: input.file,
      kept: input.kept,
      ...(input.connectionId === undefined ? {} : { connectionId: input.connectionId }),
    }),
  providerSetup: () => command({ kind: 'providerSetup' }),
  providerUsage: () => command({ kind: 'providerUsage' }),
  keptOnThePreviousAccount: () => command({ kind: 'keptOnThePreviousAccount' }),
  moveToTheCurrentAccount: (input: { readonly connectionId: string }) =>
    command({ kind: 'moveToTheCurrentAccount', connectionId: input.connectionId }),
  providerResources: () => command({ kind: 'providerResources' }),
  removeAgent: (input: { profileId: string }) => command({ kind: 'removeAgent', ...input }),
  archiveConversation: (input: { sessionId: string }) =>
    command({ kind: 'archiveConversation', ...input }),
  restoreConversation: (input: { sessionId: string }) =>
    command({ kind: 'restoreConversation', ...input }),
  checkDeleteConversation: (input: { sessionId: string }) =>
    command({ kind: 'checkDeleteConversation', ...input }),
  // Copied so only a plain array crosses the bridge.
  deleteConversation: (input: { sessionId: string; parts: string[] }) =>
    command({
      kind: 'deleteConversation',
      sessionId: input.sessionId,
      parts: [...input.parts],
    }),
  instructAgent: (input: {
    profileId: string
    text: string
    broughtBack?: number
    baseline?: RulesBaseline
  }) => command({ kind: 'instructAgent', ...input }),
  agentInstructions: (input: { profileId: string }) =>
    command({ kind: 'agentInstructions', ...input }),
  agentMethods: (input: Parameters<RuntimeBridge['agentMethods']>[0]) =>
    command({
      kind: 'agentMethods',
      profileId: input.profileId,
      offset: input.offset,
      limit: input.limit,
    }),
  agentMethodBody: (input: Parameters<RuntimeBridge['agentMethodBody']>[0]) =>
    command({
      kind: 'agentMethodBody',
      profileId: input.profileId,
      key: input.key,
    }),
  agentMethodChanges: (input: Parameters<RuntimeBridge['agentMethodChanges']>[0]) =>
    command({
      kind: 'agentMethodChanges',
      profileId: input.profileId,
      offset: input.offset,
      limit: input.limit,
    }),
  removeAgentMethod: (input: Parameters<RuntimeBridge['removeAgentMethod']>[0]) =>
    command({
      kind: 'removeAgentMethod',
      profileId: input.profileId,
      selection: {
        key: input.selection.key,
      },
    }),
  undoAgentMethod: (input: Parameters<RuntimeBridge['undoAgentMethod']>[0]) =>
    command({
      kind: 'undoAgentMethod',
      profileId: input.profileId,
      changeId: input.changeId,
    }),
  checkInterruptedAgentMethods: (
    input: Parameters<RuntimeBridge['checkInterruptedAgentMethods']>[0],
  ) =>
    command({
      kind: 'checkInterruptedAgentMethods',
      profileId: input.profileId,
    }),
  agentOwnNotes: (input: { profileId: string }) => command({ kind: 'agentOwnNotes', ...input }),
  agentOwnNotesUnread: (input: { profileId: string }) =>
    command({ kind: 'agentOwnNotesUnread', ...input }),
  saveOwnNotes: (input: { profileId: string } & OwnNoteSave) =>
    command({ kind: 'saveOwnNotes', ...input }),
  undoOwnNotes: (input: { profileId: string; expectedVersion: number }) =>
    command({ kind: 'undoOwnNotes', ...input }),
  markOwnNotesSeen: (input: { profileId: string; throughVersion: number }) =>
    command({ kind: 'markOwnNotesSeen', ...input }),
  agentRulesUnread: (input: { profileId: string }) =>
    command({ kind: 'agentRulesUnread', ...input }),
  undoAgentRules: (input: { profileId: string; expectedVersion: number }) =>
    command({ kind: 'undoAgentRules', ...input }),
  markAgentRulesSeen: (input: { profileId: string; throughVersion: number }) =>
    command({ kind: 'markAgentRulesSeen', ...input }),
  agentMemory: (input: { profileId: string; after?: string; limit?: number }) =>
    command({ kind: 'agentMemory', ...input }),
  whatThisAgentWasGiven: (sessionId: string) =>
    command({ kind: 'whatThisAgentWasGiven', sessionId }),
  whatTheModelGot: (sessionId: string, ordinal: number) =>
    command({ kind: 'whatTheModelGot', sessionId, ordinal }),
  amendAgentMemory: (input: MemoryAmendmentAsked) =>
    command({
      kind: 'amendAgentMemory',
      profileId: input.profileId,
      provider: input.provider,
      entry: input.entry,
      act: input.act,
      text: input.text,
    }),
  undoAgentMemory: (input: MemoryUndoAsked) =>
    command({
      kind: 'undoAgentMemory',
      profileId: input.profileId,
      sourceId: input.sourceId,
    }),
  checkInterruptedMemory: (input: MemoryCheckAsked) =>
    command({
      kind: 'checkInterruptedMemory',
      profileId: input.profileId,
    }),
  decideInstruction: (input: { askId: string; approve: boolean }) =>
    command({ kind: 'decideInstruction', ...input }),
  decideMcpServerRequest: (input: { requestId: string; approve: boolean }) =>
    command({ kind: 'decideMcpServerRequest', ...input }),
  registerExternalMcpServer: (input: {
    name: string
    url: string
    reach: ExternalMcpServerReach
  }): Promise<ExternalMcpServerRow> => command({ kind: 'registerExternalMcpServer', ...input }),
  removeExternalMcpServer: (input: { serverId: string }): Promise<boolean> =>
    command({ kind: 'removeExternalMcpServer', ...input }),
  setDefaultApprovalMode: (input: {
    mode: 'ask' | 'auto'
  }): Promise<{ defaultApprovalMode: 'ask' | 'auto' }> =>
    command({ kind: 'setDefaultApprovalMode', ...input }),

  onLiveness: subscription<SessionLivenessMessage>(RUNTIME_LIVENESS_CHANNEL),

  checkProviderAuth: (input: CheckProviderAuthInput): Promise<AuthState> =>
    command({ kind: 'checkProviderAuth', ...input }),
  reprovisionProviderAuth: (input: ProviderProfileInput): Promise<ReprovisionOutcome> =>
    command({ kind: 'reprovisionProviderAuth', ...input }),
  signInProvider: (input: ProviderProfileInput): Promise<ProviderSignInResult> =>
    command({ kind: 'signInProvider', ...input }),
  cancelProviderSignIn: (input: ProviderProfileInput): Promise<void> =>
    command({ kind: 'cancelProviderSignIn', ...input }),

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
  onAskedOfWindow: (open: AsksWindow): (() => void) => onAskedOfWindow(ipcRenderer, open),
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
  dictation: dictationBridge(ipcRenderer),
  speaking: speakingBridge(ipcRenderer),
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
