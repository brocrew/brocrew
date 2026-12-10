import { type AConversation } from '../../../shared/last-exchange'
import { type AgentCard } from '../agent-directory'
import { type RootOnTheBoard } from '../work-records'
import {
  type AgentToolDefinition,
  agentToolHandlerInput,
  toolArgumentsAtHandler,
} from '@brobot2/runtime'
import { type AgentToolHost } from './host'
import { type Caller } from '../conversation-caller'
import {
  handedBackWithItsAnswer,
  heldBy,
  itsInputs,
  theHolderIsNow,
  whatWasMadeForIt,
} from '../agent-tool-answer-words'
import { pieceLine } from '../../../shared/piece-called'
import { type PieceRow, type StatusLine } from '../../../shared/task-contracts'
import {
  READ_ONE_WITH_READ_DOCUMENT,
  resourcesNamed,
  theAskNamed,
  theLimitItStoppedOn,
  theStallAndItsAsk,
  theStoppedWork,
} from '../reply-rails'
import { type ToolName } from './catalog'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { WAITING_STANDS_FOR, theWaitIn } from '../../../shared/task-wait-vocabulary'
import {
  type WhatToCallItUnder,
  countedBy,
  countsSaid,
  listedOf,
  namedByItsWorkOnce,
  skippedRecordsSentence,
  theListingAsked,
  unreadRowsSentence,
  whenSkipped,
} from './listings'
import { agentStateWords } from '../../../shared/agent-state'
import { answer, answerList, refusalAnswer } from './answers'
import { refuseTool } from './refusals'
import { clockTime } from '../../../shared/clock'
import { type readerFields } from './reader-inputs'
import {
  fromClause,
  receivedPayload,
  senderPayload,
  transcriptText,
  wordsPayload,
} from './documents'
import { theStopOnAPerson, whoseText } from './directory'
import {
  TASK_RECORD_SECTIONS,
  taskRecordExchangePage,
  taskRecordNext,
  taskRecordPosition,
  taskRecordSelection,
} from '../task-record-pages'

const piecePayload = (
  piece: PieceRow,

  givenToIs: AgentCard['state'] | null,
  /** Why words held for its holder wait ({@link AgentToolHost.whyWhatIsHeldWaits}), or `null`. */
  heldBecause: string | null,
  stoppedOnAPerson: AgentCard['stoppedOnAPerson'],
): Readonly<Record<string, unknown>> => ({
  piece: piece.piece,
  ...(piece.definitionOfDone === undefined ? {} : { definition_of_done: piece.definitionOfDone }),
  label: piece.label,
  title: piece.title,
  state: piece.state,
  stalled_because: piece.stalledBecause,
  stalled_at: piece.stalledAt,
  asked_to_stop_by: piece.stalledBy,
  given_to_is: givenToIs === null ? null : agentStateWords(givenToIs),
  ...(heldBecause === null ? {} : { held_because: heldBecause }),
  ...(stoppedOnAPerson === null ? {} : { stopped_on_a_person: stoppedOnAPerson }),
  ...(piece.inTheBackground === undefined ? {} : { in_the_background: piece.inTheBackground }),
  ...(piece.queuedBehind === undefined ? {} : { queued_behind: piece.queuedBehind }),
  ...(piece.queueStalledAt === undefined ? {} : { queue_stalled_at: piece.queueStalledAt }),
  // A row driven again keeps it, so it is read only while stalled.
  ...(piece.state === 'stalled' && (piece.stoppedInTheBackground ?? []).length > 0
    ? { stopped_in_the_background: piece.stoppedInTheBackground }
    : {}),
  question_lost_at_restart: piece.questionLostAtRestart,
  giver: piece.giver,
  owner: piece.owner,
  status_line: statusLinePayload(piece.statusLine),
  outcome: piece.outcome,
  // Only when the answer reached nobody (held and then lost included): its words are nowhere
  // else, and on every row they would cost too much.
  ...(piece.answerReachedNobody ? { summary: piece.summary } : {}),
  ...(piece.savedMethod === undefined ? {} : { saved_method: piece.savedMethod }),
  resources: piece.resources,
  needs_user_action: piece.needsUserAction,
  given_at: piece.givenAt,
  ended_at: piece.endedAt,
})

const statusLinePayload = (line: StatusLine | null): Readonly<Record<string, unknown>> | null =>
  line === null ? null : { text: line.text, by: line.by, at: line.at }

const pieceText = (
  piece: PieceRow,
  givenToIs: AgentCard['state'] | null,
  /** Names the conversation that asked its turn to stop. */
  whatToCall: WhatToCallItUnder,
  /**
   * The caller: an ask it made itself is said as its own act, not by its name ({@link
   * theAskNamed}).
   */
  reader: string,
  /** Why words held for its holder wait ({@link AgentToolHost.whyWhatIsHeldWaits}), or `null`. */
  heldBecause: string | null,
  stoppedOnAPerson: AgentCard['stoppedOnAPerson'],
  /**
   * Who holds it, by name — `null` for a piece the reader holds itself.
   */
  heldByName: string | null,
  includeDetail: boolean,
): string => {
  const wait = theWaitIn(piece.state)
  return `  ${pieceLine(piece.label, piece.title)} · ${piece.state}${
    wait !== null
      ? ` (${WAITING_STANDS_FOR[wait]})`
      : piece.stalledBecause === null
        ? piece.inTheBackground === undefined
          ? ''
          : ` (in the background: ${piece.inTheBackground.join('; ')})`
        : // The stall's history; what its holder does now is said once, below.
          ` (${theStallAndItsAsk(
            piece.stalledBecause,
            theAskNamed(piece.stalledBy, (asker) => whatToCall(asker, piece.piece), reader),
            theLimitItStoppedOn(piece),
            piece.stoppedOnALogin,
          )}${
            piece.state === 'stalled' && (piece.stoppedInTheBackground ?? []).length > 0
              ? `; ${piece.stalledBecause === 'background_stopped' ? 'that was' : 'it was waiting on'} ${theStoppedWork(piece.stoppedInTheBackground ?? [])}`
              : ''
          })`
  }${heldByName === null ? '' : ` · ${heldBy(heldByName)}`}${
    // On a stall, what its holder is doing now; *needs you* is said by the clause below.
    piece.state === 'stalled' && givenToIs !== null && givenToIs.is !== 'needs-you'
      ? ` · ${theHolderIsNow(agentStateWords(givenToIs))}`
      : ''
  }${
    // Said of the conversation holding it, not of the piece: it may hold other work too.
    TASK_IS_OPEN[piece.state] && givenToIs?.is === 'needs-you'
      ? ` · the conversation holding it is waiting on a person${theStopOnAPerson(stoppedOnAPerson)}`
      : ''
  }${heldBecause === null ? '' : ` · what is held for the conversation holding it waits: ${heldBecause}`}${
    piece.queuedBehind === undefined
      ? ''
      : piece.queuedBehind === 0
        ? ' · queued; next in line'
        : ` · queued behind ${String(piece.queuedBehind)}${
            piece.queueStalledAt === undefined
              ? ''
              : `; the active piece stalled at ${clockTime(piece.queueStalledAt)}`
          }`
  }${piece.questionLostAtRestart ? ' · a question of its own was lost at a restart' : ''}${
    piece.outcome === null ? '' : ` · ${piece.outcome}`
  }${
    includeDetail
      ? ` · ${piece.statusLine?.text ?? piece.brief.split('\n')[0] ?? ''}${
          piece.definitionOfDone === undefined
            ? ''
            : `\n  Done when: ${piece.definitionOfDone ?? 'Not recorded'}`
        }`
      : piece.statusLine === null
        ? ''
        : ` · ${piece.statusLine.text}`
  }`
}

/** No state: a root's state is its conversation's, which `get_agent_status` says. */
const rootText = (root: RootOnTheBoard, reader: string, includeDetail = true): string =>
  `  ${pieceLine(root.label, root.title)} · ${
    root.owner === reader ? 'your own work, from a person' : 'work a person gave that conversation'
  }${root.statusLine === null ? '' : ` · ${root.statusLine.text}`}${
    includeDetail ? `\n  Done when: ${root.definitionOfDone ?? 'Not recorded'}` : ''
  }`

const rootPayload = (root: RootOnTheBoard): Readonly<Record<string, unknown>> => ({
  piece: root.piece,
  label: root.label,
  title: root.title,
  definition_of_done: root.definitionOfDone ?? null,
  status_line: statusLinePayload(root.statusLine),
  root: true,
})

const howAPieceEnded = (piece: PieceRow): string =>
  TASK_IS_OPEN[piece.state] ? 'open' : (piece.outcome ?? piece.state)

/**
 * Why an ended piece the caller gave is still its to read; such a piece is listed whole in
 * every listing, since nothing else tells the giver to look.
 */
type AnswerNotRead = 'reached-nobody' | 'held-for-you'

const ANSWER_NOT_READ_SAID: Readonly<Record<AnswerNotRead, string>> = {
  'reached-nobody': 'its answer reached no conversation, and its words are here',
  'held-for-you': 'its answer is held for you and has not reached you yet',
}

/** No answer words; it keeps the two flags a giver may still have to act on. */
const endedPieceText = (piece: PieceRow): string =>
  `  ${pieceLine(piece.label, piece.title)} · ${piece.state}${
    piece.outcome === null ? '' : ` · ${piece.outcome}`
  }${piece.endedAt === null ? '' : ` · ended ${clockTime(piece.endedAt)}`}${
    piece.needsUserAction ? ' · its holder said a person has to act' : ''
  }${piece.questionLostAtRestart ? ' · a question of its own was lost at a restart' : ''}`

/** {@link endedPieceText}'s facts, as a payload carries them; its record holds the rest. */
const endedPiecePayload = (piece: PieceRow): Readonly<Record<string, unknown>> => ({
  piece: piece.piece,
  label: piece.label,
  title: piece.title,
  state: piece.state,
  outcome: piece.outcome,
  ended_at: piece.endedAt,
  ...(piece.needsUserAction ? { needs_user_action: true } : {}),
  ...(piece.questionLostAtRestart ? { question_lost_at_restart: true } : {}),
})

const HOW_TO_LIST_MORE_PIECES =
  'list_tasks takes state — open, ended or all — and limit, which is how many ended pieces it lists, newest first; naming a piece reads its record.'

export function createListTasksTool(
  host: Pick<
    AgentToolHost,
    | 'agentCard'
    | 'answersHeldFor'
    | 'madeByItsProfile'
    | 'nameByItsWork'
    | 'nameByItsWorkUnder'
    | 'pieceBoard'
    | 'pieceRecord'
    | 'pieceIdForAddress'
    | 'listConversationTasks'
    | 'servicePieceForStatus'
    | 'whatToCallTheConversation'
    | 'whenItWasArchived'
    | 'whyWhatIsHeldWaits'
  >,
  by: Caller,
  me: string,
  readerInputs: ReturnType<typeof readerFields>['readerInputs'],
  readerFieldRefusal: ReturnType<typeof readerFields>['readerFieldRefusal'],
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'list_tasks',
    handlerOwnsMissingInput: true,
    description:
      "Your work, one conversation's tasks, or one task's record. Unnamed: your board — the open tasks you hold, your own conversation's work among them, and the open work you gave, each with its conversation's address and title, and whether it is waiting, working or stalled. conversation: the tasks of one conversation, named by any of its labels, newest first. piece: one task's record — its state, current status line, brief, definition of done, last exchange with its holder, open questions, children and files. A label names a task for piece and that task's conversation for conversation. Any task can be named. Ended work is counted, not listed: state \"all\" lists it too, \"ended\" only it, a line each, newest first, as many as limit says. made: true lists the files your profile's conversations made. A record shows the brief, definition of done and status in full, then a few children and files with \"and N more\", and the first part of the last exchange; page through the rest with more and after. Older exchanges: read_transcript.",
    /**
     * Named reads reach any piece or conversation; the unnamed board and `made` describe the
     * caller's own work and its profile's files.
     */
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: Object.fromEntries(
      Object.entries(readerInputs.list_tasks).map(([field, schema]) => [
        field,
        agentToolHandlerInput(schema),
      ]),
    ),
    call: async (args) => {
      args = toolArgumentsAtHandler(args)
      const named = args.piece
      const conversation = args.conversation
      if (conversation !== undefined && named !== undefined)
        return readerFieldRefusal('list_tasks', args, [
          'conversation and piece cannot be given together',
        ])!
      if (conversation === undefined && args.cursor !== undefined)
        return readerFieldRefusal('list_tasks', args, ['cursor needs conversation'])!
      if (named !== undefined && (typeof named !== 'string' || named.length === 0)) {
        return readerFieldRefusal('list_tasks', args, [
          'piece, when given, must be a label or an id',
        ])!
      }
      if (named === undefined && (args.more !== undefined || args.after !== undefined)) {
        return readerFieldRefusal('list_tasks', args, ['more and after need piece.'])!
      }
      const section = TASK_RECORD_SECTIONS.find((one) => one === args.more)
      if (args.more !== undefined && section === undefined) {
        return readerFieldRefusal('list_tasks', args, [
          'more must be children, files or exchanges',
        ])!
      }
      const made = args.made
      if (made !== undefined && typeof made !== 'boolean') {
        return readerFieldRefusal('list_tasks', args)!
      }
      if (made === true && named !== undefined) {
        return readerFieldRefusal('list_tasks', args, ['made and piece cannot be given together'])!
      }
      if (made === true && conversation !== undefined)
        return readerFieldRefusal('list_tasks', args, [
          'made and conversation cannot be given together',
        ])!
      const asked = theListingAsked(args.state, args.limit)
      if ('problems' in asked) {
        return readerFieldRefusal('list_tasks', args, asked.problems)!
      }
      if (
        (args.state !== undefined || args.limit !== undefined) &&
        (named !== undefined || made === true)
      ) {
        return readerFieldRefusal('list_tasks', args, [
          'state and limit are for the board: they cannot be given with piece or made',
        ])!
      }
      const fieldRefusal = readerFieldRefusal('list_tasks', args)
      if (fieldRefusal !== null) return fieldRefusal
      if (typeof conversation === 'string') {
        const listed = host.listConversationTasks({
          conversation,
          listing: asked.listing,
          limit: asked.limit,
          ...(typeof args.cursor === 'string' ? { cursor: args.cursor } : {}),
        })
        if (!listed.ok) {
          if (listed.reason === 'invalid-cursor')
            return readerFieldRefusal('list_tasks', args, [
              'cursor must be the next value from this conversation and state',
            ])!
          return refusalAnswer(refuseTool('no-such-agent', { agent: conversation }))
        }
        const { tasks, next, ended, rowsUnread, ledgersSkipped } = listed
        return answer(
          {
            outcome: 'ok',
            conversation: listed.conversation,
            tasks,
            next,
            ended,
            rows_unread: rowsUnread,
          },
          [
            listed.line,
            ...tasks.map(
              (task) =>
                `- task ${pieceLine(task.label, task.title)}${task.state === null ? '' : ` · ${task.state}`}`,
            ),
            ...(asked.listing === 'open' && ended > 0
              ? [`${String(ended)} ended: list_tasks with conversation and state: ended.`]
              : []),
            ...(next === null
              ? []
              : [`Next page: list_tasks with conversation, the same state, and cursor: ${next}`]),
            ...(rowsUnread === 0 ? [] : [unreadRowsSentence(rowsUnread)]),
            ...(ledgersSkipped === 0 ? [] : [skippedRecordsSentence(ledgersSkipped)]),
          ].join('\n'),
        )
      }
      if (made === true) {
        const listed = host.madeByItsProfile(me)
        if (listed.is === 'no-profile') {
          return answer(
            { outcome: 'ok', made: [], more: 0 },
            'this app cannot name the profile this conversation runs as, so it lists no files',
          )
        }
        return answer(
          {
            outcome: 'ok',
            made: listed.made.map((one) => ({
              resource: one.resource.resource,
              name: one.resource.name,
              title: one.resource.title,
              piece: one.resource.piece,
              label: one.label,
              piece_title: one.title,
              kept_at: one.resource.createdAt,
            })),
            more: listed.more,
          },
          listed.made.length === 0
            ? 'your profile has made no files'
            : [
                [
                  'files your profile made, newest first:',
                  ...listed.made.map(
                    (one) =>
                      `  ${resourcesNamed([one.resource])}${
                        one.resource.title === null || one.resource.title === one.resource.name
                          ? ''
                          : ` · ${one.resource.title}`
                      } — on ${pieceLine(one.label, one.title)}, ${clockTime(one.resource.createdAt)}`,
                  ),
                ].join('\n'),
                ...(listed.more === 0
                  ? []
                  : [
                      `${listed.more === 1 ? '1 older one is' : `${String(listed.more)} older ones are`} not listed: find_files finds them, or list_tasks naming the piece one was kept on.`,
                    ]),
                READ_ONE_WITH_READ_DOCUMENT,
              ].join('\n\n'),
        )
      }
      const called = namedByItsWorkOnce(host)
      /**
       * Live state comes from the holder's card, not the row: a row is a pure fold of its ledger.
       */
      const seen = new Map<string, AgentCard | null>()
      const cardOf = (row: PieceRow): AgentCard | null => {
        const held = seen.get(row.owner)
        if (held !== undefined) return held
        const card = host.agentCard(row.owner, by, me) ?? null
        seen.set(row.owner, card)
        return card
      }
      const ownerIs = (row: PieceRow): AgentCard['state'] | null => cardOf(row)?.state ?? null
      const ownerFacts = (row: PieceRow): Readonly<Record<string, unknown>> => {
        const card = cardOf(row)
        if (card === null) return {}
        return {
          owner: card.agent,
          ...(card.whose.is === 'an-identity-this-app-holds'
            ? { profile: card.whose.profile, name: card.whose.name }
            : {}),
        }
      }
      const ownerWords = (row: PieceRow): string => {
        const card = cardOf(row)
        return card?.whose.is === 'an-identity-this-app-holds' ? ` · ${whoseText(card.whose)}` : ''
      }
      const servicePieces = new Map<string, string | null | undefined>()
      const servicePieceOf = (owner: string): string | null | undefined => {
        if (!servicePieces.has(owner)) servicePieces.set(owner, host.servicePieceForStatus(owner))
        return servicePieces.get(owner)
      }
      /** At a service, only the piece it is working on carries the stop. */
      const stopOf = (row: PieceRow): AgentCard['stoppedOnAPerson'] => {
        if (!TASK_IS_OPEN[row.state] || row.owner === me) return null
        const stop = cardOf(row)?.stoppedOnAPerson ?? null
        if (stop === null) return null
        const activeServicePiece = servicePieceOf(row.owner)
        if (activeServicePiece !== undefined && activeServicePiece !== row.piece) return null
        return stop
      }
      const waits = new Map<string, string | null>()
      const heldBecause = (row: PieceRow): string | null => {
        // A row the caller holds itself is about its own conversation: nothing to say here.
        if (!TASK_IS_OPEN[row.state] || row.owner === me || ownerIs(row) === null) return null
        const known = waits.get(row.owner)
        if (known !== undefined) return known
        const why = host.whyWhatIsHeldWaits(
          row.owner,
          (cardOf(row)?.stoppedOnAPerson ?? null) !== null,
        )
        waits.set(row.owner, why)
        return why
      }
      const holders = new Map<string, string>()
      const heldByName = (row: PieceRow): string | null => {
        if (row.owner === me) return null
        const known = holders.get(row.owner)
        if (known !== undefined) return known
        const name = host.nameByItsWork(row.owner)
        holders.set(row.owner, name)
        return name
      }
      const line = (row: PieceRow, includeDetail = true): string =>
        pieceText(
          row,
          ownerIs(row),
          called,
          me,
          heldBecause(row),
          stopOf(row),
          heldByName(row),
          includeDetail,
        )
      const payload = (row: PieceRow): Readonly<Record<string, unknown>> =>
        piecePayload(row, ownerIs(row), heldBecause(row), stopOf(row))
      const unreadLines = (rowsUnread: number, ledgersSkipped: number | undefined): string[] => [
        ...(rowsUnread === 0 ? [] : [unreadRowsSentence(rowsUnread)]),
        ...whenSkipped(ledgersSkipped, skippedRecordsSentence),
      ]
      if (named === undefined) {
        // `me` is minted by this toolset, not supplied, so the board needs no rails.
        const everyPiece = host.pieceBoard(me)
        // An open piece an archived conversation holds is put away with it: named in one
        // line, and not listed.
        const putAway = everyPiece.gave.filter(
          (row) => TASK_IS_OPEN[row.state] && host.whenItWasArchived(row.owner) !== null,
        )
        const board =
          putAway.length === 0
            ? everyPiece
            : {
                ...everyPiece,
                gave: everyPiece.gave.filter((row) => !putAway.includes(row)),
              }
        const heldForMe = host.answersHeldFor(me)
        const notRead = (row: PieceRow): AnswerNotRead | null => {
          if (TASK_IS_OPEN[row.state]) return null
          if (row.answerReachedNobody) return 'reached-nobody'
          return heldForMe.has(row.piece) ? 'held-for-you' : null
        }
        const listedFrom = (rows: readonly PieceRow[], itsAnswersAreMine: boolean) =>
          listedOf(rows, asked, {
            open: (row) => TASK_IS_OPEN[row.state],
            // Only of the work it GAVE: an answer is its giver's to read.
            kept: (row) => itsAnswersAreMine && notRead(row) !== null,
            endedAt: (row) => row.endedAt,
          })
        const hold = listedFrom(board.hold, false)
        const gave = listedFrom(board.gave, true)
        const whole = (row: PieceRow, flagged: boolean) => {
          const unread = flagged ? notRead(row) : null
          return {
            payload: unread === null ? payload(row) : { ...payload(row), answer_not_read: unread },
            text: (includeDetail: boolean) =>
              unread === null
                ? line(row, includeDetail)
                : `  ${ANSWER_NOT_READ_SAID[unread]}:\n${line(row, includeDetail)}`,
          }
        }
        const ended = (row: PieceRow) => ({
          payload: { ...endedPiecePayload(row), ...ownerFacts(row) },
          text: endedPieceText(row) + ownerWords(row),
        })
        const listedRows = (rows: typeof hold, flagged: boolean) => [
          ...rows.whole.map((row) => whole(row, flagged)),
          ...rows.ended.map((row) => {
            const result = ended(row)
            return { payload: result.payload, text: () => result.text }
          }),
        ]
        const holdRows = listedRows(hold, false)
        const gaveRows = listedRows(gave, true)
        // A root has no state, so it goes with the open listing.
        const root = asked.listing === 'ended' ? null : board.root
        const notListed = {
          you_hold: countedBy(hold.rest, howAPieceEnded),
          you_gave: countedBy(gave.rest, howAPieceEnded),
        }
        const none = (
          any: boolean,
          words: {
            readonly none: string
            readonly open: string
            readonly ended: string
          },
        ): string => {
          if (!any) return words.none
          return asked.listing === 'ended' ? words.ended : words.open
        }
        const rest = [
          ...(hold.rest.length === 0
            ? []
            : [`of the work you hold, ${countsSaid(notListed.you_hold)}`]),
          ...(gave.rest.length === 0
            ? []
            : [`of the work you gave, ${countsSaid(notListed.you_gave)}`]),
        ]
        const holdsNone =
          root === null && holdRows.length === 0
            ? none(board.root !== null || board.hold.length > 0, {
                none: 'you hold no work',
                open: 'you hold no open work',
                ended: 'no work you hold has ended',
              })
            : null
        const shortOf = (rows: readonly PieceRow[], over: readonly PieceRow[], gave: boolean) => [
          ...rows.map((row) => {
            const unread = gave ? notRead(row) : null
            const holder = heldByName(row)
            return `${unread === null ? '' : `  ${ANSWER_NOT_READ_SAID[unread]}:\n`}  ${pieceLine(row.label, row.title)} · ${row.state}${holder === null ? '' : ` · ${heldBy(holder)}`} · ${row.statusLine === null ? `given ${clockTime(row.givenAt)}` : `status at ${clockTime(row.statusLine.at)}`}`
          }),
          ...over.map((row) => ended(row).text),
        ]
        const short = [
          holdsNone ??
            [
              'work you hold:',
              ...(root === null ? [] : [rootText(root, me, false)]),
              ...shortOf(hold.whole, hold.ended, false),
            ].join('\n'),
          ...(gaveRows.length === 0
            ? []
            : [['work you gave:', ...shortOf(gave.whole, gave.ended, true)].join('\n')]),
          ...(rest.length === 0 ? [] : [`not listed: ${rest.join('; ')}.`]),
          ...(putAway.length === 0
            ? []
            : [
                `put away with archived conversations: ${putAway.map((row) => row.label).join(', ')}.`,
              ]),
          ...unreadLines(board.rowsUnread, board.ledgersSkipped),
        ].join('\n\n')
        const boardText = (includeDetail: boolean) =>
          [
            holdsNone ??
              [
                'work you hold:',
                ...(root === null ? [] : [rootText(root, me, includeDetail)]),
                ...holdRows.map((one) => one.text(includeDetail)),
              ].join('\n'),
            ...(gaveRows.length > 0
              ? [['work you gave:', ...gaveRows.map((one) => one.text(includeDetail))].join('\n')]
              : // The line about what is put away says it, when open work you gave is.
                putAway.length > 0 && asked.listing !== 'ended'
                ? []
                : [
                    none(board.gave.length > 0, {
                      none: 'you have not given anybody work',
                      open: 'no work you gave is open',
                      ended: 'no work you gave has ended',
                    }),
                  ]),
            ...(rest.length === 0
              ? []
              : [`not listed: ${rest.join('; ')}. ${HOW_TO_LIST_MORE_PIECES}`]),
            ...(putAway.length === 0
              ? []
              : [
                  `put away with archived conversations, and not listed: ${putAway
                    .map((row) => row.label)
                    .join(
                      ', ',
                    )}. Name one to read its record; list_agents with archived: true names the conversations.`,
                ]),
            ...unreadLines(board.rowsUnread, board.ledgersSkipped),
          ].join('\n\n')
        return answerList(
          {
            outcome: 'ok',
            listed: asked.listing,
            you_hold: [
              ...(root === null ? [] : [rootPayload(root)]),
              ...holdRows.map((one) => one.payload),
            ],
            you_gave: gaveRows.map((one) => one.payload),
            // The open pieces you gave that archived conversations hold, by label.
            held_by_archived: putAway.map((row) => row.label),
            // Counted by how each ended, or `open` when only ended work was asked for; an empty
            // count means nothing was left out.
            not_listed: notListed,
            // Always present, so `0` is a reading a model can trust.
            rows_unread: board.rowsUnread,
          },
          boardText(true),
          () => boardText(false),
          short,
        )
      }
      const continuedPiece = args.after === undefined ? null : host.pieceIdForAddress(named)
      const position =
        continuedPiece !== null && section !== undefined && typeof args.after === 'string'
          ? taskRecordPosition(continuedPiece, section, args.after)
          : null
      if (args.after !== undefined && position === null) {
        return readerFieldRefusal('list_tasks', args, [
          'after needs the next value from the last page for this piece and list',
        ])!
      }
      const record = host.pieceRecord(me, named, taskRecordSelection(section, position))
      if (record.is === 'no-piece-by-that-name') {
        return refusalAnswer(refuseTool('no-piece-by-that-name', { piece: named }))
      }
      const task = record.is === 'a-root' ? record.root : record.piece
      const childPayload = (row: PieceRow): Readonly<Record<string, unknown>> => ({
        ...ownerFacts(row),
        piece: row.piece,
        label: row.label,
        title: row.title,
        state: row.state,
        status_line: statusLinePayload(row.statusLine),
      })
      const children =
        record.children.length === 0
          ? []
          : ['pieces given under it:', ...record.children.map((row) => line(row) + ownerWords(row))]
      const resources = record.resources.map((one) => ({
        resource: one.resource,
        name: one.name,
        role: one.role,
        bytes: one.bytes,
        sha256: one.sha256,
        title: one.title,
        summary: one.summary,
      }))
      /** `handedBack`: the reply's resource ids ({@link PieceRow.resources}). */
      const resourcesByRole = (handedBack: readonly string[]): string[] => {
        if (record.resources.length === 0) return []
        const fileNamed = (one: (typeof record.resources)[number]): string => resourcesNamed([one])
        const back = new Set(handedBack)
        const inputs = record.resources.filter((one) => one.role === 'input')
        const answered = record.resources.filter(
          (one) => one.role !== 'input' && back.has(one.resource),
        )
        const made = record.resources.filter(
          (one) => one.role !== 'input' && !back.has(one.resource),
        )
        return [
          [
            ...(inputs.length === 0 ? [] : [itsInputs(inputs.map(fileNamed))]),
            ...(made.length === 0 ? [] : [whatWasMadeForIt(made.map(fileNamed))]),
            ...(answered.length === 0 ? [] : [handedBackWithItsAnswer(answered.map(fileNamed))]),
            READ_ONE_WITH_READ_DOCUMENT,
          ].join(' '),
        ]
      }
      const nameOf = (who: AConversation): string => called(who.conversation, who.about ?? null)
      const exchangePage =
        record.is === 'a-piece' && record.pagedExchange !== undefined
          ? taskRecordExchangePage(record.pagedExchange, section === undefined, position)
          : null
      const childPage = record.pages?.children
      const filePage = record.pages?.files
      const pages = {
        children: {
          remaining: childPage?.remaining ?? 0,
          next:
            childPage?.through != null && childPage.remaining > 0
              ? taskRecordNext(task.piece, {
                  section: 'children',
                  after: childPage.through,
                })
              : null,
        },
        files: {
          remaining: filePage?.remaining ?? 0,
          next:
            filePage?.through != null && filePage.remaining > 0
              ? taskRecordNext(task.piece, {
                  section: 'files',
                  after: filePage.through,
                })
              : null,
        },
        exchanges: {
          remaining: exchangePage?.remaining ?? 0,
          next:
            exchangePage !== null && exchangePage.remaining > 0
              ? taskRecordNext(task.piece, {
                  section: 'exchanges',
                  after: exchangePage.through,
                })
              : null,
        },
      }
      const moreLines = TASK_RECORD_SECTIONS.flatMap((kind) => {
        const { remaining, next } = pages[kind]
        const rows = kind === 'exchanges' ? 'parts of the last exchange' : kind
        return next === null
          ? []
          : [
              `and ${String(remaining)} more ${rows}: list_tasks with piece, more: ${kind}, after: ${next}`,
            ]
      })
      if (section !== undefined) {
        const exchangeParts = exchangePage?.rows ?? []
        const pageRows = {
          children: record.children.map(childPayload),
          files: resources,
          exchanges: exchangeParts.map((part) => ({
            kind: part.kind,
            body: part.body,
            part: part.part,
            ...(part.from === undefined ? {} : { from: senderPayload(part.from) }),
            ...wordsPayload(part.words),
          })),
        }
        const pageText = {
          children,
          files: resourcesByRole(record.is === 'a-root' ? [] : record.piece.resources),
          exchanges: exchangeParts.map((part) => {
            const from =
              part.from === undefined ? 'Answer' : `From ${fromClause(part.from, nameOf)}`
            const words = 'text' in part.words ? part.words.text : '(words could not be read)'
            return `${from} · part ${String(part.part)}:\n${words}`
          }),
        }
        return answer(
          {
            outcome: 'ok',
            piece: task.piece,
            label: task.label,
            [section]: pageRows[section],
            ...pages[section],
            ...(exchangePage?.restarted === true ? { restarted: true } : {}),
            rows_unread: record.rowsUnread,
          },
          [
            ...(exchangePage?.restarted === true
              ? [
                  'The last exchange has changed since your last page, so this starts again from its beginning.',
                ]
              : []),
            ...pageText[section],
            ...moreLines,
            ...unreadLines(record.rowsUnread, record.ledgersSkipped),
          ].join('\n\n'),
        )
      }
      if (record.is === 'a-root') {
        const itsLine = rootText(record.root, me).trimStart()
        const unread = unreadLines(record.rowsUnread, record.ledgersSkipped)
        return answer(
          {
            outcome: 'ok',
            ...rootPayload(record.root),
            owner: record.root.owner,
            children: record.children.map(childPayload),
            resources,
            pages,
            rows_unread: record.rowsUnread,
          },
          [
            itsLine,
            ...(children.length === 0 ? [] : [children.join('\n')]),
            ...resourcesByRole([]),
            ...moreLines,
            ...unread,
          ].join('\n\n'),
          [itsLine, ...unread].join('\n\n'),
        )
      }
      const piece = record.piece
      const lastExchange = exchangePage?.preview ?? record.lastExchange
      const openQuestions =
        record.openQuestions.length === 0
          ? []
          : [
              `Questions its owner asked about this piece that are still open: ${record.openQuestions.join(', ')}.`,
            ]
      const itsLineAndBrief = [line(piece).trimStart(), `Its brief:\n${piece.brief}`]
      const unread = unreadLines(record.rowsUnread, record.ledgersSkipped)
      const short = [...itsLineAndBrief, ...openQuestions, ...unread].join('\n\n')
      return answer(
        {
          outcome: 'ok',
          ...payload(piece),
          brief: piece.brief,
          last_exchange: {
            received:
              lastExchange.received === null ? null : receivedPayload(lastExchange.received),
            answer: lastExchange.answer === null ? null : wordsPayload(lastExchange.answer),
            ...(lastExchange.sinceThenItsProviderStartedATurn === true
              ? { since_then_its_provider_started_a_turn: true }
              : {}),
          },
          open_questions: record.openQuestions,
          children: record.children.map(childPayload),
          resources,
          pages,
          rows_unread: record.rowsUnread,
        },
        [
          ...itsLineAndBrief,
          transcriptText(
            host.whatToCallTheConversation(piece.owner),
            lastExchange,
            [],
            null,
            nameOf,
            (words) => ('text' in words ? words.text : '(words could not be read)'),
          ),
          ...(lastExchange.received === null ? [] : ['Older exchanges: read_transcript.']),
          ...openQuestions,
          ...(children.length === 0 ? [] : [children.join('\n')]),
          ...resourcesByRole(piece.resources),
          ...moreLines,
          ...unread,
        ].join('\n\n'),
        short,
      )
    },
  }
}
