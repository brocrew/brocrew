import type { AskLedgerReference } from './ask-delivery-contracts'
import type { SendReceipt } from './tool-outcome'
import type { RecordedMoveOffer } from './move-contracts'
import type { ChannelRefusal, UserInputQuestion } from '@brobot2/runtime'

/** A file a to-do hands the person, kept as a resource of the piece the to-do is about. */
export interface ActionFile {
  readonly resource: string
  readonly name: string
}

/** What marks a question this app asked as a to-do for a person: the files handed with it. */
export interface ActionAsked {
  readonly files: readonly ActionFile[]
}

export type QuestionFiles = SendReceipt['attachments']

/**
 * Where a request this conversation raised went, written in the asker's ledger. Every routed
 * request gets one, including ones the channel refused (to 'a-person' with `because`), so
 * permission-shaped requests that arrived can still be counted.
 */
export interface RequestRoutedEvent {
  originalOpening?: AskLedgerReference
  type: 'request_routed'
  /**
   * The provider's request id, or this app's own req_ id for a question it asked. The decision
   * and closing rows join on it.
   */
  requestId: string
  /**
   * Who answers. 'a-person' covers a channel refusal (with `because`), a plain provider question,
   * and a question the asker addressed to the person. For 'an-agent', `parent` holds the named
   * agent's conversation id.
   */
  to: 'the-parent' | 'a-person' | 'an-agent'
  /** Set only when the channel refused the request, so `to: 'a-person'` does not imply it. */
  because?: ChannelRefusal
  /**
   * Who may answer: the conversation that gave the work for 'the-parent', the named agent for
   * 'an-agent'. On a refused request it is the giver, when there is one, so that conversation's
   * answer_question meets the refusal. Absent otherwise.
   */
  parent?: string
}

/**
 * A question this app asked for a conversation (ask_question / request_action). It has its own
 * row because the app may not write a provider's user_input_request, and unlike that row it can
 * name the piece it is about.
 */
export interface QuestionAskedEvent {
  files?: QuestionFiles
  move?: RecordedMoveOffer
  /** It asks a person to do something rather than answer (`request_action`), with these files. */
  action?: ActionAsked
  type: 'question_asked'
  /**
   * This app's own req_<uuid> id, so it cannot collide with provider ids. The routing row and the
   * closing rows carry the same id.
   */
  requestId: string
  /**
   * The piece the question is about, already checked as held by the asker. Absent for a question
   * about no piece, and on older passed-up rows.
   */
  piece?: string
  /**
   * That piece's label, present only beside `piece`, so a surface can name it without walking the
   * tree.
   */
  label?: string
  /**
   * Only on older rows (nothing writes it now): the request id of the question this row carried
   * up, whose words `prompt` repeats verbatim.
   */
  passedUpFrom?: string
  /**
   * Only on older passed-up rows: what the passing conversation added, kept apart from `prompt`
   * so the original words stay distinguishable.
   */
  context?: string
  /**
   * The asker's own words, verbatim. On an older passed-up row these are the original asker's
   * words.
   */
  prompt: string
  /**
   * A list even though this app asks one part, so the same reader renders it and a provider's
   * multi-part question.
   */
  questions: readonly UserInputQuestion[]
}

/**
 * A request still open when the app stopped. Start-up repair writes it for conversations that
 * are not running (never on a timer), because a provider's pending request dies with its process
 * and writes nothing. It is not user_decision or request_resolved because nobody settled it and
 * the provider did not resolve it.
 */
export interface RequestStrandedEvent {
  type: 'request_stranded'
  /** Same id as the RequestRoutedEvent it closes. */
  requestId: string
}

/**
 * A request thrown away when its work was stopped. askTheWorkToStop writes one per still-open
 * provider request before calling the provider's interrupt (Codex's interrupt may never
 * return), because the adapters safe-reject those requests without writing anything. It is not
 * user_decision because nobody decided.
 */
export interface RequestInterruptedEvent {
  type: 'request_interrupted'
  /** Same id as the RequestRoutedEvent it closes. */
  requestId: string
}

/**
 * The asker withdrew its question (withdraw_question). Written in the asker's ledger, it closes
 * the routing as withdrawn.
 */
export interface QuestionWithdrawnEvent {
  type: 'question_withdrawn'
  /** Same id as the RequestRoutedEvent it closes. */
  requestId: string
}

/**
 * Nothing writes this any more. The fold still reads older rows, each a passed-up question that
 * ended with the piece it was about.
 */
export interface QuestionEndedWithItsPieceEvent {
  type: 'question_ended_with_its_piece'
  /** Same id as the RequestRoutedEvent it closes. */
  requestId: string
  /** How the piece ended, as the question it carried ended. */
  ending: 'work-replied' | 'work-withdrawn' | 'work-closed'
}

/**
 * The conversation a question was addressed to was deleted before it answered. Written in the
 * asker's ledger, it closes the question. A quit that leaves the conversation open does not
 * write one.
 */
export interface QuestionRecipientEndedEvent {
  type: 'question_recipient_ended'
  /** Same id as the RequestRoutedEvent it closes. */
  requestId: string
  /** The conversation that ended — the one the routing named as who answers. */
  recipient: string
}

/**
 * Nothing writes this any more. It stays so older rows still parse: each set escalatedAt on a
 * routed question without closing it.
 */
export interface RequestEscalatedEvent {
  type: 'request_escalated'
  /** The request's own id — the same one {@link RequestRoutedEvent.requestId} opened the row with. */
  requestId: string
}
