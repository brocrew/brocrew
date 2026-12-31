import type { SendReceipt } from '../../shared/tool-outcome'
import { questionPromptForModel, type ReadableSendOverflow } from './send-overflow'
import { ANSWER_QUESTION_INSTRUCTION, questionPartWords } from './outbound-question-words'
import { anAgents, putTogether, type WordsPutTogether } from './agents-words'
import type { ResourceRefusal } from '../resources/resources'
import type {
  QuestionFiles,
  QuestionRecipient,
  RoutedRequest,
} from '../../shared/question-contracts'
import type { ChannelRefusal } from '@brobot2/runtime'
import type { UserInputQuestion } from '@brobot2/runtime'
import { REQUEST_IS_OPEN } from '../../shared/questions'
import type { RailPermanence } from '../../shared/refusals'
import type { RefusalRemedy } from '../../shared/refusals'

/**
 * Answer lookups see only requests routed to the caller (questionsRoutedTo), so
 * "not yours" and "no such request" get one refusal and ids cannot be probed.
 * Requests left with a person stay in scope and are refused as a-person-answers-this-one.
 */
export const QUESTION_RAILS = [
  /** Covers every reason the id is not among the requests routed to the caller. */
  'no-question-by-that-name',
  /**
   * Routed to the caller but a person's to settle. detail.because names the kind when known.
   * Checked before the ending.
   */
  'a-person-answers-this-one',
  'person-addressed-request',
  /** The request is closed or was already answered in this run; detail.state says how. */
  'question-has-already-ended',
  /** answerToForward decides whether an answer can be sent; its refusal is in detail.said. */
  'that-answer-cannot-be-sent',
  /**
   * Provider request ids are session-local, so several askers can share one id.
   * The caller names one with asked_by; the app does not guess.
   */
  'more-than-one-question-has-that-id',
  /**
   * The id is routed to the caller, but not from the conversation asked_by names.
   * A stranger and a child get the same answer.
   */
  'that-conversation-did-not-ask-that',
  /** The named piece is not one this ask can be about. */
  'no-open-work-by-that-name',
  // No agent name, or nothing running or recorded in its place.
  'no-agent-you-can-ask-by-that-name',
  'no-open-question-you-asked-by-that-name',
  /**
   * The question named no piece and more than one received piece could be meant;
   * detail.held lists their labels.
   */
  'name-the-piece-you-ask-about',
  /** A question about work named no piece and none could be picked. */
  'no-piece-to-ask-about',
  'no-conversation-gave-this-work',
  'move-offer-not-available',
  'move-offer-is-held',
  'move-excerpt-not-in-source',
] as const

export type QuestionRail = (typeof QUESTION_RAILS)[number]

/** retryable is derived from this table, so the two cannot disagree. */
const PERMANENCE: Readonly<Record<QuestionRail, RailPermanence>> = {
  'move-offer-not-available': 'permanent',
  'move-offer-is-held': 'while-this-holds',
  'move-excerpt-not-in-source': 'permanent',
  'no-question-by-that-name': 'permanent',
  'a-person-answers-this-one': 'permanent',
  'person-addressed-request': 'permanent',
  'question-has-already-ended': 'permanent',
  'that-answer-cannot-be-sent': 'while-this-holds',
  'more-than-one-question-has-that-id': 'permanent',
  'that-conversation-did-not-ask-that': 'permanent',
  'no-open-work-by-that-name': 'permanent',
  'no-agent-you-can-ask-by-that-name': 'permanent',
  'no-open-question-you-asked-by-that-name': 'permanent',
  'name-the-piece-you-ask-about': 'permanent',
  'no-piece-to-ask-about': 'permanent',
  'no-conversation-gave-this-work': 'permanent',
}

export function questionPermanenceOf(rail: QuestionRail): RailPermanence {
  return PERMANENCE[rail]
}

/** Only the two while-this-holds rails carry a remedy. */
const REMEDY: Readonly<Record<QuestionRail, RefusalRemedy | null>> = {
  'move-offer-not-available': null,
  'move-offer-is-held': 'make-the-same-call-when-this-settles',
  'move-excerpt-not-in-source': null,
  'no-question-by-that-name': null,
  'a-person-answers-this-one': null,
  'person-addressed-request': null,
  'question-has-already-ended': null,
  'that-answer-cannot-be-sent': 'answer-every-part-the-request-asks-for',
  'more-than-one-question-has-that-id': null,
  'that-conversation-did-not-ask-that': null,
  'no-open-work-by-that-name': null,
  'no-agent-you-can-ask-by-that-name': null,
  'no-open-question-you-asked-by-that-name': null,
  'name-the-piece-you-ask-about': null,
  'no-piece-to-ask-about': null,
  'no-conversation-gave-this-work': null,
}

export function questionRemedyOf(rail: QuestionRail): RefusalRemedy | null {
  return REMEDY[rail]
}

/**
 * No field carries the request's prompt. askers is the only field naming askers,
 * and only of requests routed to the caller.
 */
export interface QuestionRefusalDetail {
  /** The request id this call named, echoed back so a model can match refusal to request. */
  question?: string
  /** One of CHANNEL_REFUSALS; set only on a-person-answers-this-one. */
  because?: ChannelRefusal
  /** The ending that prevents an answer, or explains why the caller's own question needs no withdrawal. */
  state?: RoutedRequest['state']
  /** When that question ended, in epoch milliseconds. */
  at?: number
  /** Where the answer or decline to the caller's own question can be read. */
  itsAnswer?: AnAnswerOnItsWay
  /** What the answer machinery said — present only on `that-answer-cannot-be-sent`. */
  said?: string
  /** The piece name as the caller spelled it; set only on no-open-work-by-that-name. */
  piece?: string
  /**
   * Labels of the pieces that have reached the caller; set only on name-the-piece-you-ask-about.
   */
  held?: readonly string[]
  /** Askers of requests routed to the caller under this id, in routing order. */
  askers?: readonly string[]
  /** The agent name as the caller gave it, echoed on no-agent-you-can-ask-by-that-name. */
  agent?: string
}

/** Where the answer to an asker's own question is when it tries to withdraw it. */
export type AnAnswerOnItsWay =
  | 'held-and-this-turn-is-stopping'
  | 'held-until-this-turn-ends'
  | 'held-until-the-limit-resets'
  | 'already-sent'

export interface QuestionRefusal {
  readonly rail: QuestionRail
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string
  readonly remedy: RefusalRemedy | null
  readonly detail: QuestionRefusalDetail
}

/**
 * Model-facing: each states a fact about this call or instructs.
 */
const QUESTION_SENTENCES: Readonly<Record<QuestionRail, string>> = {
  'move-offer-not-available': 'This request cannot be offered for a move.',
  'move-offer-is-held':
    'This request is still being recorded, so it cannot be offered for a move yet.',
  'move-excerpt-not-in-source':
    'That excerpt does not match the person’s current message. Copy one continuous passage word for word. Spaces and line breaks may differ. Leave out move_excerpt only if the whole message and its attachments belong in the destination.',
  'no-question-by-that-name':
    'nobody is waiting on you for a request by that id, so nothing was answered. list_questions names the requests you can answer — from conversations you started, and agents that asked you; sending that id again will never succeed.',
  'a-person-answers-this-one':
    'that one is a person’s to settle rather than a question you can answer, so nothing was sent and it is still waiting for a person. Leave it for that person; retrying your answer will never succeed.',
  'person-addressed-request':
    'only the person can answer this request. If you asked it and no longer need it, withdraw it.',
  'question-has-already-ended':
    'no further answer is owed: that question has ended, so nobody is waiting and nothing was sent. The detail says how it ended; retrying this id cannot work.',
  'that-answer-cannot-be-sent':
    'that answer cannot be sent as it stands, so nothing was sent. Answer every part it asks about, choosing one of its options unless it takes an answer of your own. The request is still waiting.',
  'more-than-one-question-has-that-id':
    'name which one you mean: make the same call again with asked_by set to one of the conversations the detail lists. More than one conversation you started raised a request with that id, so nothing was sent; the id alone will never be enough.',
  'that-conversation-did-not-ask-that':
    'make the same call again with asked_by set to one of the conversations the detail lists: the one you named raised no request with that id, so nothing was sent, and naming it again will never succeed.',
  'no-open-work-by-that-name':
    'you hold no open piece by that name, so nothing was asked and nobody was told. list_tasks names the pieces you hold, and a question has to name one of those; sending that name again will never succeed.',
  'no-agent-you-can-ask-by-that-name':
    'there is no other agent by that id or piece label that you can ask, so nothing was asked and nobody was told. list_agents names the agents you can ask; asking by that name again will never succeed.',
  'no-open-question-you-asked-by-that-name':
    'you have no open question by that id — you did not ask it, or it has ended — so nothing was withdrawn. Use the id ask_question returned; withdrawing this one again will never succeed.',
  'name-the-piece-you-ask-about':
    'you hold more than one piece, so say which one this question is about: ask again naming it as piece. The detail lists the ones that have reached you; nothing was asked and nobody was told.',
  'no-piece-to-ask-about':
    'you hold no open piece of work that has reached you, so nothing was asked. A question to another agent needs no piece; otherwise do the work here until you hold a piece to ask about.',
  'no-conversation-gave-this-work':
    'no conversation gave you this work. If you meant to ask the person, use who_answers: a-person.',
}

/**
 * When the caller's own question was already answered or declined, says where
 * the reply is; otherwise the rail's sentence.
 */
function aQuestionThatWasAnsweredSentence(detail: QuestionRefusalDetail): string {
  const ended =
    detail.state === 'answered' ? 'answered' : detail.state === 'rejected' ? 'declined' : null
  if (ended === null || detail.itsAnswer === undefined) {
    return QUESTION_SENTENCES['no-open-question-you-asked-by-that-name']
  }
  const reply = detail.state === 'answered' ? 'its answer' : 'the reply declining it'
  switch (detail.itsAnswer) {
    case 'held-and-this-turn-is-stopping':
      return `stop here and read ${reply}: that question was already ${ended}, so nothing was withdrawn. This turn is being stopped, so ${reply}, held for you, comes in now.`
    case 'held-until-this-turn-ends':
      return `end this turn to read ${reply} before you report on that question: it was already ${ended}, so nothing was withdrawn, and ${reply} is held for you until this turn ends.`
    case 'held-until-the-limit-resets':
      return `end this turn to read ${reply} before you report on that question: it was already ${ended}, so nothing was withdrawn, and ${reply} is held for you until this turn ends, or longer if your usage limit still holds then.`
    case 'already-sent':
      return `read ${reply}, which was sent to you as a message: that question was already ${ended}, so nothing was withdrawn.`
  }
}

/** Explain a known ending without copying the caller's question id into the reason. */
function aQuestionThatEndedSentence(detail: QuestionRefusalDetail): string {
  if (detail.state === undefined || REQUEST_IS_OPEN[detail.state]) {
    return QUESTION_SENTENCES['no-open-question-you-asked-by-that-name']
  }
  const instant = new Date(detail.at ?? Number.NaN)
  const ended = Number.isNaN(instant.getTime())
    ? 'This question has already ended. No withdrawal is needed.'
    : detail.state === 'withdrawn'
      ? `This question was already withdrawn at ${instant.toISOString()}. No withdrawal is needed.`
      : `This question ended at ${instant.toISOString()}. No withdrawal is needed.`
  return (detail.state === 'answered' || detail.state === 'rejected') &&
    detail.itsAnswer !== undefined
    ? `${aQuestionThatWasAnsweredSentence(detail)} ${ended}`
    : ended
}

/** Every answer text quotes its question this way; whereItsAnswerIs finds an answer by it. */
export function quotingTheQuestion(id: string): string {
  return `quoting ${id}.`
}

/**
 * Provider request ids are session-local, so a routed question is keyed by asker and id.
 * NUL joins them because a Codex id renders as number:1, which has a colon.
 */
export function questionKey(askedBy: string, requestId: string): string {
  return `${askedBy}\u0000${requestId}`
}

export function refuseQuestion(
  rail: QuestionRail,
  detail: QuestionRefusalDetail = {},
): QuestionRefusal {
  const permanence = questionPermanenceOf(rail)
  return {
    rail,
    permanence,
    retryable: permanence === 'while-this-holds',
    reason:
      rail === 'no-open-question-you-asked-by-that-name'
        ? aQuestionThatEndedSentence(detail)
        : QUESTION_SENTENCES[rail],
    remedy: questionRemedyOf(rail),
    detail,
  }
}

/**
 * request is undefined when nothing routed to the caller has that id.
 * Kind is checked before the ending.
 */
export function admitAnswer(request: RoutedRequest | undefined): QuestionRefusal | null {
  if (request === undefined) return refuseQuestion('no-question-by-that-name')
  // A question addressed to a person can still be answered by the conversation it is routed to.
  if (request.went.is === 'the-person-the-channel-left-it-with') {
    return refuseQuestion('a-person-answers-this-one', {
      question: request.requestId,
      because: request.went.because,
    })
  }
  // Uses the fold's own table, so this cannot disagree with it about endings.
  if (!REQUEST_IS_OPEN[request.state]) {
    return refuseQuestion('question-has-already-ended', {
      question: request.requestId,
      state: request.state,
    })
  }
  return null
}

export const NOT_A_PERSONS_TO_ANSWER_HERE =
  'That question was asked of another conversation, not of you, so your answer was not sent. Open the conversation that asked it to answer it there.'

export const NO_SUCH_QUESTION_TO_ANSWER =
  'This app has no question by that id in that conversation, so your answer was not sent.'

export type AnswerOutcome =
  | {
      readonly ok: true
      readonly question: string
      readonly asked: string
      /** The piece the question was asked under, by id, or null when it named none. */
      readonly piece: string | null
      /** Parts the caller answered that the question never asked; they were not delivered. */
      readonly notAsked: readonly string[]
      readonly overflow?: ReadableSendOverflow
      readonly files?: SendReceipt['attachments']
      readonly receipt?: SendReceipt
      readonly deliveredTo?: string
      /** Why the answer did not reach the asker; absent when sent or queued. */
      readonly kept?: string
    }
  | { readonly ok: false; readonly refusal: QuestionRefusal | ResourceRefusal }

export function noPieceToAskAbout(named: string, held: readonly string[]): QuestionRefusal {
  if (named !== '') return refuseQuestion('no-open-work-by-that-name', { piece: named })
  return held.length > 1
    ? refuseQuestion('name-the-piece-you-ask-about', { held })
    : refuseQuestion('no-piece-to-ask-about')
}

export type AskOutcome =
  | {
      readonly ok: true
      readonly question: string
      readonly went: QuestionRecipient
      readonly aboutItsRoot: boolean
      readonly delivery?: { readonly receipt: SendReceipt; readonly said: string }
      readonly attachments: SendReceipt['attachments']
      readonly overflowSaid: string
    }
  | { readonly ok: false; readonly refusal: QuestionRefusal }
  | { readonly ok: false; readonly refusal: ResourceRefusal; readonly resourceFailure: true }

/** Options are listed exactly as written; an answer is matched against the exact labels. */
export function questionText(
  asker: {
    readonly called: string
    readonly address: string
  },
  request: {
    id: string
    prompt: string
    questions: readonly UserInputQuestion[]
    raisedBy?: 'this-app' | 'the-provider'
    files?: QuestionFiles
    /** What a conversation passing the question up added, shown apart from the asker's words. */
    context?: string | null
    label?: string | null
  },
): string {
  const about =
    request.label === undefined || request.label === null ? '' : ` about ${request.label}`
  const lines = [
    // asked_by goes beside the id because provider request ids may be shared.
    `${asker.called} is waiting on an answer${about} before it can go on. Answer it with answer_question, quoting ${request.id} with asked_by ${asker.address}.`,
    questionPromptForModel(request.prompt, request.files),
  ]
  // A separate paragraph, so added context never reads as the asker's words.
  if (request.context !== undefined && request.context !== null && request.context !== '') {
    lines.push(`Additional context recorded with the question: ${request.context}`)
  }
  lines.push(
    ...questionPartWords(request.questions, request.raisedBy === 'this-app').map(
      ({ text }) => text,
    ),
    ANSWER_QUESTION_INSTRUCTION,
  )
  return lines.join('\n\n')
}

export type WithdrawQuestionOutcome =
  | { readonly ok: true; readonly question: string }
  | { readonly ok: false; readonly refusal: QuestionRefusal }

/** Where an agent's answer came from when it was not that agent's alone. */
export type AnAnswersOrigin = 'a-person-answered-it-where-it-was-passed-up' | 'asked-of-a-person'

export function answerText(
  /** null means a person answered. */
  answerer: string | null,
  question: {
    readonly id: string
    readonly prompt: string
    readonly label: string | null
  },
  answers: readonly { readonly part: string; readonly answer: readonly string[] }[] | null,
  /** A decline's reason; used only when answers is null. */
  said: string | null = null,
  origin: AnAnswersOrigin | null = null,
): WordsPutTogether {
  const who = answerer ?? 'A person'
  const theirs = (words: string) => (answerer === null ? words : anAgents(words))
  const about = question.label === null ? '' : ` about ${question.label}`
  const lines: (string | WordsPutTogether)[] =
    answers === null
      ? [
          `${who} declined to answer the question you asked${about}, ${quotingTheQuestion(question.id)}`,
        ]
      : [`${who} answered the question you asked${about}, ${quotingTheQuestion(question.id)}`]
  if (answers === null && said !== null) lines.push(putTogether(['It said: ', theirs(said)]))
  if (answers !== null && origin === 'a-person-answered-it-where-it-was-passed-up') {
    lines.push(
      'A person answered earlier in this question’s history. The answer below is in the answering conversation’s own words.',
    )
  }
  lines.push(`You asked: ${question.prompt}`)
  for (const one of answers ?? [])
    lines.push(putTogether([`  ${one.part}: `, theirs(one.answer.join(', '))]))
  return putTogether(lines, '\n\n')
}

/** The two options a to-do offers, and the answers recorded for it. */
export const A_TO_DO_DONE = 'Done'
export const A_TO_DO_NOT_DONE = 'Can’t do it'

/** null unless the answer is exactly A_TO_DO_DONE or A_TO_DO_NOT_DONE. */
export function aToDoAnsweredText(
  answerer: string | null,
  question: { readonly id: string; readonly prompt: string; readonly label: string | null },
  answers: readonly { readonly part: string; readonly answer: readonly string[] }[],
): WordsPutTogether | null {
  const said = answers.find((one) => one.part === 'answer')?.answer
  if (said?.length !== 1 || (said[0] !== A_TO_DO_DONE && said[0] !== A_TO_DO_NOT_DONE)) return null
  const about = question.label === null ? '' : ` about ${question.label}`
  const note = answers
    .filter((one) => one.part === 'note')
    .flatMap((one) => one.answer)
    .join('\n')
    .trim()
  const done = said[0] === A_TO_DO_DONE
  const lines = [
    answerer !== null
      ? `${answerer} answered for the person${about}: ${done ? 'done' : 'can’t do it'}, ${quotingTheQuestion(question.id)}`
      : done
        ? `A person did what you asked them to do${about}, ${quotingTheQuestion(question.id)}`
        : `A person could not do what you asked them to do${about}, ${quotingTheQuestion(question.id)}`,
    `You asked: ${question.prompt}`,
    ...(note === ''
      ? []
      : [putTogether(['Their note: ', answerer === null ? note : anAgents(note)])]),
  ]
  return putTogether(lines, '\n\n')
}
