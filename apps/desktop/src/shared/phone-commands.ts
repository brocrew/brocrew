import type { LocalZone } from './local-time'
import type { ThemeChanged } from './theme-library'
import type {
  ProvidersChangedMessage,
  RuntimeChangeMessage,
  RuntimeCommand,
  RuntimeCommandKind,
  RuntimeEventMessage,
  RuntimeStatesMessage,
  SessionLivenessMessage,
} from './runtime-ipc'

/** The commands the phone's page sends; the window's dispatcher checks each one. */
type PhoneCommandKind = Extract<
  RuntimeCommandKind,
  | 'personsQueue'
  | 'listConversations'
  | 'listRecentConversations'
  | 'whatEachConversationIsWaitingOn'
  | 'listStarredConversations'
  | 'readConversationIdentities'
  | 'capabilities'
  | 'currentEpoch'
  | 'attachOpen'
  | 'providerCatalogue'
  | 'providerConnections'
  | 'providerLaunchChoices'
  | 'resolveProviderLaunch'
  | 'addHandAddedModel'
  | 'deleteHandAddedModel'
  | 'connectionKinds'
  | 'connectionViews'
  | 'agentIdentities'
  | 'setDefaultApprovalMode'
  | 'look'
  | 'latestHistory'
  | 'earlierHistory'
  | 'createSession'
  | 'close'
  | 'startAndSend'
  | 'send'
  | 'sendInterrupting'
  | 'queueMessage'
  | 'cancelQueuedMessage'
  | 'takeBackAndStop'
  | 'interrupt'
  | 'cancelLaunch'
  | 'processMemory'
  | 'whatBecameOfHeldMessages'
  | 'answerAction'
  | 'respondPermission'
  | 'respondUserInput'
  | 'decideMoveRequest'
  | 'decideMcpServerRequest'
  | 'decideInstruction'
  | 'takeBackWork'
  | 'closeWork'
  | 'resolveLink'
  | 'resolveMessagePaths'
>

export type PhoneCommand = Extract<RuntimeCommand, { kind: PhoneCommandKind }>

export interface PhoneThemeCommand {
  readonly kind: 'theme'
}

// Every command names the link it was made on; it runs only while that link is open.
export const PHONE_LINK_HEADER = 'X-Phone-Link'

/**
 * Names one press: the link it was made on, then its number there. A phone whose link ended before
 * the answer came asks for it by this name on its next link, so it never says a message was not
 * sent when it was, and never sends one twice.
 */
export const PHONE_PRESS_HEADER = 'X-Phone-Press'

/** The commands a person's press sends. The others only read, and the page reads them again. */
export const PHONE_PRESSES = [
  'addHandAddedModel',
  'deleteHandAddedModel',
  'setDefaultApprovalMode',
  'createSession',
  'close',
  'startAndSend',
  'send',
  'sendInterrupting',
  'queueMessage',
  'cancelQueuedMessage',
  'takeBackAndStop',
  'interrupt',
  'cancelLaunch',
  'answerAction',
  'respondPermission',
  'respondUserInput',
  'decideMoveRequest',
  'decideMcpServerRequest',
  'decideInstruction',
  'takeBackWork',
  'closeWork',
] as const satisfies readonly PhoneCommandKind[]

export type PhoneAnswer = { readonly value?: unknown } | { readonly error: string }

/** The press never reached BroCrew, and can't any more: the link it was made on is over. */
export interface PhonePressLost {
  readonly lost: true
}

export type PhoneNotice =
  // Each link opens with the Mac's zone, so a phone that comes back reads it again.
  | { kind: 'link'; id: string; beat: number; zone: LocalZone | null }
  | { kind: 'beat' }
  | { kind: 'theme'; message: ThemeChanged }
  | { kind: 'zone'; zone: LocalZone }
  | { kind: 'change'; message: RuntimeChangeMessage }
  | { kind: 'providers'; message: ProvidersChangedMessage }
  | { kind: 'event'; message: RuntimeEventMessage }
  | { kind: 'states'; message: RuntimeStatesMessage }
  | { kind: 'liveness'; message: SessionLivenessMessage }
