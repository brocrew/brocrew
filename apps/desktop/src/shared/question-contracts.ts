import type { MoveOffer } from './move-contracts'
import type { ActionAsked, ActionFile, QuestionFiles, RequestRoutedEvent } from './question-events'
import type { RequestState } from './request-states'
import type { ChannelRefusal, RuntimeEvent, UserInputQuestion } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'

export type {
  ActionAsked,
  ActionFile,
  QuestionAskedEvent,
  QuestionEndedWithItsPieceEvent,
  QuestionFiles,
  QuestionRecipientEndedEvent,
  QuestionWithdrawnEvent,
  RequestEscalatedEvent,
  RequestInterruptedEvent,
  RequestRoutedEvent,
  RequestStrandedEvent,
} from './question-events'
export { LEDGER_WALK_KINDS, type LedgerWalk, type LedgerWalkKind } from './ledger-walk'
export { REQUEST_STATES, type RequestState } from './request-states'

/**
 * Taken from RequestRoutedEvent['to'] so a tool cannot accept a recipient the ledger cannot
 * store. The `satisfies` on QUESTION_RECIPIENTS and the `Record` in RECIPIENT_MEANS (both in
 * questions.ts) keep the two in step.
 */
export type QuestionRecipient = RequestRoutedEvent['to']

/**
 * Where a request went. Each arm sets its own `to`, so readers that only need the recipient
 * skip narrowing. `because` is on the channel-refused arm only: an addressed question is a
 * person's with nothing refused.
 */
export type WhereARequestWent =
  /**
   * Covers both a question that travelled up and one addressed to the parent; nothing treats
   * them differently.
   */
  | { readonly is: 'the-parent'; readonly to: 'the-parent' }
  /**
   * The asker addressed it to the person. Nothing refused it, and the parent can still answer
   * it (admitAnswer admits it).
   */
  | { readonly is: 'the-person-the-asker-named'; readonly to: 'a-person' }
  /**
   * The asker named an agent. `parent` holds that agent, which may answer or decline but not
   * pass it on.
   */
  | { readonly is: 'the-agent-the-asker-named'; readonly to: 'an-agent' }
  /**
   * The channel refused it (for example a permission). Kept as a row so permissionShaped can
   * count what arrived.
   */
  | {
      readonly is: 'the-person-the-channel-left-it-with'
      readonly to: 'a-person'
      readonly because: ChannelRefusal
    }

export interface RoutedRequest {
  /** The provider's own request id — what a card carries and what an answer names. */
  readonly requestId: string
  /**
   * The conversation whose ledger the row was folded from. It is not on the event;
   * deriveRoutedRequests supplies it.
   */
  readonly askedBy: string
  /**
   * Null when the asking conversation has no parent (a top-level pass_question_up, or a
   * provider request in an unspawned conversation). escalationChain then ends at the person.
   */
  readonly parent: string | null
  readonly went: WhereARequestWent
  readonly at: number
  readonly state: RequestState
  /** Epoch ms of the event that closed it, or null while it is open. */
  readonly endedAt: number | null
  /**
   * Set only by old request_escalated rows (nothing writes them any more). Still read so those
   * questions stay in the person's queue. Use aPersonsSince to ask whether a person owes it.
   */
  readonly escalatedAt: number | null
}

/**
 * Read from the raising row's type, not from `piece`, because a question can carry no piece
 * either way. It decides whether an answerable card exists: this-app has none (the transcript
 * draws a notice), the-provider has one in the asker's transcript, nothing-says is unknown.
 */
export type HowItWasRaised =
  /** Raised through ask_question; no answerable card is drawn for it. */
  | 'this-app'
  /** A provider raised it; the asker's transcript drew a card from the same row. */
  | 'the-provider'
  /** No raising row was found for a routed request. Means "cannot say", not "no card". */
  | 'nothing-says'

export interface RaisedQuestion {
  readonly files?: QuestionFiles
  readonly move?: MoveOffer
  /** It asks a person to do something, with these files (`request_action`). */
  readonly action?: ActionAsked
  readonly prompt: string
  readonly questions: readonly UserInputQuestion[]
  /** The request id of the question this one passes up, or null. */
  readonly passedUpFrom: string | null
  /** What the conversation passing it up added; null otherwise. */
  readonly context: string | null
  /**
   * Piece id (not label) named by a question_asked row. Always null for provider-raised
   * questions and for older rows. aboutTheWork turns it into a label.
   */
  readonly piece: string | null
  /** Never 'nothing-says': this exists only when a row was found. */
  readonly raisedBy: Exclude<HowItWasRaised, 'nothing-says'>
}

/**
 * Part id and labels travel together so a button can always be sent under the right answer
 * key. `options` is never empty (whatTheAskerOffered returns null instead).
 */
export interface OfferedAnswer {
  /**
   * The answers-map key respondUserInput files the answer under. Taken from the part because a
   * passed-up question keeps the provider's own part ids ('answer' for one this app composed).
   */
  readonly part: string
  /** In the order offered; never empty. */
  readonly options: readonly string[]
}

/**
 * `words` is null for anything the reader may not answer, so a permission's text never gets
 * into this payload.
 */
export interface VisibleQuestion {
  readonly request: RoutedRequest
  /** The recorded recipient whose reminder turn ended with this question still open. */
  readonly stalledRecipient?: { readonly address: string; readonly title: string }
  /**
   * The asker's agent name with the piece it asked under (RuntimeHost.nameByItsWorkUnder), not
   * what it holds now. For no piece, its current name.
   */
  readonly askerCalled: string
  /** The service's published address when its question is listed. */
  readonly askerAddress?: string
  /**
   * Null either because the reader may not see it (permission) or because the asker's row can
   * no longer be read. The two must not be shown as one.
   */
  readonly words: string | null
  /** Raised by the asker's provider: the person answers it at its card; this caller cannot. */
  readonly byItsProvider?: true
}

/**
 * RoutedRequest narrowed to the channel-refused arm (every ChannelRefusal), as
 * permissionShaped returns it.
 */
export type RequestOnlyAPersonCanSettle = RoutedRequest & {
  readonly went: Extract<WhereARequestWent, { readonly is: 'the-person-the-channel-left-it-with' }>
}

export interface EscalationLink {
  readonly waiting: string
  readonly requestId: string
  /** Null means the person owes the answer (an addressed question, or a top-level pass-up). */
  readonly on: string | null
}

/** Who is waiting on whom, from the asker up. */
export interface EscalationChain {
  /** The hops, asker first. Never empty: a chain of one is still a chain. */
  readonly links: readonly EscalationLink[]
  /**
   * False when the walk was stopped by a cycle or CHAIN_HOP_LIMIT. Then do not print
   * "waiting on you".
   */
  readonly endsWithAPerson: boolean
}

export interface PersonsQuestion {
  /** Still open: being a person's does not end it. */
  readonly request: RoutedRequest
  /**
   * A to-do the agent asked the person to do (`request_action`), rather than a question: what to do
   * and the files handed with it. The person answers it Done or Can't do it (`answerAction`).
   */
  readonly action?: { readonly text: string; readonly files: readonly ActionFile[] }
  /**
   * aPersonsSince: the old escalation stamp, or `at` for one routed to a person. The queue sorts
   * by it. Null shows as no time recorded.
   */
  readonly aPersonsSince: number | null
  readonly chain: EscalationChain
  /**
   * Hops are named in main, because the renderer has no ledger to name conversations no window
   * is running.
   */
  readonly reading: ChainReading
  /**
   * Join of `reading`. Conversations are named by agent name (else working-folder basename, else
   * id). Two of one identity read the same, so chain and request keep the ids.
   */
  readonly sentence: string
  /**
   * Everything the asking conversation holds (its root, then open pieces), not narrowed to
   * `about`. Empty means it holds nothing.
   */
  readonly work: readonly WorkInHand[]
  readonly about: AboutWork
  /** Resolved in main because the raising row lives in the asker's ledger. */
  readonly raisedBy: HowItWasRaised
  /**
   * Separate from raisedBy: a this-app question has no card but may still offer choices. Says
   * nothing about whether this window may press it.
   */
  readonly offered: OfferedAnswer | null
  /**
   * From the same row as raisedBy/about/offered. For a provider-raised question it is for
   * display only (its card answers it). Null when no row was found.
   */
  readonly asked: AskedQuestion | null
}

/**
 * Copied unchanged from RaisedQuestion, because answers are matched against the labels exactly
 * as written.
 */
export interface AskedQuestion {
  readonly files?: QuestionFiles
  readonly move?: MoveOffer
  readonly prompt: string
  /** Only the last pass-up's addition; earlier hops' context is not copied. */
  readonly context: string | null
  readonly passedUp: boolean
  /** In order asked. Each part's id is the answer key respondUserInput takes. */
  readonly parts: readonly UserInputQuestion[]
}

/**
 * Work the asking conversation holds (its root and open pieces), not what the question is
 * about. See AboutWork for that.
 */
export interface WorkInHand {
  /** Label as a person says it, e.g. W1.2. */
  readonly label: string
}

/**
 * A union so work exists only on the named arm. The middle arm exists because a named piece
 * may not resolve on read (partial import, unparsed row, generation rebuild). An unreadable
 * question row lands on nothing-recorded-it.
 */
export type AboutWork =
  /** The asker named a piece and it resolved to a label. */
  | { readonly is: 'the-asker-named-it'; readonly work: WorkInHand }
  /** A row named a piece that the asker's ledger cannot resolve; carries no work. */
  | { readonly is: 'named-work-nothing-answers-to' }
  /** Nothing readable names the work: the usual case for provider questions and permissions. */
  | { readonly is: 'nothing-recorded-it' }

/** The `is` word alone, for tables that must be exhaustive over it (ABOUT_WORK_SAYS). */
export type AboutWorkIs = AboutWork['is']

/** Names are resolved in main; the renderer cannot name conversations no window runs. */
export interface ChainHop {
  /** The waiting conversation's name. */
  readonly waiting: string
  /**
   * Null is the person. It is null rather than "you" so an agent named "you" cannot pass as the
   * person.
   */
  readonly on: string | null
}

/** Named hops. chainSentence is built from this so both renderings agree. */
export interface ChainReading {
  /**
   * Asker first. When the chain ends at a person and its last link names an agent, one more hop
   * says what that agent owes the person (worker waiting on pm, pm waiting on you); a link already
   * owed by the person adds none. An unfollowable chain gets no person's hop.
   */
  readonly hops: readonly ChainHop[]
  /** The walk was stopped (cycle or CHAIN_HOP_LIMIT), so hops never end at the person. */
  readonly unfollowable: boolean
}

/**
 * A request the channel refused: one hop to the person, aged from `at`, and no parent may
 * answer it. Kept apart from PersonsQuestion so questionsForAPerson stays limited to
 * questions.
 */
export interface PersonsDecision {
  readonly recordedRequestType?: ProviderRequestEvent['type']
  /** The routed request itself — open, and never travelled. */
  readonly request: RequestOnlyAPersonCanSettle
  /** Always one hop, ending at the person (decisionReading). */
  readonly reading: ChainReading
  /** The reading joined: *"worker waiting on you"*, always, whatever the depth. */
  readonly sentence: string
  /**
   * From CHANNEL_REFUSAL_SENTENCES, rendered in main so the window does not bundle
   * @brobot2/runtime.
   */
  readonly says: string
  /** The asking conversation's open work, as on PersonsQuestion.work. */
  readonly work: readonly WorkInHand[]
  /**
   * The request as its card draws it, read from the asking conversation's record — present only
   * while that conversation runs with no window holding it, so a person can answer it from the
   * queue without opening it.
   */
  readonly card?: CardNobodyHolds
}

/** A request a provider raised and a card answers: a permission, or its own question. */
export type ProviderRequestEvent = Extract<
  RuntimeEvent,
  { type: 'permission_request' | 'user_input_request' }
>

/** A request in a conversation no window holds, with what its card's words depend on. */
export interface CardNobodyHolds {
  readonly asked: ProviderRequestEvent
  /** When the provider raised it: the press names its card with this. */
  readonly at: number
  readonly provider: Provider
  readonly profileId: string
}

/**
 * A card a running conversation waits on now, held or not: all a client needs to draw it without
 * that conversation's transcript.
 */
export interface PendingCard extends CardNobodyHolds {
  readonly sessionId: string
  readonly cwd: string
  readonly hasACommander: boolean
  /** The person's queue lists it too, so Waiting on you draws it from there. */
  readonly routed?: true
}
