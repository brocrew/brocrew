import {
  AS_A_DELIVERY,
  anEndedPieceSaid,
  takeBackDetail,
  theQuestionsItEnded,
  whatReachedItsHolder,
} from './delivery'
import { type WaitOnAsked } from '../host-split/host-command-contracts'
import {
  type AgentToolDefinition,
  agentToolHandlerInput,
  toolArgumentsAtHandler,
} from '@brobot2/runtime'
import { type AgentToolHost } from './host'
import { type Caller } from '../conversation-caller'
import { DONE, doneWithThePiece, keptResources, tookOnForPerson } from '../agent-tool-answer-words'
import { WORK_FIELD_WORDS } from '../../../shared/work-fields'
import { sendOverflowSaid } from '../send-overflow'
import { HELD_FORMS_WITH_EXTENSIONS_SAID } from '../../../shared/documents'
import { PIECE_TITLE_CHARS } from '../../../shared/piece-called'
import type { ToolName } from './catalog'
import {
  WORK_SEARCH_WORDS,
  workSearchHitLines,
  workSearchInWords,
  workSearchNotes,
  workSearchRefusal,
} from '../../../shared/work-search-words'
import { answer, refusalAnswer } from './answers'
import { SHORT_REPLY_CHARACTERS, shortList } from './long-replies'
import { refuseTool } from './refusals'
import { conversationSearchQuery } from '../../../shared/work-search'
import { z } from 'zod'
import { CURRENT_RULES_CHARS, LONG_TEXT_SAID, PREVIEW_CHARS } from '../../../shared/text-budgets'

interface WithdrawTaskArguments {
  readonly piece: string
  readonly reason?: string
}

const WITHDRAW_PIECE_ARGUMENT = 'piece' satisfies keyof WithdrawTaskArguments
const WITHDRAW_REASON_ARGUMENT = 'reason' satisfies keyof WithdrawTaskArguments

interface UpdateWorkArguments {
  readonly definition_of_done?: string
  readonly piece?: string
  readonly title?: string
  readonly status?: string
  readonly on?: WaitOnAsked
  readonly brief?: string
  readonly close?: boolean
  readonly resources?: readonly string[]
  readonly current_goal?: string
  /** Previous name for current_goal; still accepted. */
  readonly current_rules?: string
}

const UPDATE_PIECE_ARGUMENT = 'piece' satisfies keyof UpdateWorkArguments

const UPDATE_TITLE_ARGUMENT = 'title' satisfies keyof UpdateWorkArguments

const UPDATE_STATUS_ARGUMENT = 'status' satisfies keyof UpdateWorkArguments

const UPDATE_ON_ARGUMENT = 'on' satisfies keyof UpdateWorkArguments

/** The argument `on` replaced, refused by name so a caller learns what to say instead. */
const UPDATE_WAITING_ARGUMENT = 'waiting'

const UPDATE_DONE_ARGUMENT = 'definition_of_done' satisfies keyof UpdateWorkArguments

const UPDATE_BRIEF_ARGUMENT = 'brief' satisfies keyof UpdateWorkArguments

const UPDATE_CLOSE_ARGUMENT = 'close' satisfies keyof UpdateWorkArguments

const UPDATE_RESOURCES_ARGUMENT = 'resources' satisfies keyof UpdateWorkArguments

const UPDATE_RULES_ARGUMENT = 'current_goal' satisfies keyof UpdateWorkArguments

const UPDATE_OLD_RULES_ARGUMENT = 'current_rules' satisfies keyof UpdateWorkArguments

/** The keys of `update_work`'s `on`, in the order a refusal names them. */
const WAIT_ON_KINDS = [
  'agent',
  'person',
  'time',
  'event',
] as const satisfies readonly (keyof WaitOnAsked)[]

/** The trimmed single wait `on` names, or null; a malformed `on` also pushes a problem. */
function whatTheWaitNames(on: unknown, problems: string[]): WaitOnAsked | null {
  if (on === undefined) return null
  const named =
    on !== null && typeof on === 'object' && !Array.isArray(on)
      ? Object.entries(on as Record<string, unknown>)
      : null
  const [only] = named ?? []
  if (
    named === null ||
    named.length !== 1 ||
    only === undefined ||
    !(WAIT_ON_KINDS as readonly string[]).includes(only[0]) ||
    typeof only[1] !== 'string' ||
    only[1].trim() === ''
  ) {
    problems.push(
      `${UPDATE_ON_ARGUMENT} must name exactly one of ${WAIT_ON_KINDS.join(', ')}, as a word: such as { "person": "<the question's id>" }`,
    )
    return null
  }
  return { [only[0]]: only[1].trim() } as WaitOnAsked
}

interface TakeOnWorkArguments {
  readonly definition_of_done: string
  readonly piece?: string
  readonly inputs?: readonly string[]
  readonly title: string
  readonly brief: string
}

export function createWithdrawTaskTool(
  host: Pick<AgentToolHost, 'takeBackPiece' | 'whatToCallTheConversation' | 'whyWhatIsHeldWaits'>,
  by: Caller,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'withdraw_task',
    description:
      "Withdraw an open child task when needed. Any conversation may withdraw it. Leave work the person gave to the person, or ask them before withdrawing it. A holder that received the first brief is told with its next input who withdrew the piece and why. The notice starts no turn. When the task has a conversation giver and a different conversation withdraws it, that giver is told too. This acts on the task with that label, not on its conversation, which keeps its other tasks and can take new ones. Give a reason when you end someone else's work. Structural conversation roots are unchanged.",
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: {
      piece: z
        .string()
        .describe(
          'The open child task to withdraw, by its label or id. Structural conversation roots are unchanged.',
        ),
      reason: z
        .string()
        .optional()
        .describe(
          'Why you are withdrawing this task. The holder reads it with your name if it received the first brief. A conversation giver other than you reads it too. Leave it out when you have no reason to add.',
        ),
    } satisfies Readonly<Record<keyof WithdrawTaskArguments, z.ZodType>>,
    call: async (args) => {
      const piece = args[WITHDRAW_PIECE_ARGUMENT]
      const reason = args[WITHDRAW_REASON_ARGUMENT]
      if (typeof piece !== 'string' || piece.length === 0) {
        return refusalAnswer(
          refuseTool('malformed-request', {
            problems: [`${WITHDRAW_PIECE_ARGUMENT} is required`],
          }),
        )
      }
      if (reason !== undefined && typeof reason !== 'string') {
        return refusalAnswer(
          refuseTool('malformed-request', { problems: ['reason must be text or left out'] }),
        )
      }
      const words = reason?.trim() ? reason : undefined
      const outcome = await host.takeBackPiece({ piece, ...(words ? { reason: words } : {}) }, by)
      if (!outcome.ok && 'ended' in outcome.refused) {
        const refused = outcome.refused
        const { nextSteps, ...ended } = refused.ended
        const payload = {
          ...refuseTool(refused.rail, takeBackDetail(piece, { ...refused, ended })),
          reason: anEndedPieceSaid(refused.ended, refused.readAt),
        }
        return nextSteps === undefined ? refusalAnswer(payload) : answer(payload, payload.reason)
      }
      if (!outcome.ok) {
        return refusalAnswer(
          refuseTool(outcome.refused.rail, takeBackDetail(piece, outcome.refused)),
        )
      }
      const owner = host.whatToCallTheConversation(outcome.owner)
      return answer(
        {
          outcome: 'ok',
          piece: outcome.piece,
          label: outcome.label,
          state: 'withdrawn',
          tookBackTheMessage: outcome.tookBackTheMessage,
          endedQuestions: outcome.endedQuestions,
          delivery: outcome.delivery,
          ...(outcome.delivery === 'not-delivered' ? { whyNotTold: outcome.whyNotTold } : {}),
          ...(outcome.askedItsTurnToStop ? { askedItsTurnToStop: true } : {}),
        },
        `${outcome.label} is taken back — ${owner} no longer owes it${
          outcome.tookBackTheMessage
            ? ', and the message carrying it was taken back before it was sent'
            : ''
        }${theQuestionsItEnded(outcome.endedQuestions)}${
          outcome.askedItsTurnToStop ? '; its turn was asked to stop' : ''
        }. ${whatReachedItsHolder(
          owner,
          outcome.label,
          outcome,
          outcome.askedItsTurnToStop || outcome.atAService ? 'a-stop-asked' : 'a-stop',
          host.whyWhatIsHeldWaits(outcome.owner),
        )}`,
      )
    },
  }
}

export function createUpdateWorkTool(
  host: Pick<
    AgentToolHost,
    'updateWork' | 'setCurrentRules' | 'whatToCallTheConversation' | 'whyWhatIsHeldWaits'
  >,
  by: Caller,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'update_work',
    // A malformed `on` reaches this tool's own refusal, which says what to send instead.
    handlerOwnsMissingInput: true,
    description:
      "The giver normally maintains a task’s brief and done condition; the holder maintains work taken on for the person. Name a piece of work, say where it stands, give it a new brief, close it, or keep files for it. Title your own conversation’s work — its root, or a piece you took on for a person — or a piece you gave; set the current status line of a piece you hold or gave, or mark it as waiting on purpose with on, which names what will end the wait: another piece or an agent’s answer, a person’s answer or to-do, a time, or a job or background task. A question in your reply is not a request: to wait on a person, ask with ask_question first and name its id. resources keeps files for any piece you hold, your own conversation’s work included, as what you made — and for a piece you gave, as its inputs: the agent holding it is told their ids. close: true ends an open child task without a reply. Any conversation may close it. Leave work the person gave to the person, or ask them before closing it. A holder that received the first brief is told with its next input who closed the piece and why. The notice starts no turn. When the task has a conversation giver and a different conversation closes it, that giver is told too. A closed task keeps its outcome; to have more work done, give it again to the same conversation. Give a reason when you end someone else's work, so its holder knows why. Structural conversation roots are unchanged. For work a conversation gave, brief replaces its brief and is sent to the agent holding it as a message of its own, in your words — or, while the piece’s first brief is still held for that agent, goes out in its place. A service is told only if the work reached it. A new brief reaches its holder with its next input; nothing starts it just to deliver it. Files you add reach it at once when it is free or has stopped, else once its turn ends: the answer says which. If your conversation’s work has no title yet, name it after what the person asked for. Name the piece by its label (W1.2) or id — you must name it to brief or close it — or leave it out when you hold only one. The newest title, status line, brief and done condition stand; a title, a status line and what you made are kept without a notice. A close can send its reason as part of the holder notice. Only a title changes on a piece that has ended.",
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: {
      piece: z
        .string()
        .optional()
        .describe(
          'The piece, by its label (W1.2) or id. Leave it out when you hold only one — your own conversation’s work counts, and a piece whose brief has not reached you yet does not — except to brief or close, which require the piece to be named.',
        ),
      title: z
        .string()
        .optional()
        .describe(
          `Its new title: one line, at most ${String(PIECE_TITLE_CHARS)} characters. The giver or holder normally names a task.`,
        ),
      status: z
        .string()
        .optional()
        .describe(
          `A status line of at most ${String(PREVIEW_CHARS)} characters, or the reason for closing. A long close reason is kept in a file. Refused on an ended piece.`,
        ),
      on: z
        .looseObject({
          agent: z
            .string()
            .optional()
            .describe(
              'Another open piece, by its label (W1.2) or id, or the id of an open question you asked an agent.',
            ),
          person: z
            .string()
            .optional()
            .describe(
              'The id of an open question you asked a person (ask_question with who_answers a-person) or a to-do you asked of them (request_action). A question in your reply is not one: ask it with the tool first.',
            ),
          time: z
            .string()
            .optional()
            .describe(
              "A real future deadline or backstop, such as 2026-10-15T09:00:00Z; the app wakes the holder then. For another piece's result, use on.agent.",
            ),
          event: z
            .string()
            .optional()
            .describe(
              'The id of a scheduled job or background task running in the conversation holding the piece.',
            ),
        })
        .optional()
        .describe(
          'Marks the status line in this call as a deliberate wait, naming what will end it: exactly one of agent, person, time or event. The piece then reads waiting on purpose, not stalled, until a new brief, a follow-up about it, a reply, or a status line without on. Needs status.',
        ),
      definition_of_done: z
        .string()
        .optional()
        .describe(
          `The new done condition. ${LONG_TEXT_SAID} The giver normally maintains it. Omit it to keep the current condition.`,
        ),
      brief: z
        .string()
        .optional()
        .describe(
          `A new brief for a named task. The giver normally maintains it. ${LONG_TEXT_SAID} A root’s brief stays as recorded. The holder is told about work a conversation gave. If the first brief is held, the new brief rides with it. Refused with close.`,
        ),
      close: z
        .boolean()
        .optional()
        .describe(
          'true ends an open child task without a reply; any conversation may close it. Leave work the person gave to the person, or ask them before closing it. A holder that received the first brief is told with its next input who closed the piece and why. The notice starts no turn. When the task has a conversation giver and a different conversation closes it, that giver is told too. A closed task stays closed: to have more work done, give it again to its conversation. With no reason, the notice says “no reason given”. You can keep ending evidence with resources. Refused with brief or definition_of_done.',
        ),
      resources: z
        .array(z.string())
        .optional()
        .describe(
          `Files to keep for the piece — ${HELD_FORMS_WITH_EXTENSIONS_SAID} — anywhere; a relative path is read from your own working directory. Each is copied and hashed: as inputs when you add files to work you gave, and as evidence when closing. Other files are kept with the task.`,
        ),
      current_goal: z
        .string()
        .optional()
        .describe(
          `Your conversation’s current goal, a few short lines such as ‘tonight keep the pace at 3 pieces an hour’, at most ${String(CURRENT_RULES_CHARS)} characters. Every turn’s footer shows it until you change it. Send it whole each time; empty clears it. Needs no piece.`,
        ),
      current_rules: z
        .string()
        .optional()
        .describe('Previous name for current_goal; still accepted.'),
    } satisfies Readonly<Record<keyof UpdateWorkArguments, z.ZodType>>,
    call: async (args) => {
      const piece = args[UPDATE_PIECE_ARGUMENT]
      const title = args[UPDATE_TITLE_ARGUMENT]
      const status = args[UPDATE_STATUS_ARGUMENT]
      const on = args[UPDATE_ON_ARGUMENT]
      const brief = args[UPDATE_BRIEF_ARGUMENT]
      const condition = args[UPDATE_DONE_ARGUMENT]
      const close = args[UPDATE_CLOSE_ARGUMENT]
      const paths = args[UPDATE_RESOURCES_ARGUMENT]
      const rules =
        args[UPDATE_RULES_ARGUMENT] === undefined
          ? args[UPDATE_OLD_RULES_ARGUMENT]
          : args[UPDATE_RULES_ARGUMENT]
      const problems: string[] = []
      if (
        rules !== undefined &&
        (typeof rules !== 'string' || rules.trim().length > CURRENT_RULES_CHARS)
      ) {
        problems.push(
          `${UPDATE_RULES_ARGUMENT} must be text of at most ${String(CURRENT_RULES_CHARS)} characters, or empty to clear it`,
        )
      }
      if (piece !== undefined && (typeof piece !== 'string' || piece.length === 0)) {
        problems.push(`${UPDATE_PIECE_ARGUMENT} must be a piece's label or id, or left out`)
      }
      const said = (value: unknown, most: number | null, argument: string): string | null => {
        if (value === undefined) return null
        const trimmed = typeof value === 'string' ? value.trim() : ''
        if (trimmed === '' || (most !== null && trimmed.length > most)) {
          problems.push(
            most === null
              ? `${argument} must say something`
              : `${argument} must be a line of 1 to ${String(most)} characters`,
          )
          return null
        }
        return trimmed
      }
      const newTitle = said(title, PIECE_TITLE_CHARS, UPDATE_TITLE_ARGUMENT)
      const newStatus = said(status, close === true ? null : PREVIEW_CHARS, UPDATE_STATUS_ARGUMENT)
      // Unlike a title, the brief is passed on untrimmed.
      if (brief !== undefined && (typeof brief !== 'string' || brief.trim() === '')) {
        problems.push(`${UPDATE_BRIEF_ARGUMENT} must say something`)
      }
      if (condition !== undefined) {
        if (typeof condition !== 'string' || condition.trim() === '')
          problems.push(WORK_FIELD_WORDS.blank)
      }
      if (close !== undefined && typeof close !== 'boolean') {
        problems.push(`${UPDATE_CLOSE_ARGUMENT} must be true or false, or absent`)
      }
      if (Object.hasOwn(args, UPDATE_WAITING_ARGUMENT)) {
        problems.push(
          `${UPDATE_WAITING_ARGUMENT} is replaced by ${UPDATE_ON_ARGUMENT}, which names what ends the wait. Send one of: on: {person: "<question id>"} after asking a person with ask_question or request_action; on: {agent: "W1.2"} for another piece, or on: {agent: "<question id>"} for a question to an agent; on: {time: "2026-10-15T09:00:00Z"}; on: {event: "<job or background task id>"}`,
        )
      }
      const waitsOn = whatTheWaitNames(on, problems)
      if (waitsOn !== null && status === undefined) {
        problems.push(
          `${UPDATE_ON_ARGUMENT} needs ${UPDATE_STATUS_ARGUMENT}: a line saying what it waits for`,
        )
      } else if (waitsOn !== null && brief !== undefined) {
        problems.push(
          `${UPDATE_ON_ARGUMENT} and ${UPDATE_BRIEF_ARGUMENT} contradict each other: a new brief ends a wait on purpose`,
        )
      }
      if (
        paths !== undefined &&
        (!Array.isArray(paths) || !paths.every((one) => typeof one === 'string' && one.length > 0))
      ) {
        problems.push(`${UPDATE_RESOURCES_ARGUMENT} must be a list of paths, or absent`)
      }
      const closes = close === true
      const keeps = Array.isArray(paths) && paths.length > 0
      const actsOnAPiece =
        title !== undefined ||
        status !== undefined ||
        brief !== undefined ||
        condition !== undefined ||
        closes ||
        keeps
      if (!actsOnAPiece && rules === undefined) {
        problems.push(
          `say ${UPDATE_TITLE_ARGUMENT}, ${UPDATE_STATUS_ARGUMENT}, ${UPDATE_BRIEF_ARGUMENT}, ${UPDATE_DONE_ARGUMENT}, ${UPDATE_CLOSE_ARGUMENT}, ${UPDATE_RESOURCES_ARGUMENT}, ${UPDATE_RULES_ARGUMENT}, or several`,
        )
      }
      if (closes && (brief !== undefined || condition !== undefined)) {
        problems.push(
          brief !== undefined
            ? `${UPDATE_CLOSE_ARGUMENT} and ${UPDATE_BRIEF_ARGUMENT} contradict each other: a piece you close is given no new brief`
            : "close and definition_of_done can't go together: a closed piece takes no new done condition.",
        )
      }
      if ((brief !== undefined || closes) && piece === undefined) {
        problems.push(
          `${UPDATE_PIECE_ARGUMENT} is required to give a new brief or to close: name the piece`,
        )
      }
      if (problems.length > 0) {
        return refusalAnswer(refuseTool('malformed-request', { problems }))
      }
      // Current rules belong to the caller's conversation, not to a piece: written after the
      // piece's update succeeds, so a refused update leaves them as they were.
      const newRules = typeof rules === 'string' ? rules.trim() : null
      const rulesSaved =
        newRules === ''
          ? 'Your current goal is cleared.'
          : 'Your current goal is saved; every turn’s footer shows it.'
      if (newRules !== null && !actsOnAPiece) {
        await host.setCurrentRules(newRules, by)
        return answer({ outcome: 'ok' }, rulesSaved)
      }
      const updated = await host.updateWork(
        {
          piece: typeof piece === 'string' ? piece : null,
          title: newTitle,
          status: newStatus,
          on: waitsOn,
          definitionOfDone: typeof condition === 'string' ? condition : null,
          brief: typeof brief === 'string' ? brief : null,
          close: closes,
          resources: Array.isArray(paths) ? (paths as string[]) : [],
        },
        by,
      )
      if (!updated.ok) {
        // A ResourceRefusal already carries outcome: 'refused', so it is returned as is.
        if ('resourceRefusal' in updated) {
          const { resourceRefusal } = updated
          return answer(
            { ...resourceRefusal },
            `refused (${resourceRefusal.rail}): ${resourceRefusal.reason}`,
          )
        }
        if (updated.rail === 'that-piece-has-ended') {
          const { nextSteps, ...detail } = updated.detail
          const payload = {
            ...refuseTool(updated.rail, detail),
            reason: anEndedPieceSaid(updated.detail, updated.readAt),
          }
          return nextSteps === undefined ? refusalAnswer(payload) : answer(payload, payload.reason)
        }
        if (updated.rail === 'malformed-request' && typeof updated.detail.taskChoice === 'string') {
          const taskChoice = updated.detail.taskChoice
          return answer(
            { ...refuseTool(updated.rail, updated.detail), reason: taskChoice },
            taskChoice,
          )
        }
        return refusalAnswer(refuseTool(updated.rail, updated.detail))
      }
      let rulesSaid: string | null = null
      if (newRules !== null) {
        try {
          await host.setCurrentRules(newRules, by)
          rulesSaid = rulesSaved
        } catch {
          // The piece's update already landed, so this answer still says so.
          rulesSaid = 'Your current goal was not saved; send current_goal again.'
        }
      }
      const owner = host.whatToCallTheConversation(updated.owner)
      // The lead names the label unless the call spelled it exactly.
      const lead =
        typeof piece === 'string' && piece === updated.label
          ? DONE
          : doneWithThePiece(updated.label)
      const lines = [
        ...(updated.closed === null &&
        updated.delivery !== 'not-delivered' &&
        updated.delivery !== 'after-it-ended'
          ? [lead]
          : []),
        ...(updated.definitionOfDone == null
          ? []
          : [`The done condition for ${updated.label} changed.`]),
        ...(updated.kept.length === 0
          ? []
          : [keptResources(updated.kept.map((one) => one.resource))]),
        ...(updated.overflow ?? []).map((one) => sendOverflowSaid(one).trim()),
        ...(updated.closed === null
          ? []
          : [
              `${updated.label} is closed — ${owner} no longer owes it${
                updated.closed.tookBackTheMessage
                  ? ', and the message carrying its brief was taken back before it was sent'
                  : ''
              }${theQuestionsItEnded(updated.closed.endedQuestions)}${
                updated.askedItsTurnToStop ? '; its turn was asked to stop' : ''
              }.`,
            ]),
        ...(updated.delivery === null
          ? []
          : [
              whatReachedItsHolder(
                owner,
                updated.label,
                updated,
                updated.closed !== null
                  ? updated.askedItsTurnToStop || updated.atAService
                    ? 'a-stop-asked'
                    : 'a-stop'
                  : updated.rebriefed
                    ? 'a-new-brief'
                    : 'its-inputs',
                host.whyWhatIsHeldWaits(updated.owner),
              ),
            ]),
        ...(rulesSaid === null ? [] : [rulesSaid]),
      ]
      return answer(
        {
          outcome: 'ok',
          piece: updated.piece,
          label: updated.label,
          ...(updated.title === null ? {} : { title: updated.title }),
          ...(updated.status === null ? {} : { status: updated.status }),
          ...(updated.rebriefed ? { rebriefed: true } : {}),
          ...(updated.kept.length === 0 ? {} : { resources: updated.kept }),
          ...(updated.closed === null
            ? {}
            : {
                state: 'closed',
                tookBackTheMessage: updated.closed.tookBackTheMessage,
                endedQuestions: updated.closed.endedQuestions,
                ...(updated.askedItsTurnToStop ? { askedItsTurnToStop: true } : {}),
              }),
          ...(updated.delivery === null ? {} : { delivery: AS_A_DELIVERY[updated.delivery] }),
          ...(updated.delivery === 'not-delivered' ? { whyNotTold: updated.whyNotTold } : {}),
        },
        lines.join(' '),
      )
    },
  }
}

export function createTakeOnWorkTool(
  host: Pick<AgentToolHost, 'takeOnWork'>,
  by: Caller,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'take_on_work',
    handlerOwnsMissingInput: true,
    description:
      "Only for a request a person typed in your own conversation. For work an agent gave you, keep working on that piece; don't call this. Give a short brief and definition_of_done. The piece goes under your current work; name piece if that is unclear. A recorded agent giver is told. Leave work the person gave to the person, or ask them before closing or withdrawing it. Finish with reply_to_parent, then tell the person here.",
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: Object.fromEntries(
      Object.entries({
        title: z
          .string()
          .describe(
            `What the piece is called — what the person asked for: one line, at most ${String(PIECE_TITLE_CHARS)} characters.`,
          ),
        definition_of_done: z.string().describe(WORK_FIELD_WORDS.condition),
        brief: z.string().describe(WORK_FIELD_WORDS.brief),
        piece: z
          .string()
          .optional()
          .describe(
            'The work you hold to put this under, by label or id. Leave it out when your current work is clear.',
          ),
        inputs: z
          .array(z.string())
          .optional()
          .describe(
            'Files holding the detail. Relative paths use this conversation’s working folder.',
          ),
      } satisfies Readonly<Record<keyof TakeOnWorkArguments, z.ZodType>>).map(([field, schema]) => [
        field,
        agentToolHandlerInput(schema),
      ]),
    ),
    call: async (args) => {
      args = toolArgumentsAtHandler(args)
      // Passed through unfiltered so takeOnWorkRequestSchema, which is strict, refuses an unknown
      // key.
      const taken = await host.takeOnWork(args, by)
      if (!taken.ok) {
        if ('resourceRefusal' in taken)
          return answer(
            { ...taken.resourceRefusal },
            `refused (${taken.resourceRefusal.rail}): ${taken.resourceRefusal.reason}`,
          )
        const refused = refuseTool(taken.rail, taken.detail)
        return refusalAnswer(refused)
      }
      return answer(
        {
          outcome: 'ok',
          piece: taken.piece,
          label: taken.label,
          title: taken.title,
          under: taken.root,
          notice: taken.notice,
          queued: taken.queued,
        },
        [
          tookOnForPerson(taken.label, taken.root),
          ...(taken.notice === null
            ? []
            : [
                taken.notice === 'sent'
                  ? 'The giver was told.'
                  : taken.notice === 'held'
                    ? 'The note is waiting for the giver.'
                    : 'The giver could not be told.',
              ]),
          ...(taken.queued ? ['The work is queued.'] : []),
          ...(taken.overflow ?? []).map((one) => sendOverflowSaid(one).trim()),
        ].join(' '),
      )
    },
  }
}

export function createSearchWorkTool(
  host: Pick<AgentToolHost, 'searchWork'>,
  me: string,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'search_work',
    description: WORK_SEARCH_WORDS.description,
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: {
      ...conversationSearchQuery.shape,
      words: conversationSearchQuery.shape.words.describe(WORK_SEARCH_WORDS.input),
      profile: conversationSearchQuery.shape.profile.describe('Only this profile’s conversations'),
      from: conversationSearchQuery.shape.from.describe('Last active from'),
      to: conversationSearchQuery.shape.to.describe('Last active until'),
    },
    call: async (args) => {
      const input = conversationSearchQuery.safeParse(args)
      if (!input.success) {
        const refused = workSearchRefusal('invalid')
        return answer(refused, `refused (${refused.rail}): ${refused.reason}`)
      }
      const found = (await host.searchWork?.(me, input.data)) ?? {
        ok: false as const,
        reason: 'unavailable' as const,
      }
      if (!found.ok) {
        const refused = workSearchRefusal(found.reason)
        return answer(refused, `refused (${refused.rail}): ${refused.reason}`)
      }
      const whole = workSearchInWords(found.page)
      const matched = found.page.hits.length
      const short =
        whole.length <= SHORT_REPLY_CHARACTERS
          ? undefined
          : shortList(
              (shown) =>
                shown === matched
                  ? `${String(matched)} ${matched === 1 ? 'conversation matches' : 'conversations match'}, each cut short:`
                  : `${String(matched)} conversations match; the first ${String(shown)}, each cut short:`,
              workSearchHitLines(found.page),
              workSearchNotes(found.page),
            )
      return answer({ outcome: 'ok', ...found.page }, whole, short)
    },
  }
}
