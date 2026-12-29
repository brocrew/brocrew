import type {
  AddProviderConnectionInput,
  UpdateProviderConnectionInput,
} from '../provider-connection-edit'
import type { MemoryAmendmentAsked, MemoryCheckAsked, MemoryUndoAsked } from '../agent-memory'
import type { RulesBaseline } from '../agent-rules'
import type {
  ConversationIdentityBatchInput,
  ConversationTitleHistoryInput,
  CurrentRulesInput,
} from '../conversation-title'
import type {
  AllConversationTasksInput,
  ConversationTaskPageInput,
} from '../conversation-task-page'
import type { ExternalMcpServerReach } from '../external-mcp'
import type { HeldMessage } from '../held-messages'
import type { DecideMoveRequestInput } from '../move-contracts'
import type { OwnNoteSave } from '../own-notes'
import type { ProviderModelReadInput, ResolveProviderLaunchInput } from '../provider-launch'
import type { MethodDeleteSelection } from '../saved-method-library'
import type { SkillsRequest } from '../skills-window'
import type { ScheduledOccurrence, ScheduledWorkCancellation } from '../scheduled-work-contract'
import type { ForestScope } from '../the-whole-forest'
import type { WorkUnderAsked } from '../work-under'
import type { NewAgent } from './identity'
import type { ExportAsked, LibraryQuery, SetStarredConversation } from './library'
import type { CheckProviderAuthInput, ProgramToTry, ProviderProfileInput } from './providers'
import type {
  ChildWorkInput,
  FilesKeptScope,
  MessagePathAsk,
  MessagePathPress,
  MessagePathTarget,
  SessionPathTarget,
} from './resources'
import type {
  AnswerActionInput,
  CancelQueuedMessageInput,
  CreateSessionInput,
  EarlierHistoryInput,
  EndPlanModeInput,
  LaunchInput,
  LookInput,
  RespondPermissionInput,
  RespondUserInputInput,
  ResumeInput,
  SendInput,
  SessionInput,
  SetApprovalModeInput,
  SetSessionSettingInput,
  StartAndSendInput,
  StopBackgroundWorkInput,
} from './sessions'
import type { Provider } from '@brobot2/shared'

/** The renderer→main command union — the wire shape `runtimeCommandSchema` validates. */
/**
 * The person's pause over every conversation: read it, pause, resume, pause and interrupt every
 * running turn, or pause and close every conversation.
 */
export type PauseAct = 'read' | 'pause' | 'resume' | 'stopTurns' | 'endProcesses'

export type RuntimeCommand =
  | { kind: 'skills'; request: SkillsRequest }
  | { kind: 'resolveLink'; target: string }
  | ({ kind: 'createSession' } & CreateSessionInput & { readonly answerARefusal?: true })
  | ({ kind: 'send' } & SendInput)
  | ({ kind: 'sendInterrupting' } & SendInput)
  | ({ kind: 'queueMessage' } & SendInput)
  | ({ kind: 'cancelQueuedMessage' } & CancelQueuedMessageInput)
  | ({ kind: 'takeBackAndStop' } & CancelQueuedMessageInput)
  | ({ kind: 'respondPermission' } & RespondPermissionInput)
  | ({ kind: 'respondUserInput' } & RespondUserInputInput)
  | ({ kind: 'answerAction' } & AnswerActionInput)
  | ({ kind: 'decideMoveRequest' } & DecideMoveRequestInput)
  | ({ kind: 'interrupt' } & SessionInput)
  | { kind: 'pause'; act: PauseAct }
  | { kind: 'assistantConversation' }
  | { kind: 'chooseAssistant'; sessionId: string | null }
  | ({ kind: 'stopBackgroundWork' } & StopBackgroundWorkInput)
  | ({ kind: 'close' } & SessionInput)
  | ({ kind: 'refreshConfig' } & SessionInput)
  | ({ kind: 'compact' } & SessionInput)
  | ({ kind: 'setApprovalMode' } & SetApprovalModeInput)
  | ({ kind: 'setSessionSetting' } & SetSessionSettingInput)
  | ({ kind: 'endPlanMode' } & EndPlanModeInput)
  | { kind: 'listResumable' }
  | { kind: 'listUnresumable' }
  | { kind: 'adoptSessions' }
  | ({ kind: 'exportSession' } & ExportAsked)
  | { kind: 'importBundleFile'; path: string }
  | ({ kind: 'resume' } & ResumeInput)
  | ({ kind: 'look' } & LookInput)
  | ({ kind: 'stopLooking' } & SessionInput)
  | ({ kind: 'startAndSend' } & StartAndSendInput)
  /** Answers `false` when there is nothing left to cancel: the launch may have finished already. */
  | ({ kind: 'cancelLaunch' } & LaunchInput)
  /**
   * Parameterless: the asker does not yet know which sessions exist. Answers every
   * session this window owns, already attached.
   */
  | { kind: 'attachOpen' }
  /**
   * Named by id, unlike `attachOpen`, so a take-over is deliberate.
   * Refused unless the conversation has no owner.
   */
  | ({ kind: 'claim' } & SessionInput)
  /**
   * Hands the conversation back to nobody; it keeps running. Refused unless this
   * window owns it and it was started without a window.
   */
  | ({ kind: 'release' } & SessionInput)
  /**
   * Requests only a person may answer, such as a child's permission, which
   * `questionsForAPerson` does not list. No arguments: the answer spans every conversation.
   */
  | { kind: 'decisionsForAPerson' }
  | { kind: 'readLimitsDisplay' }
  /** This run's publisher, named by every stamped answer. */
  | { kind: 'currentEpoch' }
  /** The person's queue under one stamp ({@link PersonsQueueAnswer}). */
  | { kind: 'personsQueue' }
  /** Both halves of the listing under one stamp ({@link ListingAnswer}). */
  | { kind: 'listConversations' }
  | { kind: 'listRecentConversations' }
  /**
   * `from` and `to` are required, with no default. The window is half-open `[from, to)`,
   * so adjacent windows never share a row.
   */
  | { kind: 'digest'; from: number; to: number }
  | { kind: 'recentActivity'; from: number; to: number }
  /** Keyed on the giver: the work this conversation handed out, wherever it went. */
  | { kind: 'workGivenBy'; sessionId: string }
  /**
   * One command, so `readAt` is one moment for every list in it.
   * Answers direct edges only.
   */
  | { kind: 'whoCalledWhom'; sessionId: string }
  /** At most HELD_MESSAGES_PER_READ of them; the answers come in the order asked. */
  | { kind: 'whatBecameOfHeldMessages'; messages: readonly HeldMessage[] }
  /** One command, so the reads it sums share one `readAt`. */
  | { kind: 'readWorkspace' }
  | { kind: 'readScheduledWork' }
  | ({ kind: 'cancelScheduledWork' } & ScheduledWorkCancellation)
  | ({ kind: 'dismissScheduledReminder' } & ScheduledOccurrence)
  | ({ kind: 'claimScheduledReminderToast' } & ScheduledOccurrence)
  | { kind: 'whatIsBeingDone' }
  | { kind: 'whatEachConversationIsWaitingOn' }
  /**
   * One forest reading: the workspace in one window, or the whole top-level tree
   * holding a conversation ({@link ForestReading}).
   */
  | { kind: 'forestReading'; scope: ForestScope }
  /**
   * A later page of a forest reading's nodes — see {@link ForestNodesPage}. `drawn` is every
   * conversation the reading lists, so the page names parents and givers as the reading does.
   */
  | { kind: 'forestNodes'; drawn: string[]; conversations: string[] }
  | ({ kind: 'workUnder' } & WorkUnderAsked)
  /**
   * No arguments: main reads the pids its own adapters hold, so the renderer never names a process.
   */
  | { kind: 'processMemory' }
  | ({ kind: 'listLibrary' } & LibraryQuery)
  | { kind: 'listStarredConversations' }
  | ({ kind: 'setStarredConversation' } & SetStarredConversation)
  | ({ kind: 'importRecordedSession' } & SessionInput)
  | { kind: 'importUserHomeSession'; provider: Provider; providerSessionId: string }
  | { kind: 'rebuildLedger'; sessionId: string }
  | ({ kind: 'readWorkflowOutput' } & SessionInput & { taskId: string })
  // Keyed on an index into the list this session's provider reported, not on a path;
  // see `main/instruction-source.ts`.
  | ({ kind: 'readInstructionSource' } & SessionInput & { index: number })
  // Shows a path in the file manager. Main resolves the target against the session,
  // so the renderer never names the path.
  | ({ kind: 'revealPath' } & SessionInput & { target: SessionPathTarget })
  // The config file's name, as `ProviderConfigFile` gives it, never a path.
  | ({ kind: 'readConfigFile' } & SessionInput & { name: string })
  // Keyed on the tool call id. Reads a buffer the live handle filled, so `null`
  // when no live session holds it.
  | ({ kind: 'readCommandOutput' } & SessionInput & { toolCallId: string })
  // The same key as above. Reads a hold the live handle filled, so a guessed id reaches nothing.
  | ({ kind: 'readToolAnswer' } & SessionInput & { toolCallId: string })
  // No `SessionInput` and no path: a resource id is a row in this app's own table,
  // and main finds the file from it.
  | { kind: 'readResource'; resourceId: string }
  // Draw a kept picture or PDF, or show it in the file manager, by its id: main finds the file from
  // its row.
  | { kind: 'drawResource'; resourceId: string }
  | { kind: 'revealResource'; resourceId: string }
  | { kind: 'documents' }
  | { kind: 'openDocument'; id: string }
  | { kind: 'documentNow'; id: string }
  // Each takes the message's text, not a path; main resolves it on every call.
  | ({ kind: 'resolveMessagePaths' } & MessagePathAsk)
  | ({ kind: 'openMessagePath' } & MessagePathPress)
  | ({ kind: 'revealMessagePath' } & MessagePathTarget)
  | ({ kind: 'filesKept' } & FilesKeptScope)
  | { kind: 'filesLibrary'; request: import('../files-library').FilesLibraryRequest }
  | { kind: 'teamProfileGraph'; request: import('../team-profile-graph').TeamProfileGraphRequest }
  | { kind: 'searchWork'; conversation: string; query: import('../work-search').WorkSearchQuery }
  | ({ kind: 'readChildWork' } & SessionInput & ChildWorkInput)
  // Uses the transcript read's check: a child this session's ledger never reported
  // answers `unknown-agent`.
  | ({ kind: 'readChildState' } & SessionInput & { agentId: string })
  | ({ kind: 'sendToChild' } & SessionInput & { agentId: string; text: string })
  | ({ kind: 'earlierHistory' } & EarlierHistoryInput)
  | ({ kind: 'latestHistory' } & SessionInput)
  | ({
      kind: 'targetHistory'
      target: import('../transcript-target').TranscriptTarget
    } & SessionInput)
  | { kind: 'capabilities' }
  | { kind: 'providerCatalogue' }
  | { kind: 'providerConnections' }
  | { kind: 'connectionKinds'; provider: Provider }
  | { kind: 'connectionViews'; provider?: Provider }
  | ({ kind: 'updateProviderConnection' } & UpdateProviderConnectionInput)
  | ({ kind: 'addProviderConnection' } & AddProviderConnectionInput)
  | { kind: 'addServerConnection'; provider: Provider; name: string; host: string }
  | { kind: 'removeProviderConnection'; provider: Provider; connectionId: string }
  /** The model list a person picks from ({@link ModelList}). Without `profileId`, BroBot's own. */
  | ({ kind: 'modelList' } & ProviderModelReadInput)
  | ({ kind: 'providerLaunchChoices' } & ProviderModelReadInput)
  | ({ kind: 'resolveProviderLaunch' } & ResolveProviderLaunchInput)
  /** Saved unchecked: no provider call is made when it is added. */
  | { kind: 'addHandAddedModel'; provider: Provider; model: string }
  | { kind: 'deleteHandAddedModel'; provider: Provider; model: string }
  /** 🔒 **Where a provider's API key stands** ({@link ApiKeyStatus}) — never the key. */
  | { kind: 'apiKeyStatus'; provider: Provider; connectionId?: string }
  | { kind: 'setApiKey'; provider: Provider; key: string; connectionId?: string }
  | { kind: 'removeApiKey'; provider: Provider; connectionId?: string }
  | { kind: 'checkApiKey'; provider: Provider; connectionId?: string }
  | { kind: 'providerVersions'; tryStarting?: ProgramToTry }
  /** Every rule an *Always allow* kept beyond its conversation, file by file ({@link KeptRules}). */
  | { kind: 'keptRules'; connectionId?: string }
  | {
      kind: 'removeKeptRule'
      provider: Provider
      file: string
      kept: string
      connectionId?: string
    }
  /** How a person puts each provider's own login on this computer ({@link ProviderSetup}). */
  | { kind: 'providerSetup' }
  /** ⚑ **Each provider's newest usage reading, per metered window** ({@link ProviderUsageReading}). */
  | { kind: 'providerUsage' }
  | { kind: 'keptOnThePreviousAccount' }
  | { kind: 'moveToTheCurrentAccount'; connectionId: string }
  /**
   * ⚑ **What the agent processes this app started use, per provider** ({@link ProviderResources}) —
   * measured when asked, at most every five seconds; nothing is measured while nobody asks.
   */
  | { kind: 'providerResources' }
  /**
   * Parameterless: the launcher asks before any session exists. Answers every profile
   * with a provider home, plus the default, which is listed even with nothing on disk.
   */
  | { kind: 'profiles' }
  // Keyed by profile, because a credential belongs to a provider home.
  | ({ kind: 'checkProviderAuth' } & CheckProviderAuthInput)
  | ({ kind: 'reprovisionProviderAuth' } & ProviderProfileInput & { connectionId?: string })
  | ({ kind: 'signInProvider' } & ProviderProfileInput & { connectionId?: string })
  | ({ kind: 'cancelProviderSignIn' } & ProviderProfileInput)
  | { kind: 'agentIdentities' }
  /**
   * The host checks the address speaks MCP before adding the row. No edit verb:
   * changing an address is remove-and-add, which drops its grants.
   */
  | {
      kind: 'registerExternalMcpServer'
      name: string
      url: string
      /**
       * Required, with no default; the schema refuses any word outside the enum rather than folding
       * it.
       */
      reach: ExternalMcpServerReach
    }
  /** Its grants go with it, by the schema's ON DELETE CASCADE. */
  | { kind: 'removeExternalMcpServer'; serverId: string }
  /**
   * Sets the provider this identity's next conversations start on; running ones keep theirs.
   * `null` returns to the app's fallback, and an unknown slug answers `null`.
   */
  | { kind: 'setAgentProvider'; profileId: string; provider: Provider | null }
  /** `null` clears the name, and a blank string folds to it; an unknown slug answers `null`. */
  | { kind: 'setAgentDisplayName'; profileId: string; displayName: string | null }
  | { kind: 'readConversationIdentity'; sessionId: string }
  | ({ kind: 'readConversationIdentities' } & ConversationIdentityBatchInput)
  | ({ kind: 'readConversationTasks' } & ConversationTaskPageInput)
  | ({ kind: 'readAllConversationTasks' } & AllConversationTasksInput)
  | ({ kind: 'readConversationTitleHistory' } & ConversationTitleHistoryInput)
  | { kind: 'renameConversation'; conversation: string; title: string }
  /** Empty text clears a conversation's current rules. */
  | ({ kind: 'setCurrentRules' } & CurrentRulesInput)
  | { kind: 'takeBackWork'; piece: string }
  | { kind: 'closeWork'; piece: string }
  /**
   * Appends a version: `text: ''` saves one with no rules rather than deleting.
   */
  | {
      kind: 'instructAgent'
      profileId: string
      baseline?: RulesBaseline
      text: string
      /** The version this one brings back, or absent for new text. */
      broughtBack?: number
    }
  /** Versions and waiting asks in one read, stamped after both, so they show one moment. */
  | { kind: 'agentInstructions'; profileId: string }
  | { kind: 'agentMethods'; profileId: string; offset?: number; limit?: number }
  | { kind: 'agentMethodBody'; profileId: string; key: string }
  | { kind: 'agentMethodChanges'; profileId: string; offset?: number; limit?: number }
  | { kind: 'removeAgentMethod'; profileId: string; selection: MethodDeleteSelection }
  | { kind: 'undoAgentMethod'; profileId: string; changeId: string }
  | { kind: 'checkInterruptedAgentMethods'; profileId: string }
  | { kind: 'agentOwnNotes'; profileId: string }
  | { kind: 'agentOwnNotesUnread'; profileId: string }
  | ({ kind: 'saveOwnNotes'; profileId: string } & OwnNoteSave)
  | { kind: 'undoOwnNotes'; profileId: string; expectedVersion: number }
  | { kind: 'markOwnNotesSeen'; profileId: string; throughVersion: number }
  | { kind: 'agentRulesUnread'; profileId: string }
  | { kind: 'undoAgentRules'; profileId: string; expectedVersion: number }
  | { kind: 'markAgentRulesSeen'; profileId: string; throughVersion: number }
  /**
   * Reads the memory store live, not as a launch saw it. With `after` or `limit`
   * (at most 100) it pages; with neither, the first twenty.
   */
  | { kind: 'agentMemory'; profileId: string; after?: string; limit?: number }
  | { kind: 'whatThisAgentWasGiven'; sessionId: string }
  /**
   * One message as the model got it ({@link WhatTheModelGot}): the message at that
   * ledger place, or the newest one handed over before it.
   */
  | { kind: 'whatTheModelGot'; sessionId: string; ordinal: number }
  | ({ kind: 'amendAgentMemory' } & MemoryAmendmentAsked)
  | ({ kind: 'undoAgentMemory' } & MemoryUndoAsked)
  | ({ kind: 'checkInterruptedMemory' } & MemoryCheckAsked)
  /** Only a person may decide; any other caller is refused. */
  | { kind: 'decideInstruction'; askId: string; approve: boolean }
  /** Carries only the request's id; what is registered is read from the waiting request. */
  | { kind: 'decideMcpServerRequest'; requestId: string; approve: boolean }
  /**
   * Refused while anything holds the identity (see `whatHoldsIt`); an unknown slug
   * answers `no-such-agent`.
   */
  | { kind: 'removeAgent'; profileId: string }
  /**
   * Archive a conversation and every conversation below it, or bring them back;
   * records and files are kept.
   */
  | { kind: 'archiveConversation'; sessionId: string }
  | { kind: 'restoreConversation'; sessionId: string }
  /** What deleting a conversation would remove, for the person to tick, read before a delete. */
  | { kind: 'checkDeleteConversation'; sessionId: string }
  /** Delete the parts of a conversation the person ticked, by the ids the check gave them. */
  | { kind: 'deleteConversation'; sessionId: string; parts: string[] }
  /** Unlike the agent tool `create_agent`, this writes no standing rules. */
  | ({ kind: 'createAgent' } & NewAgent)
  /**
   * Sets the default only; no existing conversation changes (`setApprovalMode` moves a live one).
   */
  | { kind: 'setDefaultApprovalMode'; mode: 'ask' | 'auto' }

export type RuntimeCommandKind = RuntimeCommand['kind']
