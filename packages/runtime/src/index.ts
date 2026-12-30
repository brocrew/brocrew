export { SUPPORTED_PROVIDERS } from '@brobot2/shared'
export { providerLimitFactSchema } from './events-lifecycle'

export { isTheSamePath } from './built-in-skills'

export { theDefaultByName } from './default-by-name'

export {
  sessionRefSchema,
  serializeSessionRef,
  parseSessionRef,
  type SessionRef,
} from './session-ref'

export {
  permissionDecisionSchema,
  permissionScopeSchema,
  permissionOutcomeSchema,
  userInputResponseSchema,
  PLAN_CONSENTS,
  ALWAYS_HONOURED,
  isAlwaysHonoured,
  publishedOffer,
  answerToForward,
  duplicateAnswerKey,
  isOfferedLabel,
  storedQuestionsParsed,
  type PermissionDecision,
  type PermissionScope,
  type PermissionOutcome,
  type UserInputResponse,
  type UserInputQuestion,
} from './permission'

export { AnswerRefused, answerRefusalOf } from './answer-refused'

export { endsOnlyProviderWork } from './turn-ending-ownership'
export { TurnInProgress, TURN_REFUSED } from './turn-in-progress'
export { RejectedSessionLaunch } from './rejected-session-launch'

export {
  CHANNEL_REFUSALS,
  CHANNEL_REFUSAL_SENTENCES,
  QUESTION_REQUEST_KEYS,
  askedOfTheChannel,
  type ChannelRefusal,
} from './question-channel'

export {
  runtimeEventSchema,
  errorPresentationSchema,
  type ErrorPresentation,
  wrapUnknown,
  boundRaw,
  MAX_UNKNOWN_RAW_BYTES,
  RUNTIME_EVENT_TYPES,
  degradeEvent,
  DEGRADED_LABEL_PREFIX,
  DEGRADED_UNNAMED,
  parseRuntimeEvent,
  type RuntimeEvent,
  type UnknownCategory,
  type DiscardedPayload,
  type ContextReading,
  type ProviderRefusal,
  type ProviderUsageEvent,
  MAX_USAGE_WINDOWS,
  type TurnLimit,
  type ProviderTurnBlock,
  type RefusedOver,
  type ScheduleReceipt,
} from './events'

export {
  workflowAgentState,
  MAX_WORKFLOW_AGENTS,
  MAX_WORKFLOW_DESCRIPTION,
  MAX_WORKFLOW_TEXT,
  type WorkflowPhase,
  type WorkflowAgent,
} from './workflow-run'

export { MAX_BACKGROUND_ID } from './background-work'
export type { BackgroundWork, BackgroundWorkEnding } from './background-work'

export type { CommandTail } from './command-output'
export type { ToolAnswer, ToolAnswerPart } from './tool-answer'
export { isMessageAct } from './message-act'

export type { NotStartedBecause, ScheduledJob } from './scheduled-work'
export { NOT_STARTED_BECAUSE } from './scheduled-work'

export type {
  ProviderCommand,
  ProviderCommandAnswer,
  ProviderCommandSet,
} from './provider-commands'

export { MAX_COMMAND_TEXT, PROVIDER_COMMAND_PREFIX } from './provider-commands'

export {
  boundInventory,
  parametersOf,
  qualifyWith,
  splitQualified,
  MAX_TOOL_TEXT,
  type DeclaredTool,
  type DeclaredToolset,
  type PublishedInventory,
  type PublishedServer,
  type ToolNaming,
  type ToolParameter,
} from './tool-inventory'

export {
  CHILD_STATE_UNKNOWN,
  childInputRefusal,
  childStatusOf,
  type ChildInputOutcome,
  type ChildThreadState,
} from './child-conversation'

export {
  parseUnifiedDiff,
  MAX_FILE_DIFF_BYTES,
  MAX_CHANGED_FILES,
  type FileChange,
} from './file-change'

export {
  boundRecall,
  MAX_RECALL_ENTRIES,
  MAX_RECALL_NOTE,
  MAX_RECALL_PATH,
  MAX_RECALL_THREADS,
  MAX_THREAD_ID,
  type MemoryRecallEntry,
} from './memory-recall'

export { IMAGE_MEDIA_TYPES, imageMediaType } from './image-media-type'
export {
  NOT_THIS_LINUX,
  PROVIDERS_SHOWS_HOW_TO_SIGN_IN,
  serverStepFailed,
  SIGN_IN_REFUSED_HERE,
  WHILE_IT_MOVES,
} from './internal/server-step'

export {
  ResumeError,
  StartRefused,
  startRefusalOf,
  StartFailed,
  startFailureOf,
  transientSetupFailureOf,
  spawnNoWaitClearsOf,
  folderAPersonMustFixOf,
  resolveReasoningEffort,
  type AgentInfo,
  type AgentRuntime,
  type ApprovalMode,
  type EffortChoice,
  type ModelChoice,
  type ReasoningEffort,
  type CompactResult,
  type SessionHandle,
  type StartOptions,
  type TurnProvenance,
  type ResumeOptions,
  type ProviderRuntimeContext,
  type StartPhase,
  type StartPhaseSink,
  type BuiltInSkillsContext,
} from './runtime'

export type { AgentToolAnswer, AgentToolDefinition, AgentToolset } from './agent-tools'

export {
  agentToolStringEnum,
  agentToolHandlerInput,
  filesNamedIn,
  toolArgumentsAtHandler,
  TOOL_PATH_FIELDS,
  TOOL_PATH_LISTS,
} from './agent-tools'

export {
  allProviderCapabilities,
  capabilitiesFor,
  isAvailable,
  type CapabilityState,
  type CapabilityStatus,
  type ProviderCapabilities,
} from './capabilities'

export { buildChildEnv } from './internal/child-env'
export {
  createFreshFile,
  isStillTheFileOpened,
  openNotThroughALink,
  provisionProviderHome,
  withProviderHomeLock,
  isTheSameFile,
  type FileIdentity,
} from './internal/provider-home'

export {
  AuthUnavailableError,
  type AuthHealth,
  type ProviderSetup,
  type ReprovisionOutcome,
} from './internal/auth'

export type { SessionAccount } from './session-account'

export {
  blocksLaunch,
  A_CHECK_NOT_ANSWERED_SAYS,
  signInNotCheckedInTime,
  type AuthState,
} from './auth-state'

export type { LaunchSetting, LaunchSettingValue } from './launch-settings'

export { MAX_SETTINGS_BYTES } from './settings-limits'

export {
  discoverExternalMcpTools,
  ExternalMcpDiscoveryError,
  EXTERNAL_MCP_DISCOVERY_MS,
  type ExternalMcpReach,
} from './external-mcp'

// Export bounded waits so app-layer provider round trips have deadlines, as adapter waits do.
export { DidNotAnswerInTime, didNotAnswerInTime, withDeadline } from './internal/bounded'
export {
  isReasoning,
  MAY_STILL_BE_READING,
  stallNotice,
  unrefTimers,
  type UnrefTimers,
} from './internal/stall-watchdog'

export { SessionMachine } from './internal/session-machine'

export { RequestBroker } from './internal/request-broker'

export type { SessionStatus } from '@brobot2/shared'

export type { ManagedPluginMcpServer } from './managed-plugin-mcp'

export {
  withManagedPluginAttachments,
  StoppedBeforeSend,
  type ManagedPluginAttachment,
} from './managed-plugin-session'
export { ManagedPluginFailure } from './managed-plugin-failure'

export type { ProviderConfigLayout } from './provider-configuration'

export { scheduledRun, type NativeRun } from './native-run'
export { whatItPrinted } from './internal/what-it-printed'
