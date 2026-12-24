import type { HandedPath } from '../../../shared/attachment-contracts'
import type {
  AgentIdentity,
  CapabilityStatus,
  ChildWorkInput,
  CommandTail,
  KeptFile,
  PermissionDecision,
  Provider,
  UserInputResponse,
} from '../../../shared/runtime-ipc'
import type { WorkEdge } from '../../../shared/who-called-whom'
import type { PathsHere } from '../composables/useMessagePaths'
import type { RequestDraft, TakenWithoutThisWindow } from './session-record'
import type { ImageItem, TranscriptItem } from './transcript'

export interface TranscriptViewProps {
  queuedDisclosures?:
    readonly import('../../../shared/runtime-ipc').QueuedMessageDisclosure[] | null
  limitNow?: number
  items: TranscriptItem[]
  sessionId?: string

  /** The heading over this conversation's own rows. Not always a name; see ownAgent. */
  who?: string
  /**
   * This conversation's agent by name, or null. Not `who`, which can be a provider or sub-agent.
   * Card headings and the model's words on permission cards are drawn under it.
   */
  ownAgent?: string | null
  /**
   * This conversation's provider, or null. Cards name it in their wording
   * and say "The provider" when it is null.
   */
  provider?: Provider | null
  canRecoverSignIn?: boolean
  signInExpired?: boolean
  signInRenewed?: boolean
  recoveringSignIn?: boolean
  /**
   * The identity roster, passed through to the rows that name an identity.
   * Not read here; null until the asynchronous read lands.
   */
  identities?: readonly AgentIdentity[] | null
  /**
   * Ids of the conversations this window runs, so a work report can open the one it names.
   * Absent (no runtime): no open control. Empty: this window holds nothing.
   */
  held?: readonly string[]
  /** The work this conversation gave out, where a give's card looks up its piece. */
  gaveOut?: readonly WorkEdge[] | null
  /**
   * The work this conversation was given, so a brief can list what was handed over with it.
   * null: not read.
   */
  takenIn?: readonly WorkEdge[] | null
  /**
   * Changes when the height of a sibling below the scroll container (the activity pill)
   * might change, because that sibling shrinks the container.
   */
  footprint?: string
  hasOlder?: boolean
  /**
   * False when the event ceiling cut the page mid-turn; the transcript then says so
   * above the first row.
   */
  turnAligned?: boolean
  /**
   * A callback rather than an emit: keeping the reader in place needs scrollHeight before
   * and after the fetch, and only this component holds the scroll element.
   */
  loadOlder?: () => Promise<void>
  /** Adds what follows the last row, where the window has let go of the newest one. */
  loadNewer?: () => void
  /** Takes a piece back from the service it is on, as a person, and answers in words. */
  takeBack?: (piece: string) => Promise<string>
  /**
   * Whether the window still holds the newest event. It gates Jump to latest, because a scroll
   * cannot bring back a window that has left the tail. Defaults to true; pass with jumpToLatest.
   */
  atTail?: boolean
  /** Re-read the newest page. The way back; absent means there is no way back to offer. */
  jumpToLatest?: () => Promise<void>
  /** Use the touch transcript density without an avatar column. */
  touch?: boolean
  /**
   * A function rather than a map: the caller makes each draft on first sight and owns the
   * record it lives on. Absent: the card keeps its own state.
   */
  draftFor?: (requestId: string) => RequestDraft
  /**
   * By tool-call id. A function: the pane owns the tails and the timer that fills them.
   * Absent: every card reads null.
   */
  tailFor?: (callId: string) => CommandTail | null
  /** Whether this session's handle can be read for command output. */
  canWatchCommands?: boolean
  /**
   * Whether this conversation's handle can be asked for tool answers.
   * canReadToolAnswer, when given, decides per call instead.
   */
  canReadToolAnswers?: boolean
  /** Whether this call's whole answer can be read now: held, a workflow's, or askable from host. */
  canReadToolAnswer?: (callId: string) => boolean
  /** Default false: only ConversationPane can open the drawer, so other mounts draw no control. */
  canOpenStore?: boolean
  /**
   * Default false. A mount with a resource reader passes true, so the others draw no dead control.
   */
  canOpenDocument?: boolean
  /**
   * Files kept on this conversation's tree, one row per file on cards where files change hands.
   * null: not read.
   */
  files?: readonly KeptFile[] | null
  /** This provider's `commandOutput` standing, so a card can say why there is nothing to show. */
  outputCapability?: CapabilityStatus | null
  /**
   * Whether a choice under an agent's message may be sent as a message now.
   * False: no choices are drawn.
   */
  canSendAnswers?: boolean
  /**
   * This provider's backgroundCommandOutput standing, for a card whose command went to the
   * background.
   */
  backgroundOutputCapability?: CapabilityStatus | null
  /** Whether one command can be stopped: the same gate BackgroundBar reads. */
  canStopCommands?: boolean
  /**
   * Which CALLS have a stop in flight, so the pressed card reads `Stopping…` and the others do
   * not. ⚠️ Keyed by call and not by the provider's key: that one is recyclable, and a latch on it
   * cannot tell one command from the next one born with its number.
   */
  stoppingCall?: (callId: string) => boolean
  /**
   * Whether this conversation can take a message now (composer state, not `ended`).
   * Only then may a taken-back go-ahead say to type the next message. Default false.
   */
  canTakeAMessage?: boolean
  /**
   * The conversation is drawn from its ledger. A held row offers no Cancel, and it goes
   * with the next message unless takenWithoutThisWindow is set.
   */
  recorded?: boolean
  /**
   * Set when another window, or none, takes this recorded conversation's turns.
   * A held row then goes when its turn ends.
   */
  takenWithoutThisWindow?: TakenWithoutThisWindow | null
  /**
   * Whether a question asked of a person is answered on its card here.
   * Absent: its options draw as chips.
   */
  canAnswerQuestions?: boolean
  /**
   * Whether this surface serves the brobot-asset: pictures a row names. Off, none is requested
   * and the row says it can't be shown. This prop and the four below default to true.
   */
  canReadImages?: boolean
  /** Whether a picture opens full-size ({@link openImage}). Off, the picture is not a button. */
  canOpenImages?: boolean
  /**
   * Whether a sub-agent's transcript, or a workflow's agents, journal and script, open
   * ({@link openChildWork}). Off, those buttons are not drawn, nested cards included.
   */
  canOpenChildWork?: boolean
  /** Whether a workflow's output file opens ({@link openWorkflowOutput}). Off, its name is shown. */
  canOpenWorkflowOutput?: boolean
  /** Whether an ended held message can go back to a composer ({@link restoreQueued}). */
  canRestoreQueued?: boolean
  /** Whether a message that waits in a {@link recorded} conversation can be taken back. */
  canCancelRecorded?: boolean
  canOpenMoveSource?: (sessionId: string) => boolean
  openMoveSource?: (sessionId: string) => void
  /**
   * This conversation's paths, so a path a message names can be opened or shown. Absent or null:
   * every path stays plain text.
   */
  paths?: PathsHere | null
  /** Whether a turn is running, whatever started it: the quiet line at the end says so. */
  turnRunning?: boolean
  /** "Still thinking (N min)." while the model thinks in silence; the line at the end says it. */
  stillThinking?: string | null
  /** Whether the running turn can be stopped, so a held stop word can stop it in one press. */
  canStopTurn?: boolean
}

export interface TranscriptViewEmits {
  signIn: []
  retrySignIn: []
  decide: [requestId: string, decision: PermissionDecision, cardOrdinal?: number]
  move: [requestId: string, decision: 'move' | 'here']
  respond: [requestId: string, response: UserInputResponse, cardOrdinal?: number]
  /** A card's "Take it over to answer here". */
  takeItOver: []
  /** The full-size overlay is the pane's. */
  openImage: [item: ImageItem]
  /** Carries no path; see WorkflowEntry.vue. */
  openWorkflowOutput: [taskId: string, workflow: string]
  openChildWork: [what: ChildWorkInput, label: string]
  /** Take back the held message that was pressed. */
  cancelQueued: [messageId: string]
  /** Take back a held stop word and stop the turn. */
  stopQueued: [messageId: string]
  /** Put an unsent message's text back in the composer. */
  restoreQueued: [text: string, attachments: HandedPath[]]
  /** A choice picked on a question asked without waiting — to send as an ordinary message. */
  sendAnswer: [text: string]
  /** A card wants following, or no longer does; the timer is the pane's. */
  watchCommand: [callId: string, on: boolean]
  stopCommand: [callId: string, key: string]
  /** The overlay is the pane's. */
  openToolAnswer: [callId: string, name: string]
  /** Open the drawer on the Info tab. RuntimeScreen owns and persists the drawer state. */
  openInstructions: []
  /**
   * Open the conversation a work report names; briefOf asks it to bring that piece's brief
   * into view.
   */
  openConversation: [sessionId: string, briefOf?: string]
  /** A file a work report names; the pane owns the panel. */
  openDocument: [resourceId: string]
}
