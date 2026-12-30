import type { MessageRecipientState } from '../../shared/tool-outcome'
import type { Provider } from '@brobot2/shared'
import type { AgentState } from '../../shared/agent-state-contracts'
import type { AppNotice } from '../../shared/app-notice'
import type { QueueOutcome } from '../../shared/runtime-ipc'
import type { AgentsStretch, AnsweredQuestion } from '../../shared/human-answer-contracts'
import type { HandedPath } from '../../shared/attachment-contracts'
import type { TheQuestionItAsks } from '../../shared/conversation-events'
import type { WorkReport } from '../../shared/task-contracts'
import type { GivenFolder } from '../../shared/work-folders'
import type { GivenInput } from '../../shared/documents'
import type { InterruptRefusal } from './interrupt-rails'
import type { BytesToKeep } from './kept-files'
import type { AnswerOutcome } from './question-rails'
import type { QueuedMessage } from './queued-message'
import type { SentFileSuffix } from './send-overflow'

/**
 * TurnFacts without giving/rebriefing. The `?: never` keys matter: excess-property checks apply
 * only to fresh object literals, so Omit alone would still let a variable carrying them through.
 */
export type FactsAQueueCarries = Omit<TurnFacts, 'giving' | 'rebriefing'> & {
  readonly giving?: never
  readonly rebriefing?: never
  readonly providerFailureHolder?: string
}

/**
 * A piece being given: its `work` and `work_given` rows are written from this. The number is
 * taken before the brief is sent, so the brief's sender line can name the label. There is no
 * owner field: only the delivery knows which conversation the brief reaches.
 */
export interface Giving {
  /** `work_<uuid>`, minted before the send. */
  readonly piece: string
  /** The piece it is given under — the giver's own. */
  readonly parent: string
  readonly number: number
  readonly label: string
  readonly giver: string
  readonly title: string
  readonly brief: string
  readonly definitionOfDone: string
  /** The folder the give asked for, as asked, or `null`. */
  readonly folder: string | null
  /**
   * How the app used that folder: the new conversation's working folder, or a grant on the one it
   * has. `null` when the give named none, or for work taken on.
   */
  readonly givenFolder: GivenFolder | null
  /** Kept before the send, so the brief's turn can name them. */
  readonly inputs: readonly GivenInput[]
  /**
   * The bytes {@link inputs} name, kept again in the step that writes their rows: a give can wait
   * between its first keep and its rows, and a delete's cleanup then finds no row naming them.
   */
  readonly inputBytes: readonly BytesToKeep[]
  /** The job's new title: a new conversation's first, or an existing one's replacement. */
  readonly conversationTitle?: string
}

/**
 * What recordTheGive writes: a give's Giving, or a piece taken on for a person (takeOnWork),
 * whose giver is `null`.
 */
export type ThePieceWrittenDown = Omit<Giving, 'giver'> & { readonly giver: string | null }

/** The piece a turn delivers, as the provider is told it (see messageNamingThePiece). */
export interface ThePieceATurnCarries {
  readonly piece: string
  readonly label: string
  readonly title: string | null
  readonly definitionOfDone?: string
  /** Whether these words give the piece, or give it a new brief (`update_work`). */
  readonly as: 'given' | 'rebriefed'
  /** Its inputs, by id and name, as they stand when the words go out. */
  readonly inputs: readonly { readonly resource: string; readonly name: string }[]
  readonly grant?: string
  readonly outputFolder?: string
}

/** One held message of the turn a flush hands over, as runFlush reads it. */
export interface OneMessageOfATurn {
  readonly queued: QueuedMessage
  /** Its own words, or the newest brief of a held give. */
  readonly words: string
  /** Its paths as re-checked at the flush. */
  readonly handed: { readonly paths: HandedPath[] }
  readonly handing: ThePieceATurnCarries | null
}

/**
 * Everything about a turn except its words. Named fields so that two `string | undefined` facts
 * cannot be swapped by position.
 */
export interface TurnFacts {
  readonly sentFileSuffix?: SentFileSuffix
  /**
   * A work report the app sends. It makes the turn app-authored, even from a window, and is
   * carried as `work`.
   */
  readonly report?: WorkReport
  /** The piece these words give, when they are a brief. */
  readonly giving?: Giving
  /** The piece these words give a new brief. */
  readonly rebriefing?: {
    readonly definitionOfDone?: string
    readonly piece: string
    readonly label: string
    readonly title: string
    readonly grant?: string
  }
  /** The piece these words are about (read by thePieceTheseWordsDrive). */
  readonly aboutPiece?: { readonly piece: string; readonly label: string }
  /**
   * The conversation whose words BroBot is carrying. It wins over the caller's own conversation
   * as `relayedFrom`.
   */
  readonly carriedFor?: string
  /** The question these words ask: its asker and request id. */
  readonly asks?: TheQuestionItAsks
  readonly unansweredQuestion?: TheQuestionItAsks
  /**
   * The app's own notice. Without it, an app-authored turn with no report or relayer is drawn as
   * the plan go-ahead (isTheGoAhead).
   */
  readonly appNotice?: AppNotice
  readonly answeredQuestion?: AnsweredQuestion
  /** The stretches of these words another agent wrote; none named, an agent's message is all its. */
  readonly agentsWords?: readonly AgentsStretch[]
  /** A person's words that their assistant passed on, and which conversation that was. */
  readonly viaAssistant?: true
  readonly passedOnBy?: string
  readonly addressedAs?: string
  readonly messageAct?: string
}

/** `'no-such-agent'` is TOOL_REFUSALS' word, kept apart from InterruptRefusal. */
export type InterruptOutcome =
  | {
      readonly ok: true
      readonly agent: string
      /** `false` when nothing was asked; that is not a refusal. */
      readonly asked: boolean
      /** What the agent is doing now, not proof that the work stopped. */
      readonly state: AgentState
      /**
       * Commands the stop ended. Absent when nothing was asked or the turn did not end within the
       * wait.
       */
      readonly ended?: readonly string[]
      readonly stillRunning: readonly string[]
      /**
       * ⚑ No turn ran, and it was held for its moved sign-in with only its background work in the
       * way: this app is reopening it on the current one now, which stops that work.
       */
      readonly reopening?: true
    }
  | {
      readonly ok: false
      readonly refusal: InterruptRefusal | 'no-such-agent'
    }

/** What became of the turn that held words wait behind. */
export type TheStopAMessageGot =
  /** The turn was asked to stop; the message goes out as it ends. */
  | 'asked'
  /** No running turn needed stopping. */
  | 'not-needed'
  /** A person is replacing that turn with their own words; the message goes with or after them. */
  | 'a-person-is-replacing-its-turn'
  /** The turn waits for a person's answer, and stopping it would answer for them. */
  | 'a-person-is-being-asked'
  /** The turn waits for another conversation's answer, and stopping it would answer for that one. */
  | 'it-is-waiting-on-an-answer'
  /** The message is held, and the turn could not be asked to stop. */
  | 'could-not-be-asked'
  /** The service is no longer working on the sender's piece; held words still wait. */
  | 'not-below-you'
  /** A person's own words opened the turn an answer waits behind: it is theirs, and runs on. */
  | 'a-person-started-its-turn'
  /** The turn was already asked to stop and has not ended: the words go in as it ends, unasked again. */
  | 'already-asked'

/** A stop asked for a held message, and whose answer a turn that was not stopped waits on. */
export interface TheStopItsWordsAsked {
  readonly stop: TheStopAMessageGot
  /** The conversation whose answer the turn waits for, on `it-is-waiting-on-an-answer`. */
  readonly askedOf: string | null
  /** On `asked`, the conversation whose turn was asked to stop. */
  readonly stopped?: string
  /** On `asked`, its provider, whose rule a receipt states when the ending is not in yet. */
  readonly provider?: Provider
  /**
   * On `asked`, the wait for what the stop ends. withWhatItsStopLeft removes it before a receipt
   * reads it.
   */
  readonly ending?: Promise<readonly string[] | undefined>
  /** Commands the stop ended. Absent when the turn did not end within the wait. */
  readonly ended?: readonly string[]
  /** What that conversation still runs in the background then. */
  readonly stillRunning?: readonly string[]
}

/** What {@link RuntimeHost.answerQuestion} is asked. */
export interface AnswerQuestionInput {
  questionId: string
  answers: readonly { part: string; answer: readonly string[] }[]
  askedBy?: string | null
  cannot?: string | null
  resources?: readonly string[]
  /**
   * The asker's running turn is to be asked to stop, so the answer is read without waiting —
   * what `answer_question` asks unless its caller says not to. Absent here means no stop.
   */
  interrupt?: boolean
}

/** What {@link RuntimeHost.answerQuestion} answers; with `interrupt`, what became of the stop too. */
export type AnswerWithItsStop =
  | (Extract<AnswerOutcome, { readonly ok: true }> & {
      readonly stop?: TheStopItsWordsAsked
      /** The answer is held behind the asker's running turn, and goes as that turn ends. */
      readonly held?: true
    })
  | Extract<AnswerOutcome, { readonly ok: false }>

/** Delivery and the stop requested for its held words. */
export type MessageNowOutcome = {
  readonly ok: true
  readonly delivery: QueueOutcome
  readonly stop: TheStopAMessageGot
  /** The conversation whose answer the turn waits for, on `it-is-waiting-on-an-answer`. */
  readonly askedOf: string | null
  readonly ended?: readonly string[]
  readonly stillRunning?: readonly string[]
  readonly provider?: Provider
}

/**
 * Which door is resolving a piece label (theConversationAddressed). `reading` and `answering`
 * resolve it to its owner; `messaging` and `interrupting` only within their own reach,
 * otherwise the label comes back as spelled.
 */
export type TheDoorsReach = 'messaging' | 'interrupting' | 'reading' | 'answering'

/** What became of words about a piece told to the conversation holding it. */
export type TellDelivery =
  /** It was free, or stopped and woken: the words went out as its turn now. */
  | 'sent'
  /** It is mid-turn: the words wait for that turn to end. */
  | 'held'
  /** Nothing reached it: {@link Told.whyNotTold} says why, in words a model reads. */
  | 'not-delivered'

/** What became of a new brief: a tell's word, or one of its own two. */
export type NewBriefDelivery =
  | TellDelivery
  /**
   * The piece's give is still held; the new brief goes out as that give's brief and nothing of its
   * own was queued. A give that went out now is `sent`.
   */
  | 'with-its-give'
  /** The piece had ended when the words reached its holder: nothing was sent. */
  | 'after-it-ended'

/** `whyNotTold` is written for a model to read. */
export type Told<D extends NewBriefDelivery = TellDelivery> =
  | { readonly delivery: Exclude<D, 'not-delivered'> }
  | { readonly delivery: 'not-delivered'; readonly whyNotTold: string }

export interface RecordedAgentMessage {
  readonly id: string
  readonly to: string
  readonly state: MessageRecipientState
  readonly senderHistoryUnconfirmed?: true
}
