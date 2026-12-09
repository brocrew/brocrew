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
  /** The host took its answer, so the card offers no more presses. */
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
 * A request decided from this window, kept with the host's words for how it ended until dismissed
 * or pushed out by newer ones.
 */
export interface McpServerRequestSettledHere {
  readonly row: McpServerRequestRow
  readonly said: string
}

/** The actions on a row, passed in so this module holds no store, bridge or host. */
export interface PersonsQueueDoors {
  /** Take a person to the card this row names. */
  travel(row: PersonsQueueRow): void
  /**
   * Answers through `respondPermission` / `respondUserInput`.
   */
  settle(row: PersonsQueueRow, decision: AttentionDecision): void
  /** Resolves to the words to show on the card when the answer was not taken, or `null`. */
  answer?(row: PersonsQueueRow, response: UserInputResponse): Promise<string | null>
  move?(row: PersonsQueueRow, decision: 'move' | 'here'): Promise<string | null>
  /**
   * Claim the conversation for this window so its card can be answered here, without going to it.
   */
  takeOver(row: PersonsQueueRow): void
  /** Show the conversation a row's work or request is in; it settles nothing. */
  open(sessionId: string): void
  /** Take back a piece by its label (`takeBackWork`); resolves to the host's words. */
  handBack?(label: string): Promise<string>
  closeWork?(piece: string): Promise<{ ok: boolean; said: string }>
  /**
   * Answer a to-do, done or not, with an optional note. Resolves `null` when the host took it, `{
   * kept }` when it took it with words of its own, else its words for why not.
   */
  answerTodo?(
    sessionId: string,
    requestId: string,
    done: boolean,
    note: string,
  ): Promise<string | null | { readonly kept: string }>
  /** Open a file a to-do was handed with, by its resource id. */
  openFile?(resource: string): void
  /** Approve or refuse one ask about an identity's rules, on its row. */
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
   * Provider limits, drawn beside {@link view} rather than in it (see {@link ProviderLimitsView}).
   */
  readonly limits: ComputedRef<ProviderLimitsView | null>
  /** Stalled work, or `null` while nobody has looked. */
  readonly stalled: ComputedRef<StalledWorkView | null>
  /** The pieces whose holder stopped with them, or `null` while nobody has looked. */
  readonly stopped: ComputedRef<StoppedWorkView | null>
  /**
   * Whether any list this queue reads may be short: what both `homeAttention` call sites pass as
   * `unread`.
   */
  readonly mayBeShort: ComputedRef<boolean>
  /** The asks against an identity's rules, or `null` while nobody has looked. */
  readonly asks: ComputedRef<InstructionAsksView | null>
  /** Work waiting on the person's reply, or `null` while nobody has looked. */
  readonly waitingOnWhoWrote: ComputedRef<WaitingOnWhoWroteView | null>
  /** The agents' requests to register an MCP server, or `null` while nobody has looked. */
  readonly serverRequests: ComputedRef<McpServerRequestsView | null>
  readonly corner: ComputedRef<CornerHead | null>
  /** Go to the card this row names — {@link PersonsQueueDoors.travel}. */
  take(row: PersonsQueueRow): void
  /** Settle the row here — {@link PersonsQueueDoors.settle}. */
  settle(row: PersonsQueueRow, decision: AttentionDecision): void
  /**
   * Answer a question this app asked, on its card — {@link PersonsQueueDoors.answer}; the outcome
   * is in {@link presses}.
   */
  answer(row: PersonsQueueRow, response: UserInputResponse): Promise<void>
  move(row: PersonsQueueRow, decision: 'move' | 'here'): Promise<void>
  /**
   * The last press on each question card, by row key: sending until the row leaves the list, or the
   * host's words when the answer was not taken.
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
  /** Go to the conversation a row's work or request is in — {@link PersonsQueueDoors.open}. */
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
  /** The listed to-dos, plus cards this window still holds after the list dropped them. */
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
  /**
   * The requests decided from this window, newest first, until dismissed or pushed out by newer
   * ones.
   */
  readonly serverRequestsSettled: ComputedRef<readonly McpServerRequestSettledHere[]>
  /** Take one settled request's card away. */
  dismissServerRequest(requestId: string): void
  /**
   * Hand over what the last looks said, what this window holds, and the doors.
   */
  supply(
    questionsForAPerson: PersonsQuestionsRead<PersonsQuestion> | null,
    decisionsForAPerson: LedgerWalk<PersonsDecision> | null,
    world: PersonsQueueWorld,
    doors: PersonsQueueDoors,
    /** Read on its own cadence; absent means nobody has looked. */
    limits?: {
      readonly walked: LedgerWalk<ProviderLimitSeen> | null
      readonly lastLookAnswered: boolean
      readonly display?: LimitsDisplayState
    },
    /** Stalled work; absent means nobody has looked. */
    stalled?: {
      readonly walked: LedgerWalk<StalledWork> | null
      readonly lastLookAnswered: boolean
    },
    /** The asks; absent means nobody has looked. */
    asks?: {
      readonly walked: readonly InstructionAskWaiting[] | null
      readonly lastLookAnswered: boolean
      readonly nameOf: (slug: string) => string
    },
    /** Work waiting on the person's reply; absent means nobody has looked. */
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
     * Incidents and recoveries no other list shows; absent means nobody has looked. To-dos come
     * from the questions read instead.
     */
    incidents?: IncidentsRead,
  ): void
  /** Put it back to *nobody has answered* — the screen's unmount, and a test's `afterEach`. */
  forget(): void
}
