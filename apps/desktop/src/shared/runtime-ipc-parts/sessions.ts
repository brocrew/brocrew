import type { AgentIdentity } from '../agent-identity-contracts'
import type { HandedPath } from '../attachment-contracts'
import type { PersistedEventInfo } from '../conversation-events'
import type {
  ConversationProviderBlock,
  LastKnownProviderBlock,
} from '../conversation-listing-contracts'
import type { RunningState } from '../conversation-running'
import type { SessionInstructions } from '../instruction-contracts'
import type { SessionSettingsDisclosure } from '../model-choice-contracts'
import type { FirstMessageRefusal, LaunchRefusal } from './launch-vocabulary'
import type { ConversationAtWork } from '../what-is-being-done'
import type { WorkAncestry } from '../work-ancestry'
import type { ProviderConfigInfo } from './providers'
import type {
  PermissionDecision,
  ReasoningEffort,
  SessionRef,
  UserInputResponse,
} from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type {
  SessionLiveness,
  PlanGoAheadDisclosure,
  ApprovalModeDisclosure,
  QueuedMessageDisclosure,
} from './session-state'
export type {
  ProviderLimitHoldReason,
  SignInWait,
  AgentStateMoved,
  RuntimeStatesMessage,
  ProcessMemory,
  LivenessState,
  SessionLiveness,
  PlanGoAheadDisclosure,
  SessionLivenessMessage,
  ApprovalModeDisclosure,
  QueuedMessageDisclosure,
  RuntimeEventMessage,
} from './session-state'

export interface CreatedSession {
  /** Current has an explicit value or null; unavailable does not renew a kept value. */
  readonly providerBlock?: ConversationProviderBlock | null
  readonly providerBlockStatus?: 'current' | 'unavailable'
  /** Explicit null retires history; omission is no update. */
  readonly providerBlockLastKnown?: LastKnownProviderBlock | null
  /** Host-owned id, not the provider ref. */
  sessionId: string
  provider: Provider
  /** Recorded route; absent for legacy NULL, never inferred from today's default. */
  readonly connectionId?: string
  cwd: string
  providerHome: string
  /** Resolved by the host, not echoed from the request. */
  profileId: string
  /** The provider ref if it already exists (Codex: immediately; Claude: null until its first turn). */
  ref: SessionRef | null
  config: ProviderConfigInfo
  /**
   * Read at launch, not refreshed while the session runs; an edit to the instruction files
   * shows at the next start or resume. Absent on a `recorded` handover, so that opening a
   * conversation reads none of these files: `whatThisAgentWasGiven` answers with them.
   */
  instructions?: SessionInstructions
  /** The mode in effect now; `pendingApprovalMode` is the one the next message takes. */
  approvalMode: ApprovalModeDisclosure['approvalMode']
  pendingApprovalMode: ApprovalModeDisclosure['pendingApprovalMode']
  approvalNote: ApprovalModeDisclosure['approvalNote']
  blanketGrants: ApprovalModeDisclosure['blanketGrants']
  /**
   * True from creation for a plan-mode launch on a provider whose plan exit this app sends,
   * before any plan arrives.
   */
  planNeedsGoAhead: PlanGoAheadDisclosure['planNeedsGoAhead']
  /**
   * What the session runs with now and next; not the model named at creation, which the user
   * may have changed since.
   */
  settings: SessionSettingsDisclosure
  /** In the order they will be sent. */
  queued: readonly QueuedMessageDisclosure[]
  /** How the provider looks right now; updated over {@link RUNTIME_LIVENESS_CHANNEL}. */
  liveness: SessionLiveness
  /**
   * Whether someone other than the viewer may send this conversation work, not who: the
   * commander's owner id is not shown. On a reopen it comes from the recorded parent, so a
   * commander that was not the parent reads false.
   */
  hasACommander: boolean
  /**
   * Fixed when this life's slot was reserved: no window asked for it, or an agent did.
   * Closing its window releases such a conversation instead of ending it. It does not say
   * an agent started it.
   */
  startedWithoutAWindow: boolean
  /**
   * The host's `mayHandBack` answer for this caller; do not recompute it from
   * {@link startedWithoutAWindow}.
   */
  mayHandItBack: boolean
  /**
   * Recorded hand-over only: why a message from this window cannot continue it (another
   * window holds it, or the row's own refusal); null when one can.
   */
  cannotTakeAMessage?: string | null
  /**
   * Recorded hand-over only: a setting changed from this view would not reach its next start.
   * Shares `whyNoSettingForItsNextStart` with the host's setting door.
   */
  settingsFixed?: boolean
  /**
   * Recorded hand-over only: found in the user's own provider folder or restored from a
   * bundle, so {@link profileId} names no identity of ours.
   */
  ranAsNobody?: 'user-home' | 'bundle'
}

/**
 * Answered instead of a rejection only when `createSession` set `answerARefusal` and the
 * error has a {@link LAUNCH_REFUSALS} word; `said` is the error's message.
 */
export interface RefusedLaunch {
  readonly refused: {
    readonly reason: LaunchRefusal
    readonly said: string
    /** What its program printed as it ended, for Details. */
    readonly detail?: string
  }
}

/** The identity after its provider moved. */
export type AgentProviderSet = AgentIdentity

/** Paged by ordinal cursor, not page number, because the ledger grows while it is read. */
export interface HistoryWindow {
  workAncestry?: WorkAncestry
  /** Latest observed human turn, even when it precedes this bounded page. */
  humanAnswers?: import('../human-answer-contracts').HumanAnswers
  /** In ledger order; may be empty. */
  entries: PersistedEventInfo[]
  /** The ordinal this page begins at — the next request's `before`. */
  from: number
  /** Not inferred from `entries.length`. */
  hasOlder: boolean
  /**
   * Whether this page begins at a turn boundary. False means the event ceiling cut it partway
   * through a turn, and the top of the view is mid-thought rather than at a prompt.
   */
  turnAligned: boolean
  /**
   * The newest `tool_inventory` row below {@link from}, folded ahead of the page so its tool
   * calls draw as cards; absent when none precedes it.
   */
  toolsInForce?: PersistedEventInfo
}

/**
 * A created session's fields plus a page of history, on the same result so no live event
 * reaches the renderer before its past. Older pages: {@link RuntimeBridge.earlierHistory}.
 */
export interface ResumedSession extends CreatedSession {
  history: HistoryWindow
  /**
   * `resumed`: a stopped conversation reopened, so the renderer applies `markReopened` to the
   * page. `attached`: a running one handed back, corrected only before {@link liveFrom}.
   * `recorded`: drawn from the ledger, nothing started. The page alone cannot tell these apart.
   */
  handover: SessionHandover
  /**
   * Where the current life begins, so the renderer settles only what earlier lives left open.
   * On `attached`, set when the running life continued a recording; on `recorded` with nothing
   * running, the ordinal after the page. Absent otherwise, including on `resumed`, whose page
   * ends at that point.
   */
  readonly liveFrom?: number
  /**
   * `attached` only: status and activity as of the page's last row, applied after replay
   * because the page may begin after the rows that set them. Not kept current.
   */
  readonly asHandedOver?: Pick<ConversationAtWork, 'status' | 'told'>
}

/** See {@link ResumedSession.handover}. */
export type SessionHandover = 'resumed' | 'attached' | 'recorded'

/** `running` and `waitingForAHuman` are read after the release, not assumed. */
export interface ReleasedSession {
  readonly sessionId: string
  /** `runningStateOf`, read after the release. */
  readonly running: RunningState
  /**
   * The handle's live status, which the event stream lags. Releasing leaves a pending card
   * open.
   */
  readonly waitingForAHuman: boolean
}

export interface CreateSessionInput {
  provider: Provider
  /** The saved connection explicitly chosen for this conversation. */
  connectionId?: string
  /**
   * Omitted on this machine: a new folder of its own in the profile's. Not confined: any existing
   * directory the app can enter is accepted (`checkSessionCwd`).
   */
  cwd?: string
  /**
   * Which profile's provider home to run in; same profile, same provider memory. Omitted:
   * {@link DEFAULT_PROFILE_ID}. Validated as a path segment.
   */
  profileId?: string
  /** Omitted: `'ask'`; only the exact value `'auto'` stops the prompts. */
  approvalMode?: 'ask' | 'auto'
  /**
   * Provider-neutral; each adapter spells it its own way. Omitted: the host resolves it with the
   * model (`theSelectedModel`).
   */
  reasoningEffort?: ReasoningEffort
  /**
   * Free text: the ids are the provider's. Omitted: the host picks one (`theSelectedModel`).
   */
  model?: string
  /**
   * The agent proposes first and acts once the plan is approved. Whether a provider supports
   * it is its `planMode` capability. Not a safety gate: the approval mode still gates actions.
   */
  planMode?: boolean
  /**
   * Claude's `ultracode`: a boolean beside effort, not an effort value. Launch only: not
   * persisted, so a reopen does not re-ask, and nothing reports it back. Support is the
   * `ultracode` capability.
   */
  ultracode?: boolean
  /** Lets this window cancel the launch; see {@link LaunchInput}. */
  launchKey?: string
  /** The assistant that starts it for the person, so its model is not one they picked. */
  passedOnBy?: string
}

/**
 * A create has no session id until it resolves, so the window names its launch and cancels
 * by that name. Keys are scoped by owner, so one window cannot cancel another's.
 */
export interface LaunchInput {
  launchKey: string
}

/** Reopen, with a key the window can cancel by. */
export type ResumeInput = SessionInput & Partial<LaunchInput> & { choice?: ConversationStartChoice }

/**
 * Draw a conversation in this window without starting it. `claim: true` takes one running
 * with no window for this window.
 */
export interface LookInput extends SessionInput {
  claim?: boolean
  checkStatus?: true
}

export interface ConversationStartChoice {
  connectionId: string
  model: string
  effort?: string
}

/**
 * A send that starts the conversation when needed (`RuntimeHost.startAndSend`); `launchKey`
 * lets the composer's Stop cancel that start.
 */
export type StartAndSendInput = SendInput &
  Partial<LaunchInput> & { choice?: ConversationStartChoice }

/**
 * The message went. `sent` can be a `recorded` hand-over when this window does not hold the
 * running conversation.
 */
export interface FirstMessageSent {
  readonly sent: ResumedSession
}

/** See {@link FIRST_MESSAGE_REFUSALS}. */
export interface FirstMessageNotSent {
  readonly notSent: {
    readonly refusedBy: FirstMessageRefusal
    /** The sentence a person reads. */
    readonly said: string
    /** What its program printed as it ended, for Details. */
    readonly detail?: string
    /**
     * The {@link LAUNCH_REFUSALS} word for a `the-start` refusal; null otherwise or when there
     * is none.
     */
    readonly launch: LaunchRefusal | null
    /**
     * On an `after-the-start` refusal, the conversation when it is handed back, else null. A
     * `recorded` hand-over is shown, not adopted as this window's stream.
     */
    readonly running: ResumedSession | null
  }
}

export type FirstMessageAnswer = FirstMessageSent | FirstMessageNotSent

export interface SendInput {
  sessionId: string
  text: string
  attachments?: HandedPath[]
  /** For the person's assistant only: what is on their screen, told beside their words. */
  onScreen?: string
  /** The assistant that passes the person's words on. */
  passedOnBy?: string
}

/**
 * A queue request can arrive after the turn it meant to wait behind has ended; it is sent
 * rather than refused. Only `'queued'` carries an id, because only a held message can be
 * cancelled.
 */
export type QueueOutcome =
  /** Held until the running turn ends; cancel it by this id. */
  | { readonly outcome: 'queued'; readonly messageId: string }
  /** Went out as a turn; no id, since nothing is held to cancel. */
  | { readonly outcome: 'sent' }

/**
 * A person's words to a conversation whose start failed, kept for its next start, with the
 * start's reason. `send` returns nothing when its words went.
 */
export interface WordsKeptForItsStart {
  readonly kept: { readonly messageId: string; readonly why: string }
}

/**
 * A refusal comes back as a value, not an exception, carrying whether the card is still
 * answerable.
 */
export type AnswerAck =
  /** The runtime took it. Whatever it means for the card arrives on the event stream. */
  | {
      readonly outcome: 'taken'
      /**
       * Absent when the answer reached its asker. Otherwise why it was kept for the asker's next
       * start, or, for an MCP server registration request, what came of it.
       */
      readonly reason?: string
    }
  | {
      readonly outcome: 'refused'
      /** The sentence to put on the card. */
      readonly reason: string
      /** Whether the same request is still waiting and the card remains answerable. */
      readonly stillOpen: boolean
    }

/**
 * {@link AnswerAck}, or `unacknowledged` when the provider has not taken the answer within
 * the host's bound. Only answers handed to a provider use it.
 */
export type ProviderAnswerAck = AnswerAck | AnswerUnacknowledged

/**
 * The host stopped waiting; the answer is still with the provider. If it lands later, its
 * recorded decision settles the card. A refusal after the bound reaches only the log.
 */
export interface AnswerUnacknowledged {
  readonly outcome: 'unacknowledged'
  /** The host's own bound, in milliseconds. */
  readonly waitedMs: number
}

/** Ask a live session to change what it prompts for. */
export interface SetApprovalModeInput {
  sessionId: string
  mode: 'ask' | 'auto'
}

/**
 * Approve the plan and start work. The message comes from the caller, so the sentence shown
 * is the sentence sent.
 */
export interface EndPlanModeInput {
  sessionId: string
  /** Absent leaves planning and sends nothing; present also sends this as a turn. */
  text?: string
}

/**
 * An absent `value` asks for the default (the provider's model, or the model's own effort),
 * which the host names before sending. `planMode` can only be turned on here;
 * {@link EndPlanModeInput} turns it off.
 */
export interface SetSessionSettingInput {
  sessionId: string
  /** Nested so the body's `kind` does not collide with `RuntimeCommand`'s own `kind`. */
  body:
    /** `effort`, when named, is set after the model, in the same press. */
    | { kind: 'model'; value?: string; effort?: string; connectionId?: string }
    | { kind: 'reasoningEffort'; value?: string }
    | { kind: 'planMode'; on: true }
}

/**
 * `null` when cancelled. A refused choice keeps the picked path beside `checkSessionCwd`'s
 * reason.
 */
export type ChosenCwd = { path: string; refusal?: string } | null

/** `null` when cancelled; `refusal` is `classifyHandedPath`'s sentence. */
export type ChosenAttachment = { handed: HandedPath } | { refusal: string } | null

/**
 * No `null`: a drop cannot be cancelled. Not one per input: invalid entries are skipped, and
 * a trailing refusal counts what the cap left out, so do not match verdicts to inputs by
 * index.
 */
export type DroppedPathVerdict = { handed: HandedPath } | { refusal: string }

/**
 * `checkSessionCwd`'s answer. `ok: true` carries the resolved path (`~` expanded, `..`
 * folded), not the typed spelling.
 */
export type CwdVerdict = { ok: true; path: string } | { ok: false; reason: string }

export interface RespondPermissionInput {
  sessionId: string
  /** The `permission_request` event's `id`. */
  requestId: string
  /** Ledger position of the card the person pressed. */
  cardOrdinal?: number
  decision: PermissionDecision
}

export interface RespondUserInputInput {
  sessionId: string
  /** The `user_input_request` event's `id`. */
  requestId: string
  /** Ledger position for a provider card; app-raised questions have their own identity. */
  cardOrdinal?: number
  response: UserInputResponse
}

/** A person's answer to a to-do an agent asked of them (`request_action`). */
export interface AnswerActionInput {
  /** The conversation that asked. */
  sessionId: string
  /** The to-do's request id. */
  request: string
  /** Done, or Can't do it. */
  done: boolean
  note?: string
}

export interface SessionInput {
  sessionId: string
}

/**
 * Names the held message: between render and press, the one offered can go and another be
 * held in its place.
 */
export interface CancelQueuedMessageInput {
  sessionId: string
  /** {@link QueuedMessageDisclosure.id}, taken from the pressed row. */
  messageId: string
}

/**
 * `id` is the provider's own stop key (Claude's `task_id`, Codex's `processId`), passed
 * unmodified.
 */
export interface StopBackgroundWorkInput {
  sessionId: string
  id: string
}

/** Ask for the page before one already held. */
export interface EarlierHistoryInput {
  sessionId: string
  /**
   * The ordinal the caller's oldest page begins at — {@link HistoryWindow.from}. Exclusive: the
   * reply ends where this begins, so pages abut without overlapping and without a gap.
   */
  before: number
  /** How many turns to take. Defaults to {@link HISTORY_WINDOW_TURNS}; bounded at the wire. */
  turns?: number
}
