import type { HandedPath } from '../../../shared/attachment-contracts'
import type {
  CreateSessionInput,
  LaunchRefusal,
  Provider,
  ProviderCapabilityMap,
  ProviderProgram,
} from '../../../shared/runtime-ipc'
import type { ListedConversation } from './conversation-list'
import type { DraftHanding } from './drafts'
import type { LaunchChoices } from './launch-choices'
import type { ModelLists } from './model-lists'
import { sessionFacets } from './agent-state'

/** The header's facts before any conversation exists: nothing is running yet. */
export const LAUNCHER_FACETS = sessionFacets({
  phase: null,
  status: null,
  activity: null,
  streaming: false,
  liveness: null,
})

/** A start that goes on while its page is used for another conversation. */
export interface StartBehind {
  readonly key: string
  readonly connectionId: string | undefined
}

export interface NewConversationProps {
  /** The phone uses the same creation form in its touch layout. */
  touch?: boolean
  team?: { profileId: string; name: string }
  busy: boolean
  behind?: readonly StartBehind[]
  error: string | null
  recent?: readonly ListedConversation[] | null
  /** Why the conversation list could not be read, or `null`. */
  recentError?: string | null
  /**
   * Main's refusal for this surface's last start; null or absent when it gave none.
   * See {@link theCheckCanSayMore}.
   */
  refusedAs?: LaunchRefusal | null
  /** What a program printed as that start failed, for Details. */
  errorDetail?: string | null

  /** Typed here and not yet sent; its own draft slot, as there is no session id yet. */
  draft: string
  submit?: (
    input: CreateSessionInput & { profileId: string },
    text: string,
    attachments: HandedPath[],
  ) => Promise<void>
  /**
   * Owned by the caller in this surface's draft slot, like `draft`, so it outlives this
   * surface. Required so a missing binding fails typechecking instead of silently.
   */
  handing: DraftHanding
  providerReadiness?: Readonly<Partial<Record<Provider, boolean | null>>> | null
  defaultProvider: Provider
  /** The connection used last, which the page starts on once it has been read. */
  lastUsedConnection?: string
  /** Null means the person's approval default has not been read; it must not display as Ask. */
  defaultApprovalMode: 'ask' | 'auto' | null
  approvalDefaultChosen?: boolean
  /** `null` until the capability fetch returns; nothing is offered on a guess meanwhile. */
  capabilities: ProviderCapabilityMap | null
  /**
   * Each provider's program as read by the screen above; a notice shows when the default
   * provider's standing warns ({@link A_STANDING_WARNS}).
   */
  programs?: Readonly<Partial<Record<Provider, ProviderProgram>>> | null
  /** Injectable for tests; defaults to the window's `useModelLists()`. */
  lists?: ModelLists
  /**
   * Held by the screen above, because this surface is torn down when a conversation opens
   * over it.
   */
  choices: LaunchChoices
}

export interface NewConversationEmits {
  start: [input: CreateSessionInput, firstMessage: string, attachments: HandedPath[]]
  /** Stop waiting for the launch in flight. */
  cancel: []
  /** Stop a start put behind, by its key. */
  'cancel-behind': [key: string]

  'update:draft': [text: string]
  /**
   * A sign-in or credential copy for this profile ended, succeeded or not; the screen above
   * re-reads its model lists. Not raised for a check.
   */
  'auth-changed': [profileId: string]
  /** Asks for the Providers screen, optionally at one provider. */
  'open-providers': [provider?: Provider]
  /** The whole object, not a patch: the screen above holds it in one ref. */
  'update:choices': [choices: LaunchChoices]
  open: [sessionId: string]
}
