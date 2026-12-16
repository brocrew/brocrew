import type { ProviderLimitDisplay } from './provider-limit-status'
import type { OwnWait, aGiverWaitsOnPurposeSays } from './conversation-list'
import type {
  CreatedSession,
  ProviderCapabilityMap,
  SessionStatus,
} from '../../../shared/runtime-ipc'
import type {
  ConversationIdentity,
  ConversationRenameInput,
  ConversationRenameResult,
} from '../../../shared/conversation-title'
import type { WorkThatNamesIt } from '../../../shared/piece-called'
import type { ActivityLine, AgentFacets } from './agent-state'
import type { AgentState } from '../../../shared/agent-state-contracts'

/** What `SessionHeader` is given (moved out of `SessionHeader.vue` unchanged). */
export interface SessionHeaderProps {
  desktopActions?: boolean
  /** Compact spacing for a narrow conversation surface. */
  compact?: boolean
  /** Return through the surrounding browser navigation. */
  goBack?: () => void
  /** The surrounding connection is unavailable; browser navigation stays usable. */
  inactive?: boolean
  /** The host roster name beside the compact conversation standing. */
  agentName?: string
  /** The running session, or null for a thread that has not been started. */
  session: CreatedSession | null
  status: SessionStatus | null

  /**
   * Whether the drawer is showing (080). Optional, and the launcher passes neither this nor
   * `waiting`: there is no conversation yet, so the button that would toggle it is not rendered
   * at all rather than rendered dead.
   */
  drawerOpen?: boolean
  /**
   * How many things in this conversation are blocked on the user, from the control projection
   * (064) — the same one the drawer's Open tab renders. It is on the button so that closing the
   * drawer hides the LIST and never the fact, which is what makes a shut default defensible at
   * all (080 §1). When the drawer is shut and this is above zero the button also goes amber:
   * a number is a reading, a colour is a summons.
   */
  waiting?: number
  /** The provider a new conversation would start on, when there is no session yet. */
  defaultProvider?: string
  /**
   * Every provider's declared capabilities (039), for the one sentence in {@link yoloTitle} that
   * differs between them. Optional and read defensively: the launcher renders this header with no
   * session at all, and `RuntimeScreen` leaves the map null when the capabilities fetch fails —
   * in both cases the tooltip loses a sentence rather than the mark losing its state.
   */
  capabilities?: ProviderCapabilityMap | null
  /**
   * What the agent is doing, is, and needs (082) — **derived by the pane and handed down, never
   * worked out here.**
   *
   * Two of the three facets need fields this component does not have (`activity` and
   * `streamingId` live on the control projection) and the third needs the panel's own counts. A
   * header that computed what it could and guessed the rest would be a second opinion about the
   * session standing next to the pills that state the first — which is the drift 074 spent a
   * whole task removing.
   *
   * ⚠️ **Required, though every field on it is optional.** It defaulted to `{}` at first, which
   * TypeScript accepts and which draws a faceless plate under no line — a component that looks
   * broken, with no diagnostic. A future surface that forgets it now fails to compile instead.
   * The launcher passes a real `unstarted` answer, built by the same function (see
   * `NewConversation.LAUNCHER_FACETS`).
   */
  facets: AgentFacets
  /** The host's state, so a wait on another agent is said in the list's and panel's words. */
  state?: AgentState
  providerLimit?: ProviderLimitDisplay | null
  /**
   * While a piece this conversation gave waits on purpose: whom it waits on and why, said in
   * place of the wait's own word (`says`), and with the status line whole on its title.
   */
  waitsOnPurpose?: ReturnType<typeof aGiverWaitsOnPurposeSays>
  /** While this conversation holds a piece with a typed wait: that wait, said in place of "Idle". */
  ownWait?: OwnWait | null
  /**
   * Whether the conversation this bar is titling is being OPENED right now (101 §9, 103).
   *
   * Only meaningful with no `session` — it is the launcher's own read, and while it is true the
   * plate-and-chip cluster is replaced by a single "Starting…" rather than having a third thing
   * added beside them. The Cancel is deliberately NOT up here: 101 asked for *"one slot, not
   * two"*, and the slot is the composer foot, where the launch was pressed.
   */
  starting?: boolean
  /** Linked task details and marks from the conversation list. */
  named?: WorkThatNamesIt | null
  identity?: ConversationIdentity | null
  fallbackTitle?: string
  openTask?: () => void
  /** Write the conversation's title through the host. */
  rename?: (input: ConversationRenameInput) => Promise<ConversationRenameResult>
  /**
   * Archive this conversation: resolves `null` once it is archived, or the words that refused
   * it, drawn under the bar as they are. Absent draws neither Archive nor Delete, as on the
   * launcher, where there is no conversation to act on.
   */
  archive?: () => Promise<string | null>
  /**
   * {@link activityLine}'s answer, for the end of the status line. `null` draws nothing: the
   * standing beside the plate already says the agent is idle. Never `control.activity`, which
   * outlives its turn.
   */
  activity?: ActivityLine | null
  /**
   * The newest recorded event's own time, a stamp and not a freshness claim: a clock time, with
   * the whole instant on hover. `null` draws nothing.
   */
  lastReportAt?: number | null
  /**
   * Whether the small plate is drawn beside the standing. The pane passes `false` while the
   * right panel sits beside the conversation showing its card, whose large plate says who it is.
   */
  plate?: boolean
}
