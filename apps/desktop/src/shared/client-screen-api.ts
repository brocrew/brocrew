import type { RuntimeBridge } from './runtime-ipc'

/**
 * What the runtime screen reads, intends and hears. Every name here is one the screen called on the
 * window's runtime bridge directly, so the screen is routed through the selected client unchanged.
 */
export type ClientScreenApi = Pick<
  RuntimeBridge,
  | 'archiveConversation'
  | 'assistant'
  | 'capabilities'
  | 'closeWork'
  | 'earlierHistory'
  | 'filesKept'
  | 'filesLibrary'
  | 'latestHistory'
  | 'onChanged'
  | 'onEvent'
  | 'onLimitsDisplayChanged'
  | 'onStates'
  | 'onProvidersChanged'
  | 'profiles'
  | 'providerVersions'
  | 'readAllConversationTasks'
  | 'readConversationIdentities'
  | 'readConversationIdentity'
  | 'readConversationTasks'
  | 'readConversationTitleHistory'
  | 'renameConversation'
  | 'setCurrentRules'
  | 'startAssistant'
  | 'switchAssistant'
  | 'searchWork'
  | 'takeBackWork'
  | 'teamProfileGraph'
>
