import type { EndedUnanswered } from '../../../shared/persons-questions-read'
import type { PersonsQuestionsRead } from '../../../shared/persons-questions-read'
import type { ComputedRef } from 'vue'
import type { WaitingList } from './lists-behind'
import type {
  LedgerWalk,
  PersonsDecision,
  PersonsQuestion,
} from '../../../shared/question-contracts'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import type { StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import type { WaitingOnWhoWrote } from '../../../shared/waiting-on-who-wrote'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { AnswerAck, UserInputResponse } from '../../../shared/runtime-ipc'
import type { ProviderLimitSeen } from '../../../shared/provider-limit'
import type { LimitsDisplayState } from './limits-display'
import type { AttentionDecision } from './attention'
import type { IncidentsRead, TodoRow, WorkEntry, WorkWaitsView } from './work-waits'
import type { QueuePress } from './question-card'
import type { SavedDraft } from '../../../shared/saved-drafts'
import type { Namesake, PersonsQueueRow, PersonsQueueWorld } from './persons-queue-rows'
import type { PersonsQueueView } from './persons-queue-view'
import type {
  InstructionAsksView,
  McpServerRequestRow,
  McpServerRequestsView,
  ProviderLimitsView,
  StalledWorkView,
  StoppedWorkRow,
  StoppedWorkView,
  WaitingOnWhoWroteView,
} from './persons-queue-beside'
import type { CornerHead } from './persons-queue-corner'

/** The two work lists a take-back can be pressed on. */
export type WorkPart = 'incidents' | 'recoveries'

/** One work card: a listed entry, or one a take-back from this window still speaks for. */
export interface WorkCard {
  readonly entry: WorkEntry
  readonly listed: boolean
  readonly pending: boolean
  readonly said: string | null
}

/** One to-do card: listed, or answered here after the list stopped holding it. */
export interface TodoCard {
  readonly row: TodoRow
  /** The last look lists it, so it can still be answered. */
  readonly listed: boolean
  /** An answer from this window is on its way. */
  readonly pending: boolean
  /** What its last answer came to, or `null`. */
  readonly said: string | null
  /** The host took its answer: the presses go, and the card says so until dismissed. */
  readonly taken: boolean
  /** The host took it but it did not go on: `said` is the host's own words, not "told". */
  readonly held?: true
  /** It ended unanswered with a note typed: the card stays, the note read-only, until closed. */
  readonly ended?: true
}

/**
 * One card of the stopped band: a row the last look listed, or one a hand-back from this window
 * still speaks for after the look stopped listing it. A hand-back's answer is kept apart from the
 * list, so a refresh that drops the row does not take the answer with it.
 */
export interface StoppedWorkCard {
  readonly row: StoppedWorkRow
  /** The last look lists this stop, so it can be handed back. */
  readonly listed: boolean
  /** A hand-back of it is on its way. */
  readonly pending: boolean
  /** What its last hand-back answered, or `null`. */
  readonly said: string | null
}

/**
 * A request decided from this window, kept on its card with the host's own words for how it ended
 * — "Registered. It offers: …", "Refused. Nothing was registered.", or why it is over — until the
 * person dismisses it. Nothing needs them any more, so it counts nowhere.
 */
export interface McpServerRequestSettledHere {
  readonly row: McpServerRequestRow
  readonly said: string
}

/**
 * ⛔ **What a person may do to a row, handed in rather than reached for** (434) — so this module
 * stays a fold with no store, no bridge and no host in it. ⚠️ Stated without a COUNT: `557` and
 * D-017 · R19 each added a door.
 */
export interface PersonsQueueDoors {
  /** Take a person to the card this row names. */
  travel(row: PersonsQueueRow): void
  /**
   * 🔴 **Settle the row where it is, through the door that already exists** (434, criterion 17's
   * second clause).
   *
   * ⛔ **`respondPermission` / `respondUserInput` and NOTHING ELSE.** The request fold closes the
   * row, every projection refolds, and this queue holds no idea of its own about what is closed —
   * see {@link PersonsQueueView.rows}. ⚠️ A second write path, or a dismissed-list in this module,
   * would be a copy that can disagree with the ledger, which is the whole of what *clearing it
   * there clears it everywhere* forbids.
   */
  settle(row: PersonsQueueRow, decision: AttentionDecision): void
  /**
   * 🔴 **UI-009 · answer a question this app asked, on its card** ({@link PersonsQueueRow.question})
   * — `respondUserInput` with the id this app minted, through the store. ⚑ It answers the host's
   * words when the answer did not land as sent, or `null`. ⚠️ **Optional**, as a caller that
   * supplies no such row has nothing to answer.
   */
  answer?(row: PersonsQueueRow, response: UserInputResponse): Promise<string | null>
  move?(row: PersonsQueueRow, decision: 'move' | 'here'): Promise<string | null>
  /**
   * 🔴 **Take the conversation over so the card can be answered HERE, without going to it** (434).
   *
   * ⛔ **`336`'s door, and not a new one.** {@link PersonsQueueDoors.travel} already claims on the
   * way past for exactly this population — an agent-spawned child is reserved under no owner — so
   * this is that claim with the navigation left off. ⚠️ **What the button discloses is the ACT**,
   * and `523` corrected this clause twice over: it said the cost was on the button, which it never
   * was — `TAKE_IT_OVER_TO_ANSWER_HERE` names the gesture and no cost — and it named the wrong cost.
   * ⚑ Taking a conversation over makes this window the one that may answer it; it does not make it
   * the window the conversation ends with. `closeSessionsForOwner` releases a claim on a session
   * born without a surface, so leaving hands it back, and ending it is a press of its own.
   */
  takeOver(row: PersonsQueueRow): void
  /**
   * 🔴 **Take a person to the conversation a stalled piece of work is IN** (557) — see
   * {@link StalledWorkView} for why this band has a door where the wall band deliberately has none.
   *
   * ⛔ **{@link PersonsQueueDoors.travel}'s act with no card to land on.** It claims on the way past
   * for the same reason — an agent-spawned child is reserved under no owner — and then shows the
   * conversation; there is no request id to focus, because a stall is not a request.
   *
   * ⚠️ **It settles nothing and it is not offered as settling anything.** No gesture in this app
   * closes a piece on a person's behalf, which this band's docblock states rather than works around.
   *
   * ⚑ **F097 · and the conversation holding work that waits on the person's reply** — the same act
   * to the same place: what the person owes there is their next words, which they write in it.
   */
  open(sessionId: string): void
  /**
   * Hand a stopped piece back to its giver (`takeBackWork`), by its label: the door's answer in
   * words. Optional: a caller that supplies no stopped work has none to hand back.
   */
  handBack?(label: string): Promise<string>
  closeWork?(piece: string): Promise<{ ok: boolean; said: string }>
  /**
   * Answer a to-do an agent asked of a person: done or not, with an optional note. `null` when the
   * host took it and it went on, `{ kept }` when the host took it and its words say it did not go
   * yet, else its words for why not. Optional: a caller that supplies no to-dos has none.
   */
  answerTodo?(
    sessionId: string,
    requestId: string,
    done: boolean,
    note: string,
  ): Promise<string | null | { readonly kept: string }>
  /** Open a file a to-do was handed with, by its resource id. */
  openFile?(resource: string): void
  /**
   * ⚑ **D-017 · R19 · approve or refuse one ask about an identity's rules, on its row** — the
   * `decideInstruction` that identity's own sheet presses. ⚠️ **Optional, as the asks' supply is**:
   * a caller that supplies no asks has none to decide.
   */
  decideInstruction?(askId: string, approve: boolean): void
  /** Approve or refuse one agent's request to register an MCP server, on its row. */
  decideMcpServerRequest?(requestId: string, approve: boolean): Promise<AnswerAck>
}

export interface PersonsQueue {
  /** What to draw, or `null` while nobody has answered. */
  readonly view: ComputedRef<PersonsQueueView | null>
  /** The rows whose asker reads the same name as another conversation's, over the whole look. */
  readonly namesakes: ComputedRef<ReadonlyMap<string, Namesake>>
  /**
   * Whether the screen's first look has come back, answered or not (`PersonsQueueWorld.looked`).
   * Before it, every list is still loading; after it, a list with nothing in it is empty or could
   * not be read.
   */
  readonly looked: ComputedRef<boolean>
  /** The lists short only because a write landed while they were read: nothing failed. */
  readonly listsBehind: ComputedRef<readonly WaitingList[]>
  /**
   * 🔴 **What the queue says about the PROVIDERS, or `null` while nobody has looked** (533) — see
   * {@link ProviderLimitsView}, whose docblock is the whole argument for why this is a second
   * computed rather than a fourth population of {@link view}.
   */
  readonly limits: ComputedRef<ProviderLimitsView | null>
  /**
   * 🔴 **What the queue says about work that stopped with nobody left to tell, or `null` while
   * nobody has looked** (557) — see {@link StalledWorkView}, whose docblock is the whole argument
   * for why this is a third computed rather than a fourth population of {@link view}.
   */
  readonly stalled: ComputedRef<StalledWorkView | null>
  /** The pieces whose holder stopped with them, or `null` while nobody has looked. */
  readonly stopped: ComputedRef<StoppedWorkView | null>
  /**
   * 🔴 **678 · whether ANY list this queue reads may be short** — the one field both `homeAttention`
   * call sites pass as `unread`, so *"the workspace is quiet"* is forbidden by every hole the queue
   * knows of and the two sites cannot come apart (`453`'s rule).
   *
   * ⚑ **{@link PersonsQueueView.mayBeShort} for the request lists, OR the stalled band's two
   * holes**: a stall look that did not answer, and one that could not read some rows (`678`
   * F-R18b) — ⚑ **D-017 · R19 · OR a look for the asks that has not answered** ({@link asks}) —
   * ⚑ **F097 · OR the same two holes in the work waiting on the person's reply**
   * ({@link waitingOnWhoWrote}). ⛔ **Not folded into the view's field**, which the queue's
   * HEADING reads — `557` kept the stall band off that heading so a dropped stall read cannot
   * re-word a list of questions that answered. ⚠️ Found by `678`'s review: once the Waiting-on-you
   * page drew the stall band, an all-clear above it said the opposite of the line under it.
   */
  readonly mayBeShort: ComputedRef<boolean>
  /**
   * ⚑ **D-017 · R19 · the asks against an identity's rules, or `null` while nobody has looked** —
   * see {@link InstructionAsksView} for why they are beside {@link view} and not in it.
   */
  readonly asks: ComputedRef<InstructionAsksView | null>
  /**
   * ⚑ **F097 · the work whose agent answered a person, or `null` while nobody has looked** — see
   * {@link WaitingOnWhoWroteView} for why it is beside {@link view} and not in it.
   */
  readonly waitingOnWhoWrote: ComputedRef<WaitingOnWhoWroteView | null>
  /** The agents' requests to register an MCP server, or `null` while nobody has looked. */
  readonly serverRequests: ComputedRef<McpServerRequestsView | null>
  /**
   * ⚑ **D-017 · R19 · the corner copy's head** — {@link cornerHead} over {@link view}, {@link asks}
   * and (F097) {@link waitingOnWhoWrote}.
   */
  readonly corner: ComputedRef<CornerHead | null>
  /** Take a person to the card this row names. ⛔ It never answers; it only arrives. */
  take(row: PersonsQueueRow): void
  /** Settle the row here — {@link PersonsQueueDoors.settle}. */
  settle(row: PersonsQueueRow, decision: AttentionDecision): void
  /**
   * ⚑ **UI-009 · answer a question this app asked, on its card** — {@link PersonsQueueDoors.answer}.
   * ⚑ What it came to is {@link presses}' until the row leaves the list.
   */
  answer(row: PersonsQueueRow, response: UserInputResponse): Promise<void>
  move(row: PersonsQueueRow, decision: 'move' | 'here'): Promise<void>
  /**
   * ⚑ **UI-009 · the last press on each question card, by row key** — *answer sent* until the row
   * leaves, or the host's words for an answer it did not take. ⛔ One map for both copies, so the
   * corner and *Waiting on you* cannot say one press two ways.
   */
  readonly presses: ReadonlyMap<string, QueuePress>
  /**
   * What the person has chosen and typed on a request's card and not sent. Kept for the window, so
   * the card holds it wherever it is drawn next. `secret` keeps this request's answers off disk.
   */
  typedAnswers(request: string, secret?: boolean): Map<string, string | string[]>
  /**
   * The rows drawn as cards: the view's, and among them by age those of questions that ended
   * unanswered while the person was typing, each until they close it. Counts read the view, which
   * leaves those out.
   */
  readonly cardRows: ComputedRef<readonly PersonsQueueRow[]>
  /** How each of those ended, by row key. */
  readonly endedQuestions: ComputedRef<ReadonlyMap<string, EndedUnanswered>>
  /** Close a question or to-do card that ended unanswered, and let its words go. */
  closeEnded(requestId: string): void
  /** Each to-do's note as typed so far, by row key: its request's id. */
  readonly todoNotes: Map<string, string>
  /** The cards' unsent words as the draft slots they are saved in. */
  unsentCards(): SavedDraft[]
  closedCardSlots(): string[]
  /** Takes a saved slot back if it is a card's, and says whether it was. */
  restoreCard(slot: string, text: string): boolean
  /** Take the conversation over without leaving — {@link PersonsQueueDoors.takeOver}. */
  takeOver(row: PersonsQueueRow): void
  /**
   * Go to the conversation a stalled piece of work is in — ⚑ or (F097) one waiting on the person's
   * reply — {@link PersonsQueueDoors.open}.
   */
  openWork(row: { readonly sessionId: string }): void
  /** Hand a stopped piece back — {@link PersonsQueueDoors.handBack}; its answer is on its card. */
  handBack(row: StoppedWorkRow): void
  closeWork(piece: string): void
  readonly closingWork: ReadonlySet<string>
  readonly closedWork: ReadonlyMap<string, { ok: boolean; said: string }>
  /** The stopped band's cards: each listed stop, then each one a hand-back still speaks for. */
  readonly stoppedCards: ComputedRef<readonly StoppedWorkCard[]>
  /** Take away a card the list no longer holds, once its hand-back has answered. */
  dismissHandBack(row: StoppedWorkRow): void
  /** To-dos, pieces that need a look, and recoveries: each piece drawn once. */
  readonly workWaits: ComputedRef<WorkWaitsView>
  /** Read-presence facts, separate from whether the most recent look failed. */
  readonly attentionReady: ComputedRef<{ readonly todos: boolean; readonly incidents: boolean }>
  /** The to-do cards: each listed to-do, then each answered here the list no longer holds. */
  readonly todoCards: ComputedRef<readonly TodoCard[]>
  /** Answer a to-do on its card — {@link PersonsQueueDoors.answerTodo}. */
  answerTodo(row: TodoRow, done: boolean, note: string): void
  /** Take away a to-do card the list no longer holds, once its answer is in. */
  dismissTodo(row: TodoRow): void
  /** Open a to-do's file — {@link PersonsQueueDoors.openFile}. */
  openFile(resource: string): void
  /** The cards of the two work lists: each listed entry, then each a take-back still speaks for. */
  readonly workCards: ComputedRef<{
    readonly incidents: readonly WorkCard[]
    readonly recoveries: readonly WorkCard[]
  }>
  /** Take back the piece a work entry names — the hand-back door, fenced per press. */
  takeBackEntry(part: WorkPart, entry: WorkEntry): void
  /** Take away a work card the list no longer holds, once its take-back has answered. */
  dismissEntry(part: WorkPart, entry: WorkEntry): void
  /** Approve or refuse one ask — {@link PersonsQueueDoors.decideInstruction}. */
  decideInstruction(askId: string, approve: boolean): void
  /** Approve or refuse one request — {@link PersonsQueueDoors.decideMcpServerRequest}. */
  decideMcpServerRequest(requestId: string, approve: boolean): void
  /** The requests a press is being decided for, whose buttons wait for its answer. */
  readonly deciding: ReadonlySet<string>
  /** The host's words for the last press on a request that is still waiting, by request id. */
  readonly serverRequestPressed: ReadonlyMap<string, string>
  /** The requests decided from this window, newest first, until the person dismisses them. */
  readonly serverRequestsSettled: ComputedRef<readonly McpServerRequestSettledHere[]>
  /** Take one settled request's card away. */
  dismissServerRequest(requestId: string): void
  /**
   * Hand over what the last look said, what this window holds, and the doors.
   *
   * ⛔ **Every population in one call** (403, widened by 533 to the walls that are not a
   * population), and that is the shape rather than an economy: a supply that took one of them
   * would let the module hold a view assembled from looks taken at different moments, and the count
   * it draws is one number over all of them.
   *
   * ⚑ **533 · it said *All THREE* and the next read made the count false** — standing rule 19, a
   * repair correcting the prose it makes stale in the same commit; the reads are not counted here
   * since.
   */
  supply(
    questionsForAPerson: PersonsQuestionsRead<PersonsQuestion> | null,
    decisionsForAPerson: LedgerWalk<PersonsDecision> | null,
    world: PersonsQueueWorld,
    doors: PersonsQueueDoors,
    /**
     * The separately dated limits reading shares the view, without sharing the actionable lane's
     * completion time. Its display metadata qualifies retained evidence.
     *
     * ⛔ **Optional, and the default is *nobody has looked for a wall*** — `null` with
     * `lastLookAnswered` true, which draws nothing. ⚠️ That is what every caller that predates this
     * dispatch means, and it is the only value for which {@link providerLimitsView} claims nothing.
     */
    limits?: {
      readonly walked: LedgerWalk<ProviderLimitSeen> | null
      readonly lastLookAnswered: boolean
      readonly display?: LimitsDisplayState
    },
    /**
     * ⚑ **557 · the stall read, in the SAME call as the others** — this method's own rule, for
     * its stated reason: one supply, one moment.
     *
     * ⛔ **Optional, and the default is *nobody has looked for a stall*** — `null` with
     * `lastLookAnswered` true, which draws nothing, and is what every caller that predates this
     * dispatch means.
     */
    stalled?: {
      readonly walked: LedgerWalk<StalledWork> | null
      readonly lastLookAnswered: boolean
    },
    /**
     * ⚑ **D-017 · R19 · the ask read, in the SAME call as the others** — this method's own
     * rule, for its stated reason: one supply, one moment. `nameOf` names a slug over the roster.
     *
     * ⛔ **Optional, and the default is *nobody has looked for an ask*** — `null` with
     * `lastLookAnswered` true, which draws nothing, and is what every caller that predates it means.
     */
    asks?: {
      readonly walked: readonly InstructionAskWaiting[] | null
      readonly lastLookAnswered: boolean
      readonly nameOf: (slug: string) => string
    },
    /**
     * ⚑ **F097 · the read of the work waiting on the person's reply, in the SAME call as the
     * others** — this method's own rule, for its stated reason: one supply, one moment.
     *
     * ⛔ **Optional, and the default is *nobody has looked for it*** — `null` with
     * `lastLookAnswered` true, which draws nothing, and is what every caller that predates it means.
     */
    waitingOnWhoWrote?: {
      readonly walked: LedgerWalk<WaitingOnWhoWrote> | null
      readonly lastLookAnswered: boolean
    },
    /** The agents' requests to register an MCP server, in the same call; absent is nobody has looked. */
    serverRequests?: {
      readonly walked: readonly McpServerRequestForAPerson[] | null
      readonly lastLookAnswered: boolean
      readonly nameOf: (slug: string) => string
    },
    /** The stopped work, in the same call; absent is nobody has looked. */
    stopped?: {
      readonly walked: LedgerWalk<StoppedWorkForAPerson> | null
      readonly lastLookAnswered: boolean
    },
    /**
     * Open work no other list shows (incidents and recovery), in the same call; absent is nobody
     * looked. ⚑ The to-dos are the question rows the host marked as actions.
     */
    incidents?: IncidentsRead,
  ): void
  /** Put it back to *nobody has answered* — the screen's unmount, and a test's `afterEach`. */
  forget(): void
}
