import { ASKED_TO_STOP } from '../../../shared/how-work-stopped'
import {
  type AgentToolDefinition,
  agentToolHandlerInput,
  toolArgumentsAtHandler,
} from '@brobot2/runtime'
import { type AgentToolHost } from './host'
import { type Caller } from '../conversation-caller'
import { conversationLine } from '../../../shared/conversation-address'
import { type RequestState, type VisibleQuestion } from '../../../shared/question-contracts'
import { REQUEST_IS_OPEN, theChannelRefusalIn } from '../../../shared/questions'
import { type ToolName } from './catalog'
import { outboundOverflowSaid, sendOverflowAttachment } from '../send-overflow'
import { sendResourcesInput, sendResourcesProblem } from './send-resources'
import { answer, refusalAnswer, sendAnswer } from './answers'
import { clockTime } from '../../../shared/clock'
import { carryQuestionRefusal, refuseTool } from './refusals'
import {
  countedBy,
  countsSaid,
  listedOf,
  skippedQuestionRecordsSentence,
  theListingAsked,
  unreadQuestionRowsSentence,
  whenSkipped,
} from './listings'
import { whatBecameOfTheStop } from './delivery'
import { type readerFields } from './reader-inputs'
import { workRequestRefused } from '../spawn-rails'
import { z } from 'zod'
import {
  ANSWER_ANSWERS_ARGUMENT,
  ANSWER_CANNOT_ARGUMENT,
  ANSWER_INTERRUPT_ARGUMENT,
  ANSWER_QUESTION_ARGUMENT,
  ASKED_BY_ARGUMENT,
  ASKED_BY_SAYS,
  type AnswerQuestionArguments,
} from './question-arguments'
import { LONG_TEXT_SAID } from '../../../shared/text-budgets'

const HOW_TO_LIST_MORE_QUESTIONS =
  'list_questions takes state — open, ended or all — and limit, which is how many ended questions it lists, newest first.'

/** Whether this caller may answer it: not a person's to decide, and not its asker's provider's own. */
const answerableByYou = (one: VisibleQuestion): boolean =>
  one.request.went.is !== 'the-person-the-channel-left-it-with' && one.byItsProvider !== true

const questionPayload = (one: VisibleQuestion): Readonly<Record<string, unknown>> => ({
  question: one.request.requestId,
  asked_by: one.askerAddress ?? one.request.askedBy,
  state: one.request.state,
  answerable_by_you: answerableByYou(one),
  because: theChannelRefusalIn(one.request),
  went_to: one.request.went.to,
  ...(one.stalledRecipient === undefined
    ? {}
    : { delivery: 'stalled after a reminder', recipient: one.stalledRecipient }),
  words: one.words,
  asked_at: one.request.at,
  ended_at: one.request.endedAt,
})

const endedQuestionPayload = (one: VisibleQuestion): Readonly<Record<string, unknown>> => ({
  question: one.request.requestId,
  asked_by: one.askerAddress ?? one.request.askedBy,
  state: one.request.state,
  asked_at: one.request.at,
  ended_at: one.request.endedAt,
})

const QUESTION_STATE_SENTENCE: Partial<Readonly<Record<RequestState, string>>> = {
  stranded:
    'the app restarted while it was waiting — that conversation is still there, ask it again',
  // `interrupted` is written when the stop is asked, before the provider is told, so the turn
  // may still have completed.
  interrupted: `the work it was raised in was ${ASKED_TO_STOP}, so it was never answered — that conversation is still there, ask it again`,
  // Says the request ended, not who ended it: the actor is on the work_taken_back row.
  'work-withdrawn':
    'the work it was about was taken back, so nothing is left to decide — that conversation is still there, and list_tasks says what it holds now',
  // Likewise: the actor is on the work_closed row.
  'work-closed':
    'the work it was about was closed, so nothing is left to decide — that conversation is still there, and list_tasks says what it holds now',
  // The twin for a hand-back: it says the request ended, and the reply row names who replied.
  'work-replied':
    'the work it was about was handed back, so nothing is left to decide — that conversation is still there, and list_tasks says what it holds now',
  // An abandoned request is not offered again, so this does not say 'ask it again'.
  abandoned:
    'the conversation that raised it stopped while it was waiting, and the request stopped with it, so it cannot be answered',
  'forwarding-retired':
    'it was a copy passed up, and nothing carries an answer back any more, so it cannot be answered',
}

const askerLine = (one: VisibleQuestion): string =>
  one.askerAddress === undefined || one.askerAddress === one.request.askedBy
    ? one.askerCalled
    : `${one.askerCalled} · ${one.askerAddress}`

const questionLine = (one: VisibleQuestion): string => {
  const said = QUESTION_STATE_SENTENCE[one.request.state]
  const refused = theChannelRefusalIn(one.request)
  const recipient = one.stalledRecipient
  const delivery =
    recipient === undefined
      ? ''
      : ` · stalled after a reminder · conversation ${recipient.address} · ${recipient.title}`
  return `  ${one.request.requestId} · from ${askerLine(one)} · ${one.request.state}${
    said === undefined ? '' : ` (${said})`
  }${
    refused === null
      ? // Addressed to a person, yet the caller may still answer it (admitAnswer).
        one.request.went.is === 'the-person-the-asker-named'
        ? ' · addressed to a person, and it is still yours to answer if you know'
        : ''
      : ` · a person answers this one (${refused})`
  }${one.byItsProvider === true ? ' · a person answers this one at its card' : ''}${delivery}${wordsMissingClause(one)}`
}

/**
 * The words open with this app's sentence naming the asker (questionText); the asker's own
 * start at the second paragraph.
 */
const subjectOf = (words: string): string => {
  const paragraphs = words.split('\n\n')
  const first =
    (paragraphs[1] ?? paragraphs[0] ?? '')
      .split('\n')
      .find((said) => said.trim() !== '')
      ?.trim() ?? ''
  return first.length <= 120 ? first : `${first.slice(0, 119)}…`
}

const endedQuestionLine = (one: VisibleQuestion): string => {
  const said = QUESTION_STATE_SENTENCE[one.request.state]
  return `  ${one.request.requestId} · from ${askerLine(one)} · ${one.request.state}${
    said === undefined ? '' : ` (${said})`
  }`
}

const wordsMissingClause = (one: VisibleQuestion): string =>
  // A channel-refused question is already marked as a person's, so it gets no missing-words clause.
  one.request.went.is !== 'the-person-the-channel-left-it-with' && one.words === null
    ? ' · this app does not hold the words for this one — it cannot be answered from here'
    : ''

export function createAnswerQuestionTool(
  host: Pick<
    AgentToolHost,
    | 'answerQuestion'
    | 'nameByItsWork'
    | 'nameByItsWorkUnder'
    | 'theConversationAddressed'
    | 'whatToCallTheConversation'
    | 'whyWhatIsHeldWaits'
  >,
  by: Caller,
  me: string,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'answer_question',
    handlerOwnsMissingInput: true,
    description: `Answer a question addressed to your conversation, or say you can't, with cannot_answer: why, and who might know. Find the answer however you need — yourself, by asking others, by reading transcripts or by giving work — and answer in your own words. Only the person answers questions and actions addressed to them. If you asked and no longer need it, withdraw your request; withdrawal does not answer it. The app sends you the question, the id to quote and the asked_by beside it. Hand files with resources. ${LONG_TEXT_SAID} By default the asker reads your answer as soon as its turn can stop for it. A turn waiting on an answer or started by the person finishes first. Give interrupt: false to let the current turn finish. Its other questions stay open.`,
    /**
     * QUESTION_RAILS refuse a question the channel left with a person. The stop needs no card: a
     * card would hold the answer for a click the stop is there to avoid.
     */
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: Object.fromEntries(
      Object.entries({
        [ANSWER_QUESTION_ARGUMENT]: z
          .string()
          .describe('The question id, exactly as the app gave it to you.'),
        // Tells apart two questions that share an id.
        [ASKED_BY_ARGUMENT]: z.string().optional().describe(ASKED_BY_SAYS),
        [ANSWER_ANSWERS_ARGUMENT]: z
          .array(
            z.object({
              part: z
                .string()
                .describe('The part id, exactly as the app listed it under this question.'),
              answer: z
                .array(z.string())
                .describe(
                  'What you choose for that part — one option label, unless the part says it takes more than one. A part that takes an answer of your own takes your words here instead.',
                ),
            }),
          )
          .optional()
          .describe(
            'One entry per part the question asks about. A question with a part left out is refused and nothing is sent. Leave it out only when you give cannot_answer.',
          ),
        [ANSWER_CANNOT_ARGUMENT]: z
          .string()
          .optional()
          .describe(
            "You can't answer it: say why, and who might know if you can. The one who asked is told.",
          ),
        resources: sendResourcesInput,
        [ANSWER_INTERRUPT_ARGUMENT]: z
          .boolean()
          .optional()
          .describe(
            `When false, the asker reads your answer after its current turn. Otherwise an eligible turn is asked to stop. Its other questions stay open.`,
          ),
        // `satisfies` limits the fields to AnswerQuestionArguments, so an extra one, such as who
        // answered, is a compile error.
      } satisfies Readonly<Record<keyof AnswerQuestionArguments, z.ZodType>>).map(
        ([field, schema]) => [field, agentToolHandlerInput(schema)],
      ),
    ),
    call: (args) =>
      (async () => {
        args = toolArgumentsAtHandler(args)
        const { question } = args
        const askedBy = args[ASKED_BY_ARGUMENT]
        const problems: z.core.$ZodIssue[] = []
        const problem = (
          field: keyof AnswerQuestionArguments,
          message: string,
          index?: number,
          child?: 'part' | 'answer',
        ): void => {
          problems.push({
            code: 'custom',
            path: [
              field,
              ...(index === undefined ? [] : [index]),
              ...(child === undefined ? [] : [child]),
            ],
            message,
          })
        }
        if (question === undefined)
          problem('question', 'required; send the question id as non-empty text')
        else if (typeof question !== 'string')
          problems.push({
            code: 'invalid_type',
            path: ['question'],
            expected: 'string',
            message: 'expected text',
          })
        else if (question.length === 0)
          problem('question', 'send the question id as non-empty text')
        // Refused, not ignored: ignoring it would fall back to the id alone.
        if (askedBy !== undefined && (typeof askedBy !== 'string' || askedBy.length === 0)) {
          problem('asked_by', 'send the asking conversation as non-empty text, or leave it out')
        }
        // Only the shape is checked here; whether the answer fits the question is
        // answerToForward's.
        const answers: { part: string; answer: string[] }[] = []
        const cannot = args[ANSWER_CANNOT_ARGUMENT]
        const resources = sendResourcesInput.safeParse(args.resources)
        if (!resources.success) problem('resources', sendResourcesProblem)
        if (cannot !== undefined) {
          if (typeof cannot !== 'string' || cannot.length === 0) {
            problem('cannot_answer', 'send a non-empty text reason, or leave it out')
          }
          if (args.answers !== undefined) {
            problem(
              'answers',
              `send ${ANSWER_ANSWERS_ARGUMENT} or ${ANSWER_CANNOT_ARGUMENT}, not both`,
            )
          }
        } else if (!Array.isArray(args.answers)) {
          problem(
            'answers',
            `required; send a list of parts with their answers, or a reason in ${ANSWER_CANNOT_ARGUMENT}`,
          )
        } else {
          for (const [index, one] of args.answers.entries()) {
            const given: Record<string, unknown> =
              typeof one === 'object' && one !== null ? (one as Record<string, unknown>) : {}
            const part: unknown = given['part']
            // `chosen`, not `answer`: a local `answer` would shadow the imported payload helper.
            const chosen: unknown = given['answer']
            if (typeof part !== 'string' || part.length === 0) {
              problem('answers', 'required; send the part id as non-empty text', index, 'part')
              continue
            }
            if (!Array.isArray(chosen) || chosen.some((member) => typeof member !== 'string')) {
              problem('answers', 'send a list of text choices', index, 'answer')
              continue
            }
            answers.push({ part, answer: chosen as string[] })
          }
        }
        const interruptAsked = args[ANSWER_INTERRUPT_ARGUMENT]
        if (interruptAsked !== undefined && typeof interruptAsked !== 'boolean') {
          problem('interrupt', 'send true or false, or leave it out')
        }
        if (!resources.success || problems.length > 0) {
          const fields = [
            ANSWER_QUESTION_ARGUMENT,
            ASKED_BY_ARGUMENT,
            ANSWER_ANSWERS_ARGUMENT,
            ANSWER_CANNOT_ARGUMENT,
            'resources',
            ANSWER_INTERRUPT_ARGUMENT,
          ]
          const detail = workRequestRefused(problems, args, fields)
          const unknown = Object.keys(args).filter((key) => !fields.includes(key))
          if (unknown.length === 0) return refusalAnswer(refuseTool('malformed-request', detail))
          const names = unknown.slice(0, 3).map((key) => {
            const name = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(key) ? key : 'unknown field'
            return `${name}: not a field of answer_question; use ${fields.join(', ')}`
          })
          if (unknown.length > 3) names.push('Other unknown fields were also sent.')
          // A new detail object, so names the caller sent are not marked as this app's own words
          // (problemsInItsOwnWords).
          return refusalAnswer(
            refuseTool('malformed-request', { problems: [...detail.problems, ...names] }),
          )
        }
        // No rail here: whose question it is and whether anyone still waits are the host's to
        // decide.
        const answered = await host.answerQuestion(
          {
            questionId: question as string,
            answers,
            askedBy:
              typeof askedBy === 'string'
                ? host.theConversationAddressed(askedBy, by, me, 'answering')
                : null,
            cannot: typeof cannot === 'string' ? cannot : null,
            ...(resources.data === undefined ? {} : { resources: resources.data }),
            interrupt: interruptAsked !== false,
          },
          by,
        )
        if (!answered.ok) {
          const { refusal } = answered
          const carried = 'outcome' in refusal ? { ...refusal } : carryQuestionRefusal(refusal)
          return answer(carried, carried.reason)
        }
        const recipient = answered.receipt?.recipient
        const deliveredTo = answered.deliveredTo ?? answered.asked
        const asker =
          recipient === undefined
            ? host.nameByItsWorkUnder(deliveredTo, answered.piece)
            : conversationLine(recipient.address, recipient.title)
        const why = host.whyWhatIsHeldWaits(deliveredTo)
        // Names the asker briefly: the sentence before it names it in full.
        const stopped =
          answered.stop === undefined || answered.stop.stop === 'not-needed'
            ? null
            : whatBecameOfTheStop(
                answered.stop,
                host.whatToCallTheConversation(deliveredTo),
                typeof cannot === 'string' ? 'your reason' : 'your answer',
                (conversation) => conversation === me,
                (conversation) => host.nameByItsWork(conversation),
                why !== null,
              )
        const waitsForItsTurn = answered.held === true && answered.stop?.stop !== 'asked'
        const waits = why === null ? '' : ` ${why}`
        const keptForLater =
          why !== null || (recipient?.state.kind === 'queued' && !waitsForItsTurn)
        const hasIt = keptForLater
          ? `Your answer is held for ${asker}`
          : !waitsForItsTurn
            ? `${asker} has your answer and can go on`
            : stopped === null
              ? `${asker} reads your answer when the turn it is running ends`
              : `Your answer is held for ${asker}`
        const toldWhen = keptForLater
          ? ', when what is held for it goes in,'
          : waitsForItsTurn
            ? ', when the turn it is running ends,'
            : ''
        const said =
          answered.kept !== undefined
            ? `The question is closed. ${answered.kept}`
            : typeof cannot === 'string'
              ? `${asker} is told${toldWhen} you cannot answer it, and why; the question is closed.${waits}`
              : answered.notAsked.length === 0
                ? `${hasIt}.${waits}`
                : `${hasIt}, except ${answered.notAsked.join(', ')}: ` +
                  (answered.notAsked.length === 1
                    ? 'its question does not ask about that part, so it was not sent.'
                    : 'its question does not ask about those parts, so they were not sent.') +
                  waits
        const files = answered.files ?? []
        const attachments =
          answered.overflow === undefined
            ? files
            : [...files, sendOverflowAttachment(answered.overflow)]
        return answer(
          {
            outcome: 'ok',
            question: answered.question,
            agent: answered.asked,
            // Always present, so an empty list is a count, not an omission.
            not_asked: answered.notAsked,
            ...(answered.receipt === undefined ? {} : { receipt: answered.receipt }),
            ...(attachments.length === 0 ? {} : { resources: attachments }),
            // Present only when the answer waits for the asker's next start.
            ...(answered.kept === undefined ? {} : { kept: answered.kept }),
            ...(stopped === null ? {} : stopped.structured),
          },
          (stopped === null ? said : `${said} ${stopped.said}`) +
            (answered.overflow === undefined ? '' : outboundOverflowSaid(answered.overflow)),
        )
      })().then(sendAnswer),
  }
}

export function createListQuestionsTool(
  host: Pick<AgentToolHost, 'questionsListedFor'>,
  me: string,
  readerInputs: ReturnType<typeof readerFields>['readerInputs'],
  readerFieldRefusal: ReturnType<typeof readerFields>['readerFieldRefusal'],
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'list_questions',
    handlerOwnsMissingInput: true,
    description:
      'Questions waiting on you — from the conversations you started, and from any agent that asked you by name — with the words to answer. The ones that are over are counted and not listed: state: "ended" or "all" lists them too, newest first and as many as limit says, each with how it ended and without its words. Each one also reaches you as a message, and this app starts you for it if nothing is running in you; it stays here until it is answered or ends. Answer one with answer_question, quoting its id — and its asked_by too when another row shares that id.',
    /** Its arguments choose how much is listed, never whose. */
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: Object.fromEntries(
      Object.entries(readerInputs.list_questions).map(([field, schema]) => [
        field,
        agentToolHandlerInput(schema),
      ]),
    ),
    call: async (args) => {
      args = toolArgumentsAtHandler(args)
      const asked = theListingAsked(args.state, args.limit)
      if ('problems' in asked) {
        return readerFieldRefusal('list_questions', args, asked.problems)!
      }
      const fieldRefusal = readerFieldRefusal('list_questions', args)
      if (fieldRefusal !== null) return fieldRefusal
      // `me` is fixed by this toolset, so no argument can name another conversation.
      const listed = host.questionsListedFor(me)
      const waiting = listed.questions
      const open = waiting.filter((one) => REQUEST_IS_OPEN[one.request.state])
      const yours = open.filter(answerableByYou)
      const aPersons = open.filter((one) => !answerableByYou(one))
      // Counted by asker: several requests can freeze one conversation.
      const frozen = new Set(aPersons.map((one) => one.request.askedBy)).size
      const listing = listedOf(waiting, asked, {
        open: (one) => REQUEST_IS_OPEN[one.request.state],
        kept: () => false,
        endedAt: (one) => one.request.endedAt,
      })
      const notListed = countedBy(listing.rest, (one) => one.request.state)
      const standing = `${
        yours.length === 0 ? 'nothing is waiting on you' : `${String(yours.length)} waiting on you`
      }${
        aPersons.length === 0
          ? ''
          : `; ${String(aPersons.length)} waiting on a person, not on you — ${
              frozen === 1 ? 'that conversation is' : `those ${String(frozen)} conversations are`
            } frozen until somebody decides`
      }`
      const notListedLine =
        listing.rest.length === 0 ? [] : [`not listed: ${countsSaid(notListed)}.`]
      const unread = [
        ...(listed.rowsUnread === 0 ? [] : [unreadQuestionRowsSentence(listed.rowsUnread)]),
        ...whenSkipped(listed.ledgersSkipped, skippedQuestionRecordsSentence),
      ]
      const short = [
        listing.whole.length === 0 ? `${standing}.` : `${standing}:`,
        ...listing.whole.map(
          (one) =>
            `${questionLine(one)} · asked ${clockTime(one.request.at)}${
              one.words === null ? '' : `\n    ${subjectOf(one.words)}`
            }`,
        ),
        ...(listing.ended.length === 0
          ? []
          : ['over, newest first:', ...listing.ended.map(endedQuestionLine)]),
        ...notListedLine,
        ...unread,
      ].join('\n')
      return answer(
        {
          outcome: 'ok',
          listed: asked.listing,
          questions: [
            ...listing.whole.map(questionPayload),
            ...listing.ended.map(endedQuestionPayload),
          ],
          // Always present: `{}` means nothing was left out.
          not_listed: notListed,
          // Always present, so 0 is a count, not an omission.
          rows_unread: listed.rowsUnread,
        },
        [
          waiting.length === 0
            ? 'no conversation you started has asked you anything'
            : [
                ...(asked.listing === 'ended'
                  ? [`${standing}.`]
                  : [
                      listing.whole.length === 0 ? `${standing}.` : `${standing}:`,
                      ...listing.whole.map((one) =>
                        one.words === null
                          ? questionLine(one)
                          : `${questionLine(one)}\n${one.words
                              .split('\n')
                              .map((said) => (said === '' ? said : `    ${said}`))
                              .join('\n')}`,
                      ),
                    ]),
                ...(listing.ended.length === 0
                  ? asked.listing === 'ended'
                    ? ['no question asked of you is over']
                    : []
                  : ['over, newest first:', ...listing.ended.map(endedQuestionLine)]),
                ...(listing.rest.length === 0
                  ? []
                  : [`not listed: ${countsSaid(notListed)}. ${HOW_TO_LIST_MORE_QUESTIONS}`]),
              ].join('\n'),
          ...unread,
        ].join('\n'),
        short,
      )
    },
  }
}
