import { type AConversation, previewOf } from '../../../shared/last-exchange'
import { ASKED_TO_STOP, type WhoStoppedIt, askedByClause } from '../../../shared/how-work-stopped'
import {
  type AgentCard,
  type ListedCard,
  type PieceOnTheCard,
  type WhoseConversation,
} from '../agent-directory'
import { type AgentRecord } from '../host-split/host-command-contracts'
import { oncePerAnswer } from '../../db/session-store'
import { PROFILES_PER_PAGE, type ProfileReport, type WhatThePersonCanEnd } from '../agent-records'
import {
  type AgentToolDefinition,
  agentToolHandlerInput,
  toolArgumentsAtHandler,
} from '@brobot2/runtime'
import { type AgentToolHost } from './host'
import { CONVERSATIONS_LISTED, readDirectoryCursor } from '../agent-directory'
import { type Caller } from '../conversation-caller'
import { EVERY_AGENT_THIS_APP_HOLDS } from '../../../shared/capabilities'
import { isPathSegment } from '../../../shared/profile-name'
import { HOW_A_PIECE_ENDED_SAID, pieceLine } from '../../../shared/piece-called'
import {
  HOW_THE_LAST_TURN_ENDED,
  lastAskedToStop,
  windowsReported,
} from '../agent-tool-answer-words'
import { PROVIDER_NAME, type ProviderUsageReading } from '../../../shared/runtime-ipc'
import { OFFERED_PROVIDERS, type Provider } from '@brobot2/shared'
import { READ_ONE_WITH_READ_DOCUMENT } from '../reply-rails'
import { type ToolName, agentToolInput } from './catalog'
import { WHEN_THE_ASK_LANDED } from './delivery'
import { sameModel } from '../../../shared/model-choice'
import { agentStateWords, rowText } from '../../../shared/agent-state'
import { providerFailureDiagnosis } from '../../../shared/work-reconciliation'
import { answer, answerList, refusalAnswer } from './answers'
import { clockTimeFrom } from '../../../shared/clock'
import { fromClause, madeFileLine, madeFilePayload, receivedPayload } from './documents'
import {
  namedByItsWorkOnce,
  skippedRecordsSentence,
  unreadRowsSentence,
  whenSkipped,
} from './listings'
import { type readerFields } from './reader-inputs'
import { refuseTool } from './refusals'
import { usagePeriod } from '../../usage-readings/usage-period'
import type { ConnectionView } from '../../../shared/connection-views'
import {
  connectionModelsSaid,
  connectionNeedsAttention,
  theConnectionsSaid,
  type ConnectionForAgents,
} from '../connections-said'
import { z } from 'zod'

/** Exported: a test pins this clause by name. */
export const THIS_APP_CANNOT_NAME_IT = 'an agent this app cannot name'

export const whoseText = (whose: WhoseConversation): string => {
  if (whose.is !== 'an-identity-this-app-holds') return THIS_APP_CANNOT_NAME_IT
  return whose.name === whose.profile ? whose.profile : `${whose.name} (${whose.profile})`
}

/** Shared with list_tasks' line (work-board.ts). */
export function theStopOnAPerson(stopped: AgentCard['stoppedOnAPerson']): string {
  return stopped === null
    ? ''
    : ` (its turn is stopped until a person answers ${stopped.asks}, asked at ${clockTimeFrom(stopped.since, stopped.readAt)}, under Waiting on you; nothing sent to it goes in until then)`
}

/** Archiving is a window command only, so the archiver is a person. */
const ARCHIVED_BY = 'a person'

const newlyActiveSaid = (card: ListedCard): string => (card.newlyActive ? ' · newly active' : '')

const archivedSaid = (archivedAt: number, readAt: number): string =>
  ` · archived ${clockTimeFrom(archivedAt, readAt)} by ${ARCHIVED_BY}`

const contextText = (context: AgentCard['context']): string => {
  if (context == null) return ''
  if (context.window === null || context.percentUsed === null) {
    return ` · context ${String(Math.round(context.used))} tokens (window unknown)`
  }
  return ` · context ${String(context.percentUsed)}% of ${String(context.window)} tokens`
}

const cardText = (
  card: AgentCard,
  called: string,
  renderPiece?: (one: PieceOnTheCard) => string,
): string =>
  `${called} · ${whoseText(card.whose)} · ${card.provider === null ? 'provider not recorded' : PROVIDER_NAME[card.provider]} · ${agentStateWords(card.state)}` +
  theStopOnAPerson(card.stoppedOnAPerson) +
  runsOnText(card) +
  (renderPiece === undefined ? '' : contextText(card.context)) +
  (renderPiece === undefined || card.lastActiveAt == null
    ? ''
    : ` · last active ${new Date(card.lastActiveAt).toISOString()}`) +
  `${renderPiece === undefined || card.parentCalled === null ? '' : ` · started by ${card.parentCalled}`}` +
  // Its root, then its open pieces.
  (card.pieces.length === 0
    ? ''
    : ` · holds ${card.pieces.map(renderPiece ?? pieceLabelAndState).join(', ')}`) +
  queuedText(card.queued) +
  // Above 0, its last ending and last ask to stop may be stale.
  (card.rowsUnread === 0
    ? ''
    : ` · ${String(card.rowsUnread)} ${card.rowsUnread === 1 ? 'row' : 'rows'} of its record could not be read`) +
  (card.ledgersSkipped === 0 ? '' : ' · its record could not be read')

const shortCardText = (card: AgentCard, called: string): string =>
  `${called} · ${whoseText(card.whose)} · ${agentStateWords(card.state)}${contextText(card.context)}`

const pieceLabelAndState = (one: PieceOnTheCard): string => pieceWithDetail(one.label, one.state)

const queuedText = (queued: AgentCard['queued']): string =>
  queued === undefined
    ? ''
    : queued === null
      ? ' · its queue could not be read'
      : ` · ${String(queued)} waiting`

const runsOnText = (card: AgentCard): string => {
  const { selected, reported } = card.runsOn
  if (selected === null) return ''
  const requested = reported === null || reported.effort === null ? ' (requested)' : ''
  const effort = selected.effort === null ? '' : ` at ${selected.effort} effort${requested}`
  const differs =
    reported !== null &&
    (!sameModel(reported.model, selected.model) ||
      (reported.effort !== null && reported.effort !== selected.effort))
  const by = card.provider === null ? 'its provider' : PROVIDER_NAME[card.provider]
  const lastSaid =
    reported === null || !differs
      ? ''
      : `, which ${by} last reported as “${reported.model}”${reported.effort === null ? '' : ` at ${reported.effort}`}`
  return ` · on “${selected.model}”${effort}${lastSaid}`
}

const theLastTurnSaid = (
  turn: AgentCard['lastEndedTurn'],
  { took, readAt }: ReturnType<AgentToolHost['whatOpenedItsLastTurn']>,
  named: (who: AConversation) => string,
  askedBy: (by: WhoStoppedIt | null, asker: string | null) => string,
  lastAsk: AgentCard['lastAskToStop'],
): readonly string[] => {
  const asked =
    lastAsk === null
      ? []
      : [
          lastAskedToStop(
            `${clockTimeFrom(lastAsk.at, readAt)}${askedBy(lastAsk.by, lastAsk.asker)}`,
            lastAsk.turn === 'the-turn-that-ended-last'
              ? undefined
              : WHEN_THE_ASK_LANDED[lastAsk.turn],
          ),
        ]
  if (turn === null) return asked
  // Left out when the ask above landed on this same turn.
  const itsAsk =
    turn.who === null || lastAsk?.turn === 'the-turn-that-ended-last'
      ? ''
      : turn.how === 'it-was-stopped'
        ? askedBy(turn.who, turn.asker)
        : `; it had been ${ASKED_TO_STOP}${askedBy(turn.who, turn.asker)}`
  const ran = `Its last turn${turn.startedByItsProvider === true ? ', which its provider started by itself,' : ''} ran from ${clockTimeFrom(turn.startedAt, readAt)} to ${clockTimeFrom(turn.endedAt, readAt)}; ${HOW_THE_LAST_TURN_ENDED[turn.how]}${itsAsk}; ${
    turn.since === 'nothing-has-started-since'
      ? 'nothing has started since'
      : 'a turn is running now'
  }.`
  if (took === null) return [ran, ...asked]
  const together = took.cameWith?.length ?? 0
  const opened =
    together === 0
      ? `It took a message from ${fromClause(took.from, named)}`
      : `It took ${String(together + 1)} messages delivered together; the last was from ${fromClause(took.from, named)}`
  const words = previewOf(took.words)
  return words === null
    ? [`${ran} ${opened}, whose words this app's record could not read.`, ...asked]
    : [`${ran} ${opened}, which starts:`, words, ...asked]
}

const pieceOnTheCardText = (one: PieceOnTheCard, diagnosis?: string): string =>
  pieceWithDetail(pieceLine(one.label, one.title), diagnosis ?? one.state)

const pieceWithDetail = (label: string, detail: string | null): string =>
  `${label}${detail === null ? '' : ` (${detail})`}`

const fullCardText = (card: AgentCard, called: string): string =>
  cardText(card, called, (one) => pieceOnTheCardText(one))

const cardPayload = (card: AgentCard) => ({ ...card, state: agentStateWords(card.state) })

/** `null` when the provider has no word for this window. */
const usageLimitWords = (
  provider: Provider,
  window: string,
  period = usagePeriod(provider, window),
): string | null => {
  const { word, bucketName } = period
  if (word === null) return null
  return bucketName === null || word.endsWith(`(${bucketName})`) ? word : `${word} (${bucketName})`
}

/** A reading whose reset has passed is said in the past: it no longer measures the window. */
const providerUsageText = (
  provider: Provider,
  readings: readonly ProviderUsageReading[],
  readAt: number,
): string => {
  if (readings.length === 0) {
    return `${PROVIDER_NAME[provider]}'s usage: no reading yet — it arrives with its next turn.`
  }
  const windows = readings.map((reading) => {
    const word = usageLimitWords(provider, reading.window, reading.period) ?? reading.window
    const passed = reading.resetsAt !== null && reading.resetsAt <= readAt
    const percent =
      reading.usedPercent === null ? null : `${String(Math.round(reading.usedPercent))}%`
    const said = passed
      ? percent === null
        ? `${word}: how much was used was not said, and its window has reset since`
        : `${word} was ${percent} used before its window reset`
      : `${word} ${percent === null ? 'how much is used not said' : `${percent} used`}${
          reading.resetsAt === null ? '' : `, resets at ${clockTimeFrom(reading.resetsAt, readAt)}`
        }`
    const whose =
      reading.unconfirmed === true
        ? ", before this app last started, so it may be another sign-in's"
        : ''
    return `${said} (read at ${clockTimeFrom(reading.at, readAt)}${whose})`
  })
  return `${PROVIDER_NAME[provider]}'s usage, by its latest readings: ${windows.join('; ')}.`
}

const providerUsagePayload = (
  usage: Readonly<Record<Provider, readonly ProviderUsageReading[]>>,
  readAt: number,
) =>
  Object.fromEntries(
    (Object.keys(usage) as Provider[]).map((provider) => [
      provider,
      usage[provider].map((reading) => {
        const limit = usageLimitWords(provider, reading.window, reading.period)
        return {
          window: reading.window,
          ...(limit === null ? {} : { limit }),
          used_percent: reading.usedPercent,
          resets_at: reading.resetsAt === null ? null : clockTimeFrom(reading.resetsAt, readAt),
          reset_since: reading.resetsAt !== null && reading.resetsAt <= readAt,
          read_at: clockTimeFrom(reading.at, readAt),
          ...(reading.unconfirmed === true ? { unconfirmed_for_this_sign_in: true } : {}),
        }
      }),
    ]),
  )

/** The slug first: it is what give_work takes. */
const profileText = (report: ProfileReport, whatItRunsOn = true): string =>
  [
    report.profile,
    ...(report.displayName === null || report.displayName === report.profile
      ? []
      : [report.displayName]),
    ...(!whatItRunsOn || report.provider === null ? [] : [report.provider]),
    ...(report.isAService === true ? ['a service'] : []),
  ].join(' · ')

function agentRecordText(
  record: AgentRecord,
  me: string | null,
  nameByItsWork: (conversation: string) => string,
): string {
  const at = (when: number): string => clockTimeFrom(when, record.readAt)
  const theConversation = oncePerAnswer(nameByItsWork)
  const some = (count: number, what: string): string =>
    `${String(count)} ${what} ${count === 1 ? 'one' : 'ones'}`
  const rules =
    record.rules.is === 'they-begin'
      ? `Its standing rules begin: “${record.rules.line}”`
      : 'It has no standing rules.'
  const blocks: string[] = [[profileText(record.agent), rules].join('\n')]
  if (record.conversations.length === 0) {
    blocks.push('It has no conversations.')
  } else {
    blocks.push(
      [
        'Its conversations, the most recently active first:',
        ...record.conversations.map((one) => {
          const called = `${one.conversation === me ? 'you, ' : ''}${theConversation(one.conversation)}`
          const starter =
            one.startedBy.is === 'a-person'
              ? 'a person started it'
              : one.startedBy.is === 'you'
                ? 'you started it'
                : `started by ${one.startedBy.called}`
          const replaced =
            one.inItsPlace === null
              ? ''
              : ` · it could not be reopened, so ${one.inItsPlace.conversation === me ? 'you' : theConversation(one.inItsPlace.conversation)} took its place`
          const ended =
            replaced +
            (one.archivedAt === undefined ? '' : archivedSaid(one.archivedAt, record.readAt))
          return `  - ${called} · ${starter} at ${at(one.startedAt)} · last changed at ${at(one.lastChangedAt)}${ended}`
        }),
        ...(record.conversationsNotListed === 0
          ? []
          : [`  …and ${String(record.conversationsNotListed)} more, not listed here.`]),
        'get_agent_status says what any of them is doing now.',
      ].join('\n'),
    )
    blocks.push(
      record.pieces.length === 0 && record.piecesUnread === 0 && record.piecesNotListed === 0
        ? 'Its conversations hold no pieces of work.'
        : [
            'Its newest pieces of work there, the newest given first:',
            ...record.pieces.map(({ held, givenBy }) => {
              const giver =
                givenBy.is === 'a-person'
                  ? 'a person'
                  : givenBy.is === 'you'
                    ? 'you'
                    : givenBy.called
              const ended = held.endedAt === null ? '' : ` at ${at(held.endedAt)}`
              const stands =
                held.state === 'answered'
                  ? `answered${held.outcome === null ? '' : ` (${held.outcome})`}${ended}`
                  : held.state === 'withdrawn' || held.state === 'closed'
                    ? `${HOW_A_PIECE_ENDED_SAID[held.state]}${ended}`
                    : 'still open'
              return `  - ${pieceLine(held.label, held.title)} · given by ${giver} at ${at(held.givenAt)} · ${stands}`
            }),
            ...(record.piecesUnread === 0
              ? []
              : [
                  `  …and ${String(record.piecesUnread)} more of the newest, which this app could not read.`,
                ]),
            ...(record.piecesNotListed === 0
              ? []
              : [`  …and ${some(record.piecesNotListed, 'older')}, not listed here.`]),
          ].join('\n'),
    )
  }
  blocks.push(
    record.files.length === 0
      ? 'It has made no files.'
      : [
          'Files it made, newest first:',
          ...record.files.map((one) => madeFileLine(one, at)),
          ...(record.filesNotListed === 0
            ? []
            : [
                `  …and ${some(record.filesNotListed, 'older')}: find_files with where: everywhere finds ${record.filesNotListed === 1 ? 'it' : 'them'} by its profile.`,
              ]),
          READ_ONE_WITH_READ_DOCUMENT,
        ].join('\n'),
  )
  return blocks.join('\n\n')
}

/** Ids where the text has names. */
function agentRecordPayload(record: AgentRecord): Readonly<Record<string, unknown>> {
  const who = (
    said:
      AgentRecord['pieces'][number]['givenBy'] | AgentRecord['conversations'][number]['startedBy'],
  ): Record<string, unknown> =>
    said.is === 'an-agent' ? { kind: 'an-agent', agent: said.conversation } : { kind: said.is }
  return {
    profile: record.agent.profile,
    ...(record.agent.displayName === null ? {} : { display_name: record.agent.displayName }),
    ...(record.agent.provider === null ? {} : { provider: record.agent.provider }),
    rules_begin: record.rules.is === 'they-begin' ? record.rules.line : null,
    conversations: record.conversations.map((one) => ({
      agent: one.conversation,
      label: one.named?.label ?? null,
      started_by: who(one.startedBy),
      started_at: one.startedAt,
      last_changed_at: one.lastChangedAt,
      ...(one.inItsPlace === null ? {} : { replaced_by: one.inItsPlace.conversation }),
      ...(one.archivedAt === undefined
        ? {}
        : {
            archived_at: clockTimeFrom(one.archivedAt, record.readAt),
            archived_by: ARCHIVED_BY,
          }),
    })),
    conversations_not_listed: record.conversationsNotListed,
    pieces: record.pieces.map(({ held, givenBy }) => ({
      piece: held.piece,
      label: held.label,
      title: held.title,
      agent: held.owner,
      given_by: who(givenBy),
      given_at: held.givenAt,
      stands:
        held.state === 'answered' || held.state === 'withdrawn' || held.state === 'closed'
          ? held.state
          : 'open',
      ...(held.outcome === null ? {} : { outcome: held.outcome }),
      ...(held.endedAt === null ? {} : { ended_at: held.endedAt }),
    })),
    ...(record.piecesUnread === 0 ? {} : { pieces_unread: record.piecesUnread }),
    pieces_not_listed: record.piecesNotListed,
    files: record.files.map(madeFilePayload),
    files_not_listed: record.filesNotListed,
    rows_unread: record.rowsUnread,
  }
}

export function createListAgentsTool(
  host: Pick<
    AgentToolHost,
    'agentsVisibleTo' | 'archivedVisibleTo' | 'nameByItsWork' | 'profilesCalled'
  >,
  by: Caller,
  me: string,
  readerInputs: ReturnType<typeof readerFields>['readerInputs'],
  readerFieldRefusal: ReturnType<typeof readerFields>['readerFieldRefusal'],
): AgentToolDefinition & { readonly name: ToolName } {
  const inputSchema = z.strictObject(readerInputs.list_agents)
  return {
    name: 'list_agents',
    handlerOwnsMissingInput: true,

    description:
      "List conversations, the most recently active first, a page at a time. Filter by agent and by last-active date. Each row: conversation <address> · <title>; its agent (the name a person gave it, and the profile slug give_work takes); its state — working, waiting on the person, waiting on another conversation's answer, owing an answer (and to whom), running in the background (and what), scheduled (and when it next wakes), waiting on work it gave, or idle; its provider, model and effort; and the labels and states of the tasks it holds. get_agent_status shows context, activity and task titles. archived: true lists archived conversations instead, each with when it was archived and by whom. An archived conversation can still be read. A message or a question starts it again and brings it back, as new work given to it brings it back into the person's lists. list_profiles names every agent. Being listed doesn't promise that a message will be taken: message_agent's answer says what happened. A row marked newly active was active since the previous page and may repeat.",
    input: agentToolInput(readerInputs.list_agents),
    call: async (args) => {
      args = toolArgumentsAtHandler(args)
      const parsed = inputSchema.safeParse(args)
      if (!parsed.success) {
        return (
          readerFieldRefusal('list_agents', args) ??
          readerFieldRefusal('list_agents', args, [
            `use an agent's name or profile slug, a limit from 1 to ${String(CONVERSATIONS_LISTED)}, calendar dates in YYYY-MM-DD, and a cursor from list_agents`,
          ])!
        )
      }
      const asked = parsed.data
      const profiles = asked.profile === undefined ? [] : host.profilesCalled(asked.profile)
      if (profiles.length > 1) {
        return readerFieldRefusal('list_agents', args, [
          `profile: several agents go by that name; use one of ${profiles.join(', ')}`,
        ])!
      }
      const [profile = asked.profile] = profiles
      const filters = { ...asked, profile }
      const archivedOnly = filters.archived === true
      if (filters.from !== undefined && filters.to !== undefined && filters.from > filters.to) {
        return readerFieldRefusal('list_agents', args, ['from must be on or before to'])!
      }
      const after =
        filters.cursor === undefined
          ? undefined
          : readDirectoryCursor(filters.cursor, filters, archivedOnly)
      if (after === null) {
        return readerFieldRefusal('list_agents', args, [
          'Use the next value returned by list_agents as cursor, with the same filters.',
        ])!
      }
      const input = { ...filters, after }
      const empty =
        'No more matching conversations. list_profiles names every agent this app holds.'
      const more = (notListed: number | null, next: string | undefined): string => {
        if (next === undefined) return ''
        const count = notListed === null ? 'See ' : `${String(notListed)} `
        return `\n${count}more conversations: list_agents with the same filters and cursor ${next}.`
      }
      const listed = (
        lines: readonly string[],
        next: string | undefined,
        notListed: number | null,
      ) =>
        (lines.join('\n') ||
          (next === undefined ? empty : 'No matching conversations on this page.')) +
        more(notListed, next)
      if (archivedOnly) {
        const { archived, notListed, readAt, next } = await host.archivedVisibleTo(by, me, input)
        const rows = archived.map((one) => ({
          ...one,
          called: host.nameByItsWork(one.card.agent),
        }))
        const render = (text: (card: AgentCard, called: string) => string) =>
          listed(
            rows.map(
              ({ card, archivedAt, called }) =>
                text(card, called) + newlyActiveSaid(card) + archivedSaid(archivedAt, readAt),
            ),
            next,
            notListed,
          )
        return answerList(
          {
            outcome: 'ok',
            archived: archived.map(({ card, archivedAt }) => ({
              ...cardPayload(card),
              archived_at: clockTimeFrom(archivedAt, readAt),
              archived_by: ARCHIVED_BY,
            })),
            count: archived.length,
            notListed,
            ...(next === undefined ? {} : { next }),
          },
          render(fullCardText),
          () => render(cardText),
          render(shortCardText),
        )
      }
      const { agents, notListed, next } = await host.agentsVisibleTo(by, me, input)
      const rows = agents.map((card) => ({ card, called: host.nameByItsWork(card.agent) }))
      const render = (text: (card: AgentCard, called: string) => string) =>
        listed(
          rows.map(({ card, called }) => text(card, called) + newlyActiveSaid(card)),
          next,
          notListed,
        )
      return answerList(
        {
          outcome: 'ok',
          agents: agents.map(cardPayload),
          count: agents.length,
          notListed,
          ...(next === undefined ? {} : { next }),
        },
        render(fullCardText),
        () => render(cardText),
        render(shortCardText),
      )
    },
  }
}

const ENDS_FOR_THE_PERSON =
  "It also lists the person's own messages that still wait there and what runs in the background, with the ids control_for_person takes."

const WORDS_SHOWN = 200

/** What the person can take back or stop there, a line each. */
const theirsToEnd = ({ waiting, inTheBackground }: WhatThePersonCanEnd): string[] => [
  ...waiting.map(
    ({ id, text }) =>
      `Their message still waits to go out: ${rowText(text, WORDS_SHOWN).text} (id ${id})`,
  ),
  ...inTheBackground.map(({ id, text }) => `Runs in the background: ${text} (id ${id})`),
]

export function createGetAgentStatusTool(
  host: Pick<
    AgentToolHost,
    | 'agentStatus'
    | 'isTheAssistant'
    | 'nameByItsWork'
    | 'nameByItsWorkUnder'
    | 'theConversationAddressed'
    | 'whatOpenedItsLastTurn'
    | 'whatThePersonCanEnd'
    | 'whenItWasArchived'
  >,
  by: Caller,
  me: string,
  readerInputs: ReturnType<typeof readerFields>['readerInputs'],
  readerFieldRefusal: ReturnType<typeof readerFields>['readerFieldRefusal'],
  /** It is the person's assistant, which also reads what control_for_person can end there. */
  forTheAssistant = false,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'get_agent_status',
    handlerOwnsMissingInput: true,
    description:
      "One conversation's status, by any of its labels or its id: conversation <address> · <title>, its profile, whether it is working or idle (and what it is waiting on: the person, another conversation's answer, work it gave, a schedule, or something running in the background), whether it owes an answer, its provider, model and effort (and what the provider last reported, when that differs), its context size, the tasks it holds, and when it was last active. For a service, it also shows how many tasks are waiting, or says if its queue could not be read." +
      (forTheAssistant ? ` ${ENDS_FOR_THE_PERSON}` : ''),
    input: agentToolInput(readerInputs.get_agent_status),
    call: async (args) => {
      args = toolArgumentsAtHandler(args)
      if (typeof args.agent !== 'string' || args.agent.length === 0) {
        return readerFieldRefusal('get_agent_status', args, ['agent is required'])!
      }
      const fieldRefusal = readerFieldRefusal('get_agent_status', args)
      if (fieldRefusal !== null) return fieldRefusal
      const agent = host.theConversationAddressed(args.agent, by, me, 'reading')
      const status = await host.agentStatus(agent, by, me)
      if (status === null) return refusalAnswer(refuseTool('no-such-agent', { agent }))
      const { card, failures, questionFailure, failureEvidence } = status
      const conversation = host.nameByItsWork(card.agent)
      const diagnosisConversation = conversation.replace(/^conversation /, 'Conversation ')
      let newest: (typeof failures)[number] | undefined
      for (const one of failures) {
        if (newest === undefined || one.failure.turnOrdinal > newest.failure.turnOrdinal)
          newest = one
      }
      const failureToSay = newest?.failure ?? questionFailure
      const diagnosis =
        failureToSay === null
          ? undefined
          : `${providerFailureDiagnosis(diagnosisConversation, failureToSay.message, false, failureToSay.because, failureToSay.limit)} Recorded ${failureToSay.because === undefined ? 'failed turn' : 'turn'} ${String(failureToSay.turnOrdinal)}.`
      const unknownDiagnosis =
        failureEvidence === undefined
          ? []
          : [
              'Cause unknown.',
              failureEvidence.checkedTurnEndings === 0
                ? 'No recent turn ending could be checked.'
                : `Checked ${String(failureEvidence.checkedTurnEndings)} recent turn ${failureEvidence.checkedTurnEndings === 1 ? 'ending' : 'endings'}.`,
              ...(failureEvidence.exceededPartLimit === undefined
                ? []
                : [`A turn exceeded the ${String(failureEvidence.exceededPartLimit)}-part limit.`]),
            ]
      // So a giver can tell whether its held words were what the last turn took.
      const last = host.whatOpenedItsLastTurn(card.agent)
      const called = namedByItsWorkOnce(host)
      const named = (who: AConversation): string =>
        who.conversation === me ? 'you' : called(who.conversation, who.about ?? null)
      const askedBy = (by: WhoStoppedIt | null, asker: string | null): string =>
        by === null
          ? ''
          : askedByClause({
              by,
              asker:
                by === 'an-agent' && asker !== null
                  ? named({ conversation: asker, profile: null })
                  : null,
            })
      const archivedAt = host.whenItWasArchived(card.agent)
      const archived = archivedAt === null ? '' : archivedSaid(archivedAt, last.readAt)
      const theirs =
        forTheAssistant && host.isTheAssistant(by)
          ? theirsToEnd(host.whatThePersonCanEnd(card.agent))
          : []
      const short = [
        shortCardText(card, conversation) + theStopOnAPerson(card.stoppedOnAPerson) + archived,
        ...(diagnosis === undefined ? [] : [diagnosis]),
        ...theirs,
      ].join('\n\n')
      return answer(
        {
          outcome: 'ok',
          agent: cardPayload(card),
          ...(failures.length === 0 ? {} : { provider_turn_failures: failures }),
          ...(questionFailure === null ? {} : { provider_question_failure: questionFailure }),
          ...(archivedAt === null
            ? {}
            : {
                archived_at: clockTimeFrom(archivedAt, last.readAt),
                archived_by: ARCHIVED_BY,
              }),
          ...(last.took === null ? {} : { last_turn_took: receivedPayload(last.took) }),
        },
        [
          cardText(card, conversation, (piece) =>
            pieceOnTheCardText(piece, piece.piece === newest?.piece ? diagnosis : undefined),
          ) + archived,
          ...(questionFailure !== null && diagnosis !== undefined ? [diagnosis] : []),
          ...(unknownDiagnosis.length === 0 ? [] : [unknownDiagnosis.join(' ')]),
          ...theLastTurnSaid(card.lastEndedTurn, last, named, askedBy, card.lastAskToStop),
          ...theirs,
        ].join('\n\n'),
        short,
      )
    },
  }
}

/** A reading per provider, without the ones this build does not offer. */
const ofOfferedProviders = <Reading>(
  readings: Readonly<Record<Provider, Reading>>,
): Record<Provider, Reading> =>
  Object.fromEntries(
    Object.entries(readings).filter(([provider]) =>
      OFFERED_PROVIDERS.includes(provider as Provider),
    ),
  ) as Record<Provider, Reading>

/** The models a connection's list held when it was last read, or `undefined` when it was not. */
export type ModelsOfAConnection = (
  connection: ConnectionView,
) => readonly { readonly id: string; readonly label: string }[] | undefined

export function createListProfilesTool(
  host: Pick<AgentToolHost, 'agentRecord' | 'nameByItsWork' | 'profilesVisibleTo'>,
  by: Caller,
  me: string,
  connectionsForAgents: () => readonly ConnectionForAgents[],
  modelsOf: ModelsOfAConnection,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'list_profiles',

    description: `Every agent this app holds, up to ${String(PROFILES_PER_PAGE)} profiles at a time in profile order. Includes current connections for give_work. Pass next as cursor to continue. Any of them can be named to give_work: what each is called, which provider its conversations run on, and its default model and effort, when it has one; and each provider’s latest usage reading per window — how much is used, when it resets and when it was read, and whether that was before this app last started, when it may be another sign-in’s — so you can keep to a cap before you give work; and which windows each provider has reported since this app began noting them, with when each was first and last reported. These are identities, not conversations — list_agents lists conversations. A service is marked as one: it has one conversation, which any agent reaches by naming the profile. Being listed here is not a promise that a give will succeed. The answer says in words what the count covers — read that before summarising it. Name one agent with profile, before choosing whom to give work to, to read what it has done instead: how its standing rules begin, its conversations — who started each and when, which could not be reopened and which are archived — the newest pieces of work they hold and how each stands or ended, and the files it made.`,
    input: {
      profile: z
        .string()
        .optional()
        .describe(
          'Read the record of this profile. Leave it out to list profiles a page at a time.',
        ),
      cursor: agentToolHandlerInput(
        z.string().optional().describe('The next value from list_profiles. Leave out profile.'),
      ),
    },
    call: async (args) => {
      if (args.profile !== undefined) {
        if (typeof args.profile !== 'string' || args.profile.trim().length === 0) {
          return refusalAnswer(
            refuseTool('malformed-request', {
              problems: ['profile, when given, must name an agent list_profiles lists'],
            }),
          )
        }
        if (args.cursor !== undefined) {
          return refusalAnswer(
            refuseTool('malformed-request', {
              problems: ['Use profile to read one record, or cursor to continue the roster.'],
            }),
          )
        }
        const read = host.agentRecord(args.profile.trim(), by, me)
        if (read.is === 'no-agent-by-that-name') {
          return refusalAnswer(
            refuseTool('no-agent-by-that-name', { profile: args.profile.trim() }),
          )
        }
        return answer(
          { outcome: 'ok', ...agentRecordPayload(read.record) },
          [
            agentRecordText(read.record, me, (id) => host.nameByItsWork(id)),
            ...(read.record.rowsUnread === 0 ? [] : [unreadRowsSentence(read.record.rowsUnread)]),
            ...whenSkipped(read.record.ledgersSkipped, skippedRecordsSentence),
          ].join('\n\n'),
        )
      }
      const cursor = args.cursor
      if (cursor !== undefined && (typeof cursor !== 'string' || !isPathSegment(cursor))) {
        return refusalAnswer(
          refuseTool('malformed-request', {
            problems: ['Use the next value returned by list_profiles as cursor.'],
          }),
        )
      }
      const reading = host.profilesVisibleTo(cursor)
      const connections = connectionsForAgents()
      const profiles = reading.profiles.map((report) => ({
        profile: report.profile,
        ...(report.displayName === null ? {} : { display_name: report.displayName }),
        ...(report.provider === null ? {} : { provider: report.provider }),
        ...(report.isAService === true ? { kind: 'service' } : {}),
      }))
      const models = connections.map((one) => ({ one, rows: modelsOf(one) }))
      const modelsSaid = models.flatMap(({ one, rows }) =>
        rows === undefined ? [] : [connectionModelsSaid(one, rows)],
      )
      const head = [
        EVERY_AGENT_THIS_APP_HOLDS,
        theConnectionsSaid(connections).trimStart() || 'No connections are set up.',
        ...(modelsSaid.length === 0 ? [] : [`Models, as last read: ${modelsSaid.join('; ')}.`]),
        ...(reading.next === undefined
          ? []
          : [`More profiles: pass ${reading.next} as cursor to list_profiles.`]),
      ]
      const usage = ofOfferedProviders(reading.usage)
      const windowsSeen = ofOfferedProviders(reading.windowsSeen)
      const providers = Object.keys(usage) as Provider[]
      const short = [
        ...head,
        ...reading.profiles.map((report) => profileText(report, false)),
        ...providers.map((provider) =>
          providerUsageText(provider, usage[provider], reading.readAt),
        ),
      ].join('\n')
      return answer(
        {
          outcome: 'ok',
          connections: models.map(({ one, rows }) => ({
            id: one.id,
            name: one.name,
            provider: one.provider,
            needs_attention: connectionNeedsAttention(one),
            ...(one.host === undefined ? {} : { server: one.host }),
            ...(one.isTheReaders && { you_run_on_it: true }),
            ...(one.cannotBeReached && { cannot_be_reached: true }),
            ...(rows === undefined
              ? {}
              : { models: rows.map((row) => row.id), model_names: rows.map((row) => row.label) }),
          })),
          profiles,
          count: reading.count,
          count_covers: EVERY_AGENT_THIS_APP_HOLDS,
          ...(reading.next === undefined ? {} : { next: reading.next }),
          provider_usage: providerUsagePayload(usage, reading.readAt),
          usage_windows_seen: Object.fromEntries(
            (Object.keys(windowsSeen) as Provider[]).map((provider) => [
              provider,
              windowsSeen[provider].map((one) => ({
                window: one.window,
                first_seen: clockTimeFrom(one.first, reading.readAt),
                last_seen: clockTimeFrom(one.last, reading.readAt),
              })),
            ]),
          ),
        },
        // Head first: a tool row's summary is cut at 200 characters.
        [
          ...head,
          ...reading.profiles.map((report) => profileText(report)),
          ...providers.flatMap((provider) => {
            const seen = windowsSeen[provider] ?? []
            return [
              providerUsageText(provider, usage[provider], reading.readAt),
              ...(seen.length === 0
                ? []
                : [
                    windowsReported(
                      PROVIDER_NAME[provider],
                      seen.map((one) => ({
                        window: usageLimitWords(provider, one.window) ?? one.window,
                        first: clockTimeFrom(one.first, reading.readAt),
                        last: clockTimeFrom(one.last, reading.readAt),
                      })),
                    ),
                  ]),
            ]
          }),
        ].join('\n'),
        short,
      )
    },
  }
}
