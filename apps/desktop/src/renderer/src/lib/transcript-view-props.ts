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

/** What `TranscriptView` is given (moved out of `TranscriptView.vue` unchanged). */
export interface TranscriptViewProps {
  queuedDisclosures?:
    readonly import('../../../shared/runtime-ipc').QueuedMessageDisclosure[] | null
  limitNow?: number
  items: TranscriptItem[]
  sessionId?: string

  /**
   * Who the assistant is — the heading of this conversation's own rows. ⚠️ A NAME on a live
   * conversation, and the provider or *sub-agent* where the surface has no name.
   */
  who?: string
  /**
   * 🔴 **667 · this conversation's own agent, by NAME, or `null`** — what a card's heading puts
   * after *"to"* (and before it, on an outgoing card). ⛔ **Not {@link who}**, which a recording
   * fills with the provider and a sub-agent's viewer with *sub-agent*: neither is a name, and a
   * card headed *"Ada to claude"* was `658`'s G4. ⚑ `null` is drawn as *this conversation*.
   * ⚑ **725 · R44** — and the name the permission and grant cards draw the MODEL's own words
   * under (`agentReason`); `null` there says *the agent*.
   */
  ownAgent?: string | null
  /**
   * 🔴 **725 · R73 — this conversation's provider, or `null`**, so a permission card labels a
   * policy's rule as that provider's (`inItsRulesWords`). ⚑ Absent where the surface does not
   * know it; the card then says *the provider*. ⚑ **730** — and so R80's card says who asks
   * (`mcpToolAsker`) and R83's notice names who has not answered the stop (`NoticeEntry`); every
   * pane that knows its conversation's provider hands it (the conversation and reading panes).
   */
  provider?: Provider | null
  canRecoverSignIn?: boolean
  signInExpired?: boolean
  signInRenewed?: boolean
  recoveringSignIn?: boolean
  /**
   * 🔴 **The identity roster, so a RELAYED row can name the conversation that relayed it** (545)
   * — see `lib/relayed-turn.ts`.
   *
   * ⛔ **Passed straight through**: nothing in this component reads it, and every entry handed it
   * — the relay, the held row, the work report, the outgoing card, and since `667` the notice that
   * names a lost reply's parent (and, since `712`, both identities of an ask about an identity's
   * rules) — asks the app's one naming function rather than deciding anything of their own.
   * ⚠️ **`null`/absent is a state and not a shortcut** — the roster read is asynchronous, and until
   * it lands an identity draws under its slug.
   */
  identities?: readonly AgentIdentity[] | null
  /**
   * 🔴 **The conversations THIS WINDOW is running** (506) — `store.open`'s ids, so a work report
   * can offer a way into the conversation it names. See `lib/where-the-work-is.ts`.
   *
   * ⛔ **Absent rather than empty for a surface with no runtime**, which is `canOpenStore`'s
   * default one prop down and the same rule: `ReadingPane` and `ChildWorkViewer` render this
   * list over a recording, and a press there would reach nothing. ⚠️ An EMPTY array is a
   * different claim — *this window holds nothing* — and it draws the take-over words on every
   * row, which is right for a window that genuinely holds none.
   *
   * ⚑ **An array and not a `Set`**: the caller already has the list, and the one `Set` this
   * component needs is built once here rather than per row.
   */
  held?: readonly string[]
  /**
   * ⚑ **The work this conversation gave out, as the cast last read it** — where a give's card finds
   * the conversation its piece went to (`outgoing-card.ts`). ⛔ Absent on a surface with no
   * reading of THIS conversation's, and a give's card there draws no press.
   */
  gaveOut?: readonly WorkEdge[] | null
  /**
   * ⚑ **UI-002 · the work this conversation was given**, as the cast last read it — when each
   * piece was given, so a brief lists the inputs handed over with it. `null`: not read.
   */
  takenIn?: readonly WorkEdge[] | null
  /**
   * Whatever is rendered BELOW this list and shares its space — today the activity pill (027).
   * Nothing here draws it; the string only has to change when its height might, because a
   * sibling appearing outside the scroll container still shrinks the scroll container.
   */
  footprint?: string
  /**
   * Whether the ledger holds anything before what is loaded (054). Drives the row at the top of
   * the stream; absent means "everything there is", which is what a short conversation has.
   */
  hasOlder?: boolean
  /**
   * Whether the loaded page begins at a turn boundary. False means the event ceiling cut
   * mid-turn, and the first thing on screen is the middle of somebody's work rather than a
   * prompt. Said out loud, because a reader cannot tell those apart by looking.
   */
  turnAligned?: boolean
  /**
   * Fetch and prepend the page before this one (054).
   *
   * A callback rather than an emit, and the reason is the scroll restore. Keeping a reader in
   * place across a prepend needs `scrollHeight` from BEFORE the fetch and from after it, and this
   * component is the only one that has the scroll element — an emit would put the fetch in the
   * container and the measurement here, with no moment either of them could take both readings.
   */
  loadOlder?: () => Promise<void>
  /** Takes a piece back from the service it is on, as a person, and answers in words. */
  takeBack?: (piece: string) => Promise<string>
  /**
   * 🔴 **Whether the window still holds the newest recorded event** (313, friction log F3).
   *
   * ⛔ **One of the two ways the newest message leaves the reader's view, and the only one a
   * scroll cannot undo** — which makes it a gate on the way back, never the count of what arrived
   * while the window was away. 313 found the bar gated on that count (`window.behind`): on an idle
   * session nothing new ever arrives, the count stays 0 for ever, the bar was never rendered, and
   * a window that had left the tail had no way back at all. Measured on a real 5,015-event
   * conversation: one backward gesture put the window on ordinals 0…3749 and eleven hours of it —
   * turns 5 to 12, 23:29 to 23:55 — became unreachable in the UI while sitting on disk.
   * `session-store.jumpToLatest` has always gated on this field (`record.window.atTail`), so the
   * store was right and only the affordance was wrong.
   *
   * 🔴 **UI-010 (F053) · and the count is not the label either.** It counts EVENTS — every
   * thinking delta, status and activity event — so the bar read *"36 new messages"* and climbed
   * as an agent thought. ⚑ The bar says *Jump to latest*, and the other way the newest message
   * leaves the view — the reader scrolled up a window that still holds it — is
   * `useStickToBottom`'s `endInView`.
   *
   * ⛔ **Defaults to `true` — "we hold the end" — which is `createWindow()`'s own value** and the
   * only safe default: a surface that does not know is a surface with no tail to have left. Every
   * caller that passes {@link jumpToLatest} must pass this too, and
   * `tail-escape-is-gated-on-the-tail.test.ts` is what makes that true of the NEXT caller rather
   * than of this one.
   */
  atTail?: boolean
  /** Re-read the newest page. The way back; absent means there is no way back to offer. */
  jumpToLatest?: () => Promise<void>
  /**
   * Where a card's own state lives, by request id (064).
   *
   * A function rather than a map, because the draft is made on first sight and the record it is
   * made on belongs to the caller. Absent for a surface with no session behind it — the read-only
   * pane, and a test mounting one card — where the card keeps its own and nothing outlives it.
   */
  draftFor?: (requestId: string) => RequestDraft
  /**
   * What each followed command has printed (300), by tool-call id.
   *
   * ⚠️ **A function rather than a map, for `draftFor`'s reason one prop up**: the tails belong to
   * the pane, which owns the one timer that fills them, and handing the map itself would let a row
   * hold a reference that outlives the conversation it came from. Absent for a surface with no
   * session — the read-only pane and a test mounting one card — where nothing is following
   * anything and every card reads `null`.
   */
  tailFor?: (callId: string) => CommandTail | null
  /** Whether THIS session's handle can be asked at all — `canReadCommandOutput`. */
  canWatchCommands?: boolean
  /**
   * Whether this conversation's handle can be asked for tool answers. The pane supplies
   * per-call availability for answers already opened; neither fact polls a row.
   */
  canReadToolAnswers?: boolean
  /** A whole answer already opened and still held by the pane. */
  canReadToolAnswer?: (callId: string) => boolean
  /**
   * ⛔ **Whether this surface can open the drawer on the memory store** (318 §2.3).
   *
   * ⚠️ **Default `false`, and that default is the ruling.** `ReadingPane` renders the same
   * transcript for an imported conversation and has nowhere to send the request, so a control
   * rendered there would do nothing when pressed — which `106` forbids. The one pane that CAN
   * handle it passes `true`; every other mount is silent by default rather than broken.
   */
  canOpenStore?: boolean
  /**
   * 🔴 **Whether this surface can read a kept file's bytes** (510; a resource since D-016).
   *
   * ⛔ **Default `false`, and the default is the ruling** — {@link canOpenStore}'s, one prop up,
   * and for the same measured reason: `ReadingPane` and `ChildWorkViewer` render this same
   * transcript with no reader behind them, and a control rendered there would do nothing when
   * pressed. ⚑ The one pane that CAN fetch passes `true`.
   */
  canOpenDocument?: boolean
  /**
   * ⚑ **UI-002 · the files kept on this conversation's tree**, so the cards where files change
   * hands draw one row per file. ⛔ Absent or `null`: not read, and every card draws as before.
   */
  files?: readonly KeptFile[] | null
  /** This provider's `commandOutput` standing, so a card can say why there is nothing to show. */
  outputCapability?: CapabilityStatus | null
  /**
   * ⚑ **Whether a choice under an agent's message may be sent as a message now** (provider
   * follow-ups 1) — the conversation can take a message AND no card is waiting on a specific answer
   * (the composer's own rule, 063). Absent or false: no choices are drawn.
   */
  canSendAnswers?: boolean
  /** …and its `backgroundCommandOutput` standing, for a card whose command went to the background. */
  backgroundOutputCapability?: CapabilityStatus | null
  /** Whether one command can be stopped — the same gate `BackgroundBar` reads (094's one gate). */
  canStopCommands?: boolean
  /**
   * Which CALLS have a stop in flight, so the pressed card reads `Stopping…` and the others do
   * not. ⚠️ Keyed by call and not by the provider's key: that one is recyclable, and a latch on it
   * cannot tell one command from the next one born with its number.
   */
  stoppingCall?: (callId: string) => boolean
  /**
   * 🔴 **696 · `688` L1 — whether this conversation can take a message now** — the pane's own
   * composer state, not `ended`. ⚑ Read by one question: whether a taken-back go-ahead may still
   * say *type your next message to carry on* (`takenBackGoAheadsThatMayCarryOn`).
   *
   * ⛔ **Default `false`, and the default is the ruling** — {@link canOpenDocument}'s: a surface
   * that does not hand down what its composer can do says only the half that is a fact about the
   * past. ⚠️ `ReadingPane` has no composer; `ChildWorkViewer` has one of its own (a person talking
   * to a child), and it hands nothing down — so its rows say the fact alone, which is never
   * false.
   */
  canTakeAMessage?: boolean
  /**
   * ⚑ **D-017b · the conversation is drawn from its ledger** (`recorded`): a held row offers no
   * Cancel — only a conversation this window is fed takes one back — and goes with its next
   * message, unless {@link takenWithoutThisWindow} says a window takes its turns. ⛔ Default
   * `false` — a surface that does not know says what a live conversation says.
   */
  recorded?: boolean
  /**
   * ⚑ **D-017b · its turns are taken without this window** (`turnsTakenWithoutThisWindow`), or
   * `null`: a provider's card is then answered by the window that holds it — read-only here, with
   * the press that takes it where no window does — and a held row goes when its turn ends.
   */
  takenWithoutThisWindow?: TakenWithoutThisWindow | null
  /**
   * ⚑ **UI-009 · a question this conversation asked of a person is answered on its card here**
   * (F052) — the conversation's own pane. ⛔ Absent: a read-only surface (a recording, a child's
   * work) draws its options as chips, as before.
   */
  canAnswerQuestions?: boolean
  /**
   * Whether this surface serves the `brobot-asset:` pictures a row names. Off, no picture is
   * requested and its row says it can't be shown here. Default `true`, like the four below: every
   * pane that existed before them draws these controls, and a surface turns them off explicitly.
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

/** What `TranscriptView` raises (moved out of `TranscriptView.vue` unchanged). */
export interface TranscriptViewEmits {
  signIn: []
  retrySignIn: []
  decide: [requestId: string, decision: PermissionDecision]
  move: [requestId: string, decision: 'move' | 'here']
  respond: [requestId: string, response: UserInputResponse]
  /** ⚑ **D-017b · a card's *Take it over to answer here*** — raised, never handled here. */
  takeItOver: []
  /** Show this image full-size. Raised, never handled here — the overlay is the pane's (067). */
  openImage: [item: ImageItem]
  /** Read a workflow's output (108). Raised for the same reason, and carries no path — see
   *  `WorkflowEntry.vue`. */
  openWorkflowOutput: [taskId: string, workflow: string]
  /** What one sub-agent did (112). Raised for the same reason, and carries no path either. */
  openChildWork: [what: ChildWorkInput, label: string]
  /**
   * Take back the message waiting to be sent (077). Raised for the same reason: no state here.
   * ⚑ **688 · naming the row that was pressed** — see `QueuedMessage`'s `cancel`.
   */
  cancelQueued: [messageId: string]
  /** Take back a held stop word and stop the turn. */
  stopQueued: [messageId: string]
  /** Put an unsent message's text back in the composer, where it can be sent or edited (077). */
  restoreQueued: [text: string, attachments: HandedPath[]]
  /** ⚑ A choice picked on a question asked without waiting — to send as an ordinary message. */
  sendAnswer: [text: string]
  /** A card wants following, or has stopped wanting it (300). Raised: the timer is the pane's. */
  watchCommand: [callId: string, on: boolean]
  /** Stop ONE command (300). Raised for the same reason the queue's controls are: no state here. */
  stopCommand: [callId: string, key: string]
  /** Show everything one tool answered (462). Raised: the overlay is the pane's, like the two above. */
  openToolAnswer: [callId: string, name: string]
  /**
   * Open the drawer on the tab that lists this profile's memory store (318 §2.3).
   *
   * ⚠️ **Raised, never handled here**, exactly as every control above is: opening the drawer and
   * choosing its tab are the screen's state, two components up, and a transcript that reached in to
   * set them would be the second writer of a value `RuntimeScreen` persists.
   */
  openInstructions: []
  /**
   * Open the conversation named by this work report.
   *
   * ⚠️ **Raised, never handled here**, like every control above it. ⛔ And the handler is not new:
   * `RuntimeScreen.goToQuestion` already claims-if-needed and then navigates, over the same
   * population — *"mostly conversations nobody is holding"* — for the person's queue.
   * ⚑ **UI-011 · `briefOf`** — a give card's cut note asks for its piece's brief to be brought
   * into view there (`OutgoingEntry`).
   */
  openConversation: [sessionId: string, briefOf?: string]
  /** ⚑ **510 · a file a work report names, passed up to the pane that owns the panel.** */
  openDocument: [resourceId: string]
}
