import type { AgentState, PickOnItsWay } from '../agent-state-contracts'
import type { MailboxKind, PersistedEventInfo, TranscriptEvent } from '../conversation-events'
import type {
  ConversationProviderBlock,
  LastKnownProviderBlock,
} from '../conversation-listing-contracts'
import type { PublicationEpoch } from '../data-version'
import type { UserTurnEvent } from '../human-answer-contracts'
import type { SessionSettingsDisclosure } from '../model-choice-contracts'
import type { WorkAncestry } from '../work-ancestry'
import type { WorkFolderGrant } from '../work-folders'
import type { KeptFile } from './resources'

export interface ProviderLimitHoldReason extends ConversationProviderBlock {
  readonly is: 'provider-limit'
}

/** One conversation on {@link RUNTIME_STATES_CHANNEL}. */
export interface AgentStateMoved {
  /** Current has an explicit value or null; unavailable does not renew a kept value. */
  readonly providerBlock?: ConversationProviderBlock | null
  readonly providerBlockStatus?: 'current' | 'unavailable'
  /** Explicit null retires history; omission is no update. */
  readonly providerBlockLastKnown?: LastKnownProviderBlock | null
  readonly conversation: string
  /** What `get_agent_status` would say of it at the moment it was sent. */
  readonly state: AgentState
}

/**
 * What moved since the last message on {@link RUNTIME_STATES_CHANNEL}; either list may be empty,
 * never both.
 */
export interface RuntimeStatesMessage {
  readonly moved: readonly AgentStateMoved[]
  /** Files kept since the last message, sent after the commit that kept them. */
  readonly kept: readonly KeptFile[]
  /** The publication it was sent at: newer than every answer composed before it. */
  readonly published?: { readonly epoch: PublicationEpoch; readonly seq: number }
}

/**
 * Resident bytes of each running conversation's provider process, read by its pid. A conversation
 * not running, or with no provider pid, is left out.
 */
export interface ProcessMemory {
  readonly conversations: readonly { readonly conversation: string; readonly bytes: number }[]
  /**
   * Set when the process listing failed; `conversations` is then empty and says nothing about what
   * runs.
   */
  readonly unmeasured?: string
}

/** What the composer says while a server conversation's link is down. */
export const DISCONNECTED_BLOCK = 'Check again before sending.'

/**
 * Judged from the events a session sends, not its pid: a live process can still be wedged or
 * silent.
 */
export type LivenessState =
  /** Active: the session is usable and events are flowing (or it is idle, or waiting on you). */
  | 'live'
  /** Working, but nothing has arrived for the stall window — busy, rate-limited, or stuck. */
  | 'silent'
  /** The link is gone while the session may still be running on its server. */
  | 'disconnected'
  | 'ended'
  | 'errored'

export interface SessionLiveness {
  /** Current has an explicit value or null; unavailable does not renew a kept value. */
  readonly providerBlock?: ConversationProviderBlock | null
  readonly providerBlockStatus?: 'current' | 'unavailable'
  /** Explicit null retires history; omission is no update. */
  readonly providerBlockLastKnown?: LastKnownProviderBlock | null
  state: LivenessState
  /** The agent host has yet to confirm the requested stop. */
  stopRequested?: boolean
  /**
   * Epoch ms the state began; for `silent`, when the provider went quiet. The renderer ticks
   * elapsed time off it.
   */
  since: number
  /** Beside `disconnected` only: its server is being asked and hasn't answered yet. */
  checking?: true
  /** One line of why, when there is something worth saying. */
  detail?: string
  /** Where the conversation is recorded now, sent once that moved while it was open. */
  connectionId?: string
  /**
   * Beside `silent` only: the silence followed the model's reasoning, so a surface says how long it
   * has been thinking, counted from {@link since}.
   */
  thinking?: true
  /** Rows the host composes, so the panel renders them without knowing what they mean. */
  agent?: { label: string; value: string }[]
  /**
   * On the liveness channel because a turn adopts a queued mode change inside the main process,
   * with no command result to report it.
   */
  approval?: ApprovalModeDisclosure
  /**
   * Here because the go-ahead changes it in the main process, and every window must stop offering
   * the button.
   */
  plan?: PlanGoAheadDisclosure
  /**
   * Here because a turn adopts a queued change in the main process, with no command result to
   * report it.
   */
  settings?: SessionSettingsDisclosure
  /**
   * In delivery order. `[]` means nothing is queued, absent means no news, so a flush can say the
   * queue emptied.
   */
  queued?: readonly QueuedMessageDisclosure[]
  /** The sign-in this child launched with has been replaced. Latched for the life of the child. */
  signInSuperseded?: boolean
  /**
   * Absent rather than `false` when the handle has no stop (or there is no handle), so silence is
   * never a claim. Per session, not per provider, so a read-only transcript offers no button.
   */
  canStopBackgroundWork?: boolean
  /**
   * Whether the handle holds running commands' output, absent as above. The `commandOutput`
   * capability says why a provider never has a tail; this says whether to ask.
   */
  canReadCommandOutput?: boolean
  /**
   * Whether the handle holds tool answers, absent as above; a conversation replayed from the ledger
   * has no handle, so nothing is held.
   */
  canReadToolAnswer?: boolean
  /**
   * Extra folders granted by open pieces: `queued` until a turn starts with the grant, then
   * `applied`. Absent when none are held.
   */
  workFolders?: readonly WorkFolderGrant[]
}

/**
 * `false` also covers planning whose exit belongs to the provider's own approval card, so it does
 * not mean "not planning". Copied from `SessionHandle.planNeedsGoAhead`.
 */
export interface PlanGoAheadDisclosure {
  planNeedsGoAhead: boolean
}

export interface SessionLivenessMessage {
  sessionId: string
  /** What is known of its server has changed: a window showing its record looks again. */
  serverReattached?: true
  liveness: SessionLiveness
}

/** The mode in force and a pending one can differ until the next turn adopts the change. */
export interface ApprovalModeDisclosure {
  /** The mode in force now, from the handle, not the one requested. */
  approvalMode: 'ask' | 'auto'
  /**
   * The mode it will run under from its next turn, or `null` when nothing is pending. Never equal
   * to {@link approvalMode}: "pending" that means "the same" is not pending.
   */
  pendingApprovalMode: 'ask' | 'auto' | null
  /** Worded by the host, with any pending change, so the renderer stays provider-agnostic. */
  approvalNote: string
  /** Tools the handle reports as granted, kept visible after their cards scroll away. */
  blanketGrants: string[]
}

/**
 * What a conversation whose sign-in changed waits for before it is reopened on the current one:
 * nothing while that is under way, and a person's press where the last reopen did not help.
 */
export type SignInWait =
  | 'its-turn'
  | 'a-person'
  | 'its-background-work'
  | 'its-planning'
  | 'nothing'
  | 'a-person-to-reopen-it'

/**
 * One held message. On the liveness channel because the main process empties the queue when a turn
 * goes idle, with no command to report it.
 */
export interface QueuedMessageDisclosure {
  /** An additional provider hold on these words; a person's own words are exempt. */
  readonly holdReason?: ProviderLimitHoldReason | null
  readonly holdReasonStatus?: 'current' | 'unavailable'
  /** Held while the person's pause over every conversation is on; it goes once that is lifted. */
  readonly paused?: true
  /** Held until a model or effort pick has been applied. */
  readonly waitsForAPick?: PickOnItsWay
  /** Held until the conversation is reopened on a changed sign-in, and what that waits for. */
  readonly waitsForItsSignIn?: SignInWait
  /** Starts no turn of its own, and goes with the next message. */
  readonly withTheNextMessage?: true
  /** Required here; older ledger rows lack it. */
  kind: MailboxKind
  /**
   * The held message's `msg_<uuid>` name, the one a cancel takes. Required here; the ledger events
   * also hold messages queued before ids existed.
   */
  id: string
  /** What is waiting, verbatim — so the surface can show it and offer it back. */
  text: string
  /** Epoch ms it was queued, for "waiting since"; the renderer ticks the elapsed time off this. */
  since: number
  /**
   * Absent on a person's own words. `useComposerFacts` reads it to tell whether a held `/compact`
   * is the person's.
   */
  attribution?: UserTurnEvent['attribution']
}

/**
 * One event, addressed to a session. `ordinal` is the host's per-session sequence
 * number: it makes ordering checkable end-to-end and gives the renderer a stable
 * key without inventing one.
 */
export interface RuntimeEventMessage {
  errorFacts?: import('../error-facts').ErrorFacts
  /** Current core state, or explicitly pending until the existing state flush. Absent on history. */
  agentState?: AgentState | null
  published?: RuntimeStatesMessage['published']
  ancestryContext?: readonly PersistedEventInfo[]
  requestContext?: readonly PersistedEventInfo[]
  workAncestry?: WorkAncestry
  /** History reads supply canonical per-turn context, including for pages cut mid-turn. */
  humanFinal?: import('../human-answer-contracts').HumanFinalContext | null
  /**
   * A row of a running conversation this window does not hold, sent because the window draws it
   * from its ledger: the view follows the turn without holding it.
   */
  notHeldHere?: true
  sessionId: string
  ordinal: number
  /** Epoch ms. A replayed event carries its recorded time, not the moment of the replay. */
  at: number
  event: TranscriptEvent
}
