import type { PickOnItsWay } from '../../../shared/agent-state-contracts'
import type { LaunchedAgent } from '../../agent-launch'
import type { ProviderFailureEpisode, SessionStore } from '../../db/session-store'
import type { WorkAncestryRead } from '../work-ancestry'
import {
  sessionDisclosures,
  type BackgroundWorkEnded,
  type WhatAFailedTurnWasFor,
  type HeldGrant,
  type ProviderLimitDisclosure,
} from '../session-disclosures'
import { type RuntimeEventSink, type Caller } from '../conversation-caller'
import type { PreparedBuiltInSkills } from '../../skills/prepare-built-in-skills'
import type { HandedOnTheServer } from '../../remote-server/files'
import type { ContextReading, ProviderCommandAnswer, SessionHandle } from '@brobot2/runtime'
import type { LoginRenewalOperations } from '@brobot2/runtime/provider-module'
import { type Provider, type ProviderConnection, type SessionStatus } from '@brobot2/shared'
import type {
  ReportedModel,
  SessionSettingsDisclosure,
} from '../../../shared/model-choice-contracts'
import { type Launch } from '../launch-registry'
import { type ProviderConfigInfo, type SessionLiveness } from '../../../shared/runtime-ipc'
import type { LeadInFront, PromptUpdateBaseline } from '../../../shared/human-answer-contracts'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ProviderRequestEvent } from '../../../shared/question-contracts'
import type { KeptPromptStart, SessionInstructions } from '../../../shared/instruction-contracts'
import { type AQuestionAStopEnded } from '../turn-origin'
import type { CutRecord } from '../../turns-the-app-cut-file'
import { type TurnBlockSnapshot } from '../turn-block-changes'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { WhatALaunchGave } from '../../../shared/what-this-agent-was-given'
import { type ExplicitStopNotice } from '../stop-turn'
import { type CompactionRequest } from '../compact-conversation'
import type { QueuedMessage } from '../queued-message'
import { LivenessTracker } from '../liveness'
import { BeingDoneTracker } from '../being-done'
import type {
  BackgroundCommand,
  BackgroundLevel,
  ScheduleLevel,
} from '../../../shared/agent-state-contracts'

/** The words for a conversation reopened so an MCP server a person approved reaches it. */
interface ItsToolsMoved {
  /** When it is reopened for the server. */
  readonly reopened: string
  /** When background work or planning a reopen would end keeps it from being reopened now. */
  readonly notReopened: (because: 'its-background-work' | 'its-planning') => string
}

/** The sender and files of a message recorded before the recipient starts. */
interface WordsForTheNextStart {
  readonly by: Caller
  /** What the caller said they are; absent for a new brief, which names its piece. */
  readonly says?: AgentMessageKind
  readonly attachments: readonly HandedPath[]
  /** A new brief: the piece it names again, which its next start's flush reads the brief of. */
  readonly rebriefs?: { readonly piece: string; readonly label: string }
}

type RecordedProviderFailure = Exclude<ProviderFailureEpisode, string>

interface ProviderFailureRecipient {
  readonly pieces: Map<string, string>
  readonly questions: Set<string>
  /** The first words of each message or answer of theirs the refused turn carried. */
  readonly sent: string[]
}

/** A service's turn working on a piece: the life it runs in, and how many of its turns had ended. */
interface TheTurnOnAPiece {
  readonly life: HostedSession
  readonly turnsEnded: number
}

/**
 * Whose a turn is, as the words handed over for it say: whether a person wrote any of them, and
 * every piece they name ({@link thePiecesTheTurnNames}).
 */
interface WhoseTurnItIs {
  readonly aPersons: boolean
  readonly names: readonly string[]
}

interface ProviderHandover {
  readonly accepted: Promise<void>
  noteInputRecorded?(): void
}

export interface LiveHistoryState {
  readonly workAncestry: WorkAncestryRead
  workAncestryAfter: number
  ancestrySeed?: {
    from: number
    through: number
    context: ReturnType<SessionStore['ancestryContext']>
  }
}

interface HostedSession extends LiveHistoryState {
  /**
   * Present when this conversation's program runs on a server: the files attached to a turn are
   * copied there before it, and the words it reads name the copies.
   */
  handedOnTheServer?: HandedOnTheServer
  readonly connection: ProviderConnection
  /** Where the conversation is recorded now, once that moved from {@link connection} while open. */
  recordedOn?: string
  /** How the login this life started on is renewed; absent where it runs on a key or none renews. */
  readonly renewal?: LoginRenewalOperations
  readonly nextConnectionPick: () => SessionSettingsDisclosure['nextConnection']
  /** The model or effort pick still being applied, which the next turn waits for, or none. */
  readonly thePickOnItsWay: () => PickOnItsWay | null
  readonly currentProviderLimits: () => ProviderLimitDisclosure
  readonly id: string
  readonly provider: Provider
  grants?: readonly HeldGrant[]
  readonly instructions: SessionInstructions
  readonly builtInSkills?: PreparedBuiltInSkills
  readonly cwd: string
  readonly providerHome: string
  /**
   * What the provider's folders held, as the machine they are on last said. Only a conversation on
   * a server has it: its folders are not on this Mac, so they are never read from this disk.
   */
  readonly configNow?: () => ProviderConfigInfo
  /** Its saved methods, from the machine it runs on: a server's as that server last said them. */
  readonly readSavedMethods: LaunchedAgent['readSavedMethods']
  readonly profileId: string
  readonly createdApprovalMode: 'ask' | 'auto'
  /** The last agent descriptor pushed, so a reroute publishes once and a repeat does not (081). */
  lastAgentInfo: string
  lastReported: string
  readonly reportedBefore: ReportedModel | null
  /** The same dedupe for the approval disclosure, which moves when a turn adopts a change (034). */
  lastDisclosures: string
  planAsRecorded: boolean
  handle: SessionHandle
  serverStopRequested?: boolean
  /** Said beside "disconnected": its server is being asked, or why it gave no answer. */
  itsServerSaid?: Pick<SessionLiveness, 'checking' | 'detail'>
  readonly launch: Launch
  sink: RuntimeEventSink
  terminated: Promise<void> | null
  /** Per-session sequence number stamped on every forwarded event. */
  ordinal: number
  readonly liveFrom: number | null
  readonly lifeSince: number
  /** Resolves when the event stream has ended. See {@link RuntimeHost.finalize} for what follows. */
  pump: Promise<void>
  /** The single teardown every concurrent closer joins; null until the first one starts. */
  closing: Promise<void> | null
  /**
   * The single provider stop every path joins — the host's own, not the adapter's (051). Resolves
   * to whether it stopped within the bound.
   */
  stopping: Promise<boolean> | null
  /** The single finalization every path joins; null until the first one starts (051). */
  finalizing: Promise<void> | null
  staleEventReported: boolean
  commands: ProviderCommandAnswer | null
  askingForCommands: Promise<ProviderCommandAnswer> | null
  firstTurnLead: string | null
  explicitCompaction?: CompactionRequest
  compactionWhenIdle?: CompactionRequest
  /** Notices that ride its next ordinary input instead of driving their own turn. */
  readonly noticesForItsNextInput: QueuedMessage[]
  firstTurnLeadIs: LeadInFront['is']

  leadJustHandedOver: LeadInFront | null

  readonly lifeLead: string | null

  readonly launchGave: WhatALaunchGave | null
  readonly promptStart?: KeptPromptStart
  readonly promptStartBaseline: {
    readonly ordinal: number
    readonly updates?: PromptUpdateBaseline
  }

  wordsJustHandedOver: string | null
  wordsItWasHandedFor: readonly string[]
  latestContext: ContextReading | null
  readonly memoryNoteDir: string | null
  memoryNotes: ReadonlySet<string>
  memoryNotesListedAtOpening: boolean
  turnOpened: boolean
  itsTurnDrives: string | null
  itsTurnIs: WhoseTurnItIs
  /** New handovers and provider-started turns invalidate older personal anchors. */
  personalHandover: number
  /** The committed turn whose recorded parts contain the person's request. */
  personalWorkTurn: string | null
  aPersonsWordsOpenedIt: boolean
  /** The assistants that passed on the words the running turn took. */
  passedOnBy?: ReadonlySet<string>
  /** The exact committed pure person turn; absent during a provider handoff. */
  moveRequestTurn: { id: string } | null
  moveRequestRowPending: boolean
  moveRequestHandoff: object | null
  /**
   * How many of this life's turns have ended: a turn read as running is still the one running while
   * this count holds.
   */
  turnsEnded: number
  questionWakeDue?: { readonly at: number; readonly completed: boolean }
  aPersonLastWroteAt: number | null
  turnBlockSnapshot: TurnBlockSnapshot
  pendingTurnBlock: {
    readonly next: TurnBlockSnapshot
    readonly words: string
    readonly onScreen: string | null
  } | null
  sentOrdinal: number | null
  /** Derives live / silent / ended / errored from this session's own stream. */
  readonly liveness: LivenessTracker
  readonly beingDone: BeingDoneTracker
  background: BackgroundLevel
  scheduled: ScheduleLevel
  /**
   * The newest level this life wrote into its ledger — its provider's, or this app's — or `null`
   * before any: this app writes a level of its own only when it says something else.
   */
  levelWritten: ScheduleLevel | null
  providerSpokeOfItsJobs: boolean
  readonly toolCallsNamed: Map<string, BackgroundCommand>
  mailbox: QueuedMessage[]
  toldAboutStall: Set<string>
  /**
   * 🔴 **The notices owed to this conversation, one after another** (404).
   *
   * ⛔ **Two notices delivered concurrently RACE, and it was measured rather than reasoned about.**
   * `queueMessage` sends when `handle.status()` reads `idle` and holds otherwise; two calls started
   * in one tick both read `idle`, both call `send`, and the provider refuses the second —
   * *"cannot send: session is not active or a turn is in progress"*. ⚠️ **A launch is exactly where
   * that happens**: one conversation can owe a parent several notices at once, and `settleStranded-
   * Messages` and `settleRestartedWork` between them stall every open task of a crashed child.
   *
   * ⚑ **A chain rather than a lock**, {@link pump}'s shape one subject over: each delivery is
   * appended to the last, and no step rejects — `tellOneParent` and the retractions each catch
   * their own failures — so the chain cannot break.
   */
  telling: Promise<void>
  flushing: Promise<void> | null
  holdingQueue: number
  /**
   * Held messages this program refused before taking them, by id. They stay held and are not tried
   * again until a turn completes or a setting changes.
   */
  refusedUnsent?: Set<string>
  /** Whether its last turn was refused for the sign-in on its server, which its program holds on to. */
  refusedOnItsServer?: boolean
  /** Whether the last flush passed over a person's press, behind one still in its checks. */
  passedOverAPress?: boolean
  /**
   * 🔴 **723 · R81 — the permission cards whose Cancel asks no turn to stop**, by request id: those
   * raised with `cancelStopsNothing` (since `736`, R97, every Codex elicitation card, and Claude's
   * server form since `728`; from `723` until then only a Codex frame that named no turn), noted
   * by {@link RuntimeHost.deliver}.
   *
   * ⚑ **Read by {@link RuntimeHost.respondPermission}, the one writer of a person's cancel**, so the
   * row it writes says the press asked nothing — {@link UserDecisionEvent.stopsNothing} — and no
   * fold reads it as an ask (R81: *"the host records no ask"*). ⛔ The host does not look a card up
   * at answer time, and the handle's answer carries nothing back, so this is where the fact waits.
   * An id leaves when its card is answered.
   */
  cancelsThatStopNothing: Set<string>
  /**
   * The cards this life waits on, by request id, as its provider asked them: noted by
   * {@link RuntimeHost.deliver}, and let go of when answered, withdrawn or nothing waits any more.
   */
  openCards: Map<
    string,
    {
      readonly asked: ProviderRequestEvent
      readonly at: number
      readonly ordinal: number
      /** Somebody's answer to it is on its way to the provider. */
      answered?: boolean
    }
  >
  /** By request id, what records the first answer that got no word back from its server. */
  answersWithoutWord: Map<string, () => void>
  stopStillAsked: Promise<void> | null
  handingOver: readonly QueuedMessage[]
  /** How many inputs its provider was handed and has not taken yet: until it has, it reads idle. */
  inputsNotYetTaken: number
  usageRefusableInput?: readonly QueuedMessage[]
  diedOnAStaleSignIn?: true
  /** The window that ran it is leaving, so its stop does not keep that window looking at it. */
  itsWindowLeft?: true
  whatItsFailedTurnWasFor?: WhatAFailedTurnWasFor
  finishedSinceItsLastTurn: readonly BackgroundWorkEnded[]
  lastStopEnded: readonly string[]
  stopEndedUntold: string[]
  stopEndedSaid: number
  explicitStopNotice: ExplicitStopNotice | null
  explicitStopSaid: ExplicitStopNotice | null
  questionsAStopEndedUntold: AQuestionAStopEnded[]
  /** What the app's close left without an answer, until a turn has been told. */
  askedAtTheClose: CutRecord['asked'] | null
  askedAtTheCloseSaid: boolean
  /** How many of {@link questionsAStopEndedUntold} the last words handed over said. */
  questionsAStopEndedSaid: number
  readonly whenATurnEnds: ((ended: readonly string[]) => void)[]
  itsWorkWasReadBeforeItsWords: boolean
  itsSignInMovedOn?: true
  /** When the limit ends that held its automatic words at the last try to send them. */
  itsLimitHoldsUntil?: number
  /** Its program ended by itself and the app does not start it again. */
  itsProgramStoppedForGood?: true
  itCarriedOnAfterARepair?: true
  /** This rejected turn may request one provider-owned renewal and safe carry-on. */
  itRetriedRejectedLogin?: true
  renewItsRejectedLogin?: true
  rejectedLoginToRenew?: object
  reopeningOnTheCurrentSignIn?: true
  itsToolsMoved?: readonly ItsToolsMoved[]
  /** This app is closing it to start it again with the tools a person approved. */
  reopeningForItsTools?: true
  reopenedForWhatWaited?: { readonly at: number; stopped: boolean; didNotHelp?: true }
  /**
   * A person allowed something for this conversation. The provider holds that grant in the process
   * this life runs, so a reopen would end it.
   */
  grantedForTheConversation?: true
  runsOnAnOlderLogin?: true
}

const TOOL_CALLS_REMEMBERED = 256

function livenessFor(
  session: HostedSession,
  disclosures = sessionDisclosures(session),
): SessionLiveness {
  return {
    ...session.liveness.current,
    ...disclosures,
    ...(session.liveness.current.state === 'disconnected' ? session.itsServerSaid : {}),
    ...(session.serverStopRequested ? { stopRequested: true } : {}),
  }
}

/** Counts one input until its provider has taken or refused it; `moved` then looks at it again. */
function countedUntilTaken<T>(
  session: HostedSession,
  taken: Promise<T>,
  moved: (conversation: string) => void,
): Promise<T> {
  session.inputsNotYetTaken += 1
  const answered = (): void => {
    session.inputsNotYetTaken -= 1
    // An idle countdown that ran out meanwhile is armed again if the input was refused.
    moved(session.id)
  }
  taken.then(answered, answered)
  return taken
}

const TURN_ENDINGS: ReadonlySet<SessionStatus> = new Set<SessionStatus>([
  'idle',
  'ended',
  'errored',
])

const NO_INSTRUCTIONS: SessionInstructions = {
  injected: [],
  agentMemory: [],
  provider: [],
  refused: [],
  note: '',
  recallsReported: false,
  writesReported: false,
  composed: null,
}

export {
  countedUntilTaken,
  type HostedSession,
  type ItsToolsMoved,
  livenessFor,
  NO_INSTRUCTIONS,
  type ProviderFailureRecipient,
  type ProviderHandover,
  type RecordedProviderFailure,
  type TheTurnOnAPiece,
  TOOL_CALLS_REMEMBERED,
  TURN_ENDINGS,
  type WhoseTurnItIs,
  type WordsForTheNextStart,
}
