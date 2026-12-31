import type { QueuedItem, TranscriptItem } from '../transcript-message-contracts'
import type {
  ToolItem,
  OutgoingWords,
  OutgoingTakeOn,
  OutgoingGive,
  OutgoingQuestionPart,
  OutgoingQuestion,
} from '../transcript-tool-contracts'
import type { TranscriptState } from '../transcript-state-contracts'
import type { HandedPath } from '../../../../shared/attachment-contracts'
import type { QueuedMessageEvent } from '../../../../shared/conversation-events'
import type { QuestionAskedEvent } from '../../../../shared/question-contracts'
import type { AgentMessageKind } from '../../../../shared/task-contracts'
import {
  isAgentMessageKind,
  isAWorkReport,
  type WorkReport,
} from '../../../../shared/work-report-contracts'
import { moveOfferOf, moveOriginOf } from '../../../../shared/move-request'
import { anActionAsked, questionFilesOf } from '../../../../shared/questions'
import { ownToolOf } from '../tool-inventory'
import { argumentExcerpt } from '../argument-excerpt'
import { readAnsweredQuestion } from '../answered-question'
import { pieceNumbersOf } from '../../../../shared/piece-called'
import { type Timed, nextId } from './items'
import { everyCard } from './cards'

/**
 * The open held row named by messageId; failing that, the newest open row with no id.
 * A row with another id is never returned.
 */
export function openQueuedItem(
  state: TranscriptState,
  messageId?: string,
): (QueuedItem & Timed) | undefined {
  let unnamed: (QueuedItem & Timed) | undefined
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const item = state.items[i]
    if (item?.kind !== 'queued' || item.outcome !== null) continue
    if (messageId !== undefined && item.messageId === messageId) return item
    if (item.messageId === undefined) unnamed ??= item
  }
  return unnamed
}

/**
 * No unnamed fallback, unlike openQueuedItem: a miss must not put one message's label
 * or brief on another.
 */
export function heldMessageNamed(
  state: TranscriptState,
  messageId: string,
): (QueuedItem & Timed) | undefined {
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const item = state.items[i]
    if (item?.kind !== 'queued' || item.outcome !== null) continue
    if (item.messageId === messageId) return item
  }
  return undefined
}

/**
 * Recognised by the server and tool names this session's tool_inventory declared, read
 * through splitQualified. With no declared set nothing is recognised.
 */
export function outgoingToolOf(
  state: TranscriptState,
  name: unknown,
  summary: unknown,
): OutgoingWords['tool'] | null {
  const set = state.tools.set
  const own = ownToolOf(set, name)
  if (own === null || !set?.declared?.tools.some((tool) => tool.name === own)) return null
  return own === 'reply_to_parent' ||
    own === 'message_agent' ||
    own === 'ask_question' ||
    own === 'request_action' ||
    own === 'pass_question_up' ||
    own === 'give_work' ||
    own === 'take_on_work'
    ? own
    : // `update_work` counts only with a `brief`: other updates write no `work_sent` row.
      own === 'update_work' &&
        typeof summary === 'string' &&
        argumentExcerpt(summary, 'brief') !== null
      ? own
      : null
}

function awaitsItsRow(words: OutgoingWords | undefined): boolean {
  if (words === undefined) return false
  if (words.tool === 'reply_to_parent') return words.reply === null
  if (words.tool === 'message_agent') return words.sent === null
  if (words.tool === 'give_work') return words.given === null
  if (words.tool === 'take_on_work') return words.taken === null
  if (words.tool === 'update_work') return words.rebriefed === null
  return words.asked === null
}

function noRowYet(tool: OutgoingWords['tool']): OutgoingWords {
  if (tool === 'reply_to_parent') return { tool, reply: null }
  if (tool === 'message_agent') return { tool, sent: null }
  if (tool === 'give_work') return { tool, given: null }
  if (tool === 'take_on_work') return { tool, taken: null }
  if (tool === 'update_work') return { tool, rebriefed: null }
  return { tool, asked: null }
}

/**
 * The argument a call names its host row by. A piece matches by id or label; an unknown
 * label makes a label-shaped argument unknown, not a mismatch.
 */
function pairingIdOf(
  words: OutgoingWords,
): { key: string; ids: readonly string[]; labelUnknown: boolean } | null {
  if (words.tool === 'message_agent') {
    return words.sent === null
      ? null
      : { key: 'agent', ids: [words.sent.toConversation], labelUnknown: false }
  }
  if (words.tool === 'reply_to_parent') {
    return words.reply === null ? null : aPieceNamed(words.reply.piece, words.reply.label)
  }
  if (words.tool === 'give_work') return null
  // A take-on's arguments name no piece, so the row pairs by title.
  if (words.tool === 'take_on_work') {
    return words.taken === null
      ? null
      : { key: 'title', ids: [words.taken.title], labelUnknown: false }
  }
  if (words.tool === 'update_work') {
    return words.rebriefed === null
      ? null
      : aPieceNamed(words.rebriefed.piece, words.rebriefed.label)
  }
  const asked = words.asked
  if (asked === null) return null
  if (words.tool === 'pass_question_up') {
    return asked.passedUpFrom === undefined
      ? null
      : { key: 'question', ids: [asked.passedUpFrom], labelUnknown: false }
  }
  return asked.piece === undefined ? null : aPieceNamed(asked.piece, asked.label)
}

function aPieceNamed(
  piece: string,
  label: string | undefined,
): { key: string; ids: readonly string[]; labelUnknown: boolean } {
  return label === undefined
    ? { key: 'piece', ids: [piece], labelUnknown: true }
    : { key: 'piece', ids: [piece, label], labelUnknown: false }
}

/**
 * Whether the call's arguments name the value its host row carries. The row has no call
 * id, so this tells in-flight calls of one tool apart.
 */
function pairing(summary: unknown, words: OutgoingWords): 'match' | 'mismatch' | 'unknown' {
  // A new brief also pairs by its text: a call with a different brief is not this row's.
  if (words.tool === 'update_work' && words.rebriefed !== null && typeof summary === 'string') {
    const brief = argumentExcerpt(summary, 'brief')
    if (brief !== null) {
      const same = brief.cut
        ? words.rebriefed.brief.startsWith(brief.text)
        : words.rebriefed.brief === brief.text
      if (!same) return 'mismatch'
    }
  }
  const want = pairingIdOf(words)
  if (want === null || typeof summary !== 'string') return 'unknown'
  const excerpt = argumentExcerpt(summary, want.key)
  if (excerpt === null) return 'unknown'
  const said = want.key === 'title' ? { ...excerpt, text: excerpt.text.trim() } : excerpt
  if (!said.cut) {
    if (want.ids.includes(said.text)) return 'match'
    return want.labelUnknown && isALabel(said.text) ? 'unknown' : 'mismatch'
  }
  return want.labelUnknown || want.ids.some((id) => id.startsWith(said.text))
    ? 'unknown'
    : 'mismatch'
}

export function isAnId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** A piece label as pieceNumbersOf accepts it: not `W0` or `W1.02`. */
export function isALabel(value: unknown): value is string {
  return typeof value === 'string' && pieceNumbersOf(value) !== null
}

/**
 * BroBot's plan go-ahead: app-authored with no work report, relay or notice, read as
 * the user_turn arm reads them.
 */
function isTheGoAhead(
  event: Pick<QueuedMessageEvent, 'attribution' | 'work' | 'relayedFrom' | 'appNotice'>,
): boolean {
  return (
    event.attribution === 'app_authored' &&
    !isAWorkReport(event.work) &&
    !wasRelayed(event.relayedFrom) &&
    !carriesANotice(event.appNotice)
  )
}

/** One call a host row could belong to — the conversation's own, or a sub-agent's on its card. */
interface MessagingCall {
  readonly summary: unknown
  /** `null` for a sub-agent's call: its row lives on a card, which draws no outgoing card. */
  readonly item: ToolItem | null
}

/**
 * Includes sub-agents' calls on cards, because their host rows land in this ledger too.
 * Of this conversation's own calls, an unfinished one waits only while it is the newest
 * of its tool.
 */
function callsWaitingFor(state: TranscriptState, tool: OutgoingWords['tool']): MessagingCall[] {
  const mine = state.items.filter(
    (item): item is ToolItem & Timed => item.kind === 'tool' && item.outgoing?.tool === tool,
  )
  const newest = mine[mine.length - 1]
  const waiting: MessagingCall[] = mine
    .filter((item) => {
      if (item.result !== null || (item.unfinished === true && item !== newest)) return false
      return awaitsItsRow(item.outgoing)
    })
    .map((item) => ({ summary: item.summary, item }))
  for (const card of everyCard(state)) {
    for (const row of card.body) {
      if (row.kind !== 'tool' || row.result !== undefined || row.unfinished === true) continue
      if (outgoingToolOf(state, row.name, row.summary) === tool)
        waiting.push({ summary: row.summary, item: null })
    }
  }
  return waiting
}

/**
 * The row goes to the one call whose arguments name it, else to the only waiting call
 * they do not contradict; with several, to none. A sub-agent's call keeps no row.
 * With no candidate the row came first and waits in outgoingAhead. So does every give's row:
 * its call names no piece, and only its answer tells it from another give of the same title.
 */
export function landOutgoing(state: TranscriptState, words: OutgoingWords): void {
  if (words.tool === 'give_work') {
    state.outgoingAhead.push(words)
    return
  }
  const open = callsWaitingFor(state, words.tool).filter(
    (call) => pairing(call.summary, words) !== 'mismatch',
  )
  const named = open.filter((call) => pairing(call.summary, words) === 'match')
  const chosen = named.length === 1 ? named[0] : open.length === 1 ? open[0] : undefined
  if (chosen !== undefined) {
    if (chosen.item !== null) chosen.item.outgoing = words
    return
  }
  if (open.length === 0) state.outgoingAhead.push(words)
}

/**
 * A successful give's answer begins 'Task <label> ' ('<label> given to ' until 19 Nov 2026), which
 * identifies its own work_sent row in outgoingAhead. Without such an answer the card keeps to the
 * call's own arguments.
 */
export function settleTheGive(state: TranscriptState, item: ToolItem): void {
  if (item.outgoing?.tool !== 'give_work' || item.result?.ok !== true) return
  const { summary } = item.result
  const itsOwn = (given: OutgoingGive): boolean =>
    summary.startsWith(`Task ${given.label} `) || summary.startsWith(`${given.label} given to `)
  const own = state.outgoingAhead.find(
    (words) => words.tool === 'give_work' && words.given !== null && itsOwn(words.given),
  )
  if (own === undefined) return
  state.outgoingAhead = state.outgoingAhead.filter((words) => words !== own)
  item.outgoing = own
}

/** Rows no later call may claim are dropped. A give's row stays: only its own answer claims it. */
export function dropRowsAhead(state: TranscriptState): void {
  state.outgoingAhead = state.outgoingAhead.filter((words) => words.tool === 'give_work')
}

export function takeOnOf(state: TranscriptState, piece: string): OutgoingTakeOn | null {
  for (const words of state.outgoingAhead) {
    if (words.tool === 'take_on_work' && words.taken?.piece === piece) return words.taken
  }
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const item = state.items[i]
    if (item?.kind !== 'tool' || item.outgoing?.tool !== 'take_on_work') continue
    if (item.outgoing.taken?.piece === piece) return item.outgoing.taken
  }
  return null
}

/** Marks one reply: a piece is answered once. */
export function markUndelivered(state: TranscriptState, piece: string, because: string): void {
  for (const words of state.outgoingAhead) {
    if (words.tool === 'reply_to_parent' && words.reply?.piece === piece) {
      words.reply.undelivered = because
      return
    }
  }
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const item = state.items[i]
    if (item?.kind !== 'tool' || item.outgoing?.tool !== 'reply_to_parent') continue
    if (item.outgoing.reply?.piece !== piece) continue
    item.outgoing.reply.undelivered = because
    return
  }
}

/**
 * Unless its arguments name the row, a call does not take the only waiting row while a
 * sub-agent's call of the same tool waits: the row could be that call's.
 */
export function claimAhead(
  state: TranscriptState,
  tool: OutgoingWords['tool'],
  summary: string,
): OutgoingWords {
  if (tool === 'give_work') return noRowYet(tool)
  const ahead = state.outgoingAhead.filter(
    (words) => words.tool === tool && pairing(summary, words) !== 'mismatch',
  )
  const named = ahead.filter((words) => pairing(summary, words) === 'match')
  const nestedWaiting = callsWaitingFor(state, tool).some((call) => call.item === null)
  const only =
    named.length === 1 ? named[0] : ahead.length === 1 && !nestedWaiting ? ahead[0] : undefined
  if (only !== undefined) {
    state.outgoingAhead = state.outgoingAhead.filter((words) => words !== only)
    return only
  }
  return noRowYet(tool)
}

/** A question still waiting ahead of its call counts; `null` means no outgoing question matches. */
export function questionSent(state: TranscriptState, requestId: string): OutgoingQuestion | null {
  for (const words of state.outgoingAhead) {
    if ('asked' in words && words.asked?.requestId === requestId) return words.asked
  }
  return askedInARow(state, requestId)?.asked ?? null
}

function askedInARow(
  state: TranscriptState,
  requestId: string,
): { id: string; asked: OutgoingQuestion } | undefined {
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const item = state.items[i]
    if (item?.kind !== 'tool' || item.outgoing === undefined || !('asked' in item.outgoing))
      continue
    const { asked } = item.outgoing
    if (asked?.requestId === requestId) return { id: item.id, asked }
  }
  return undefined
}

/** End actions when their own piece ends, including rows waiting for their tool call. */
export function endActionsAbout(state: TranscriptState, piece: unknown): void {
  if (!isAnId(piece)) return
  const end = (words: OutgoingWords | undefined): void => {
    if (words?.tool !== 'request_action') return
    const asked = words.asked
    if (asked?.piece === piece && asked.answered === undefined && asked.closed === undefined) {
      asked.closed = 'piece-ended'
    }
  }
  for (const words of state.outgoingAhead) end(words)
  for (const item of state.items) if (item.kind === 'tool') end(item.outgoing)
}

/**
 * Each replayed field is checked by shape. A row with no request id is dropped, because
 * nothing could close it.
 */
export function questionAsked(event: QuestionAskedEvent): OutgoingQuestion | null {
  if (!isAnId(event.requestId)) return null
  const piece = isAnId(event.piece) ? event.piece : undefined
  const parts = Array.isArray(event.questions) ? event.questions : []
  const files = questionFilesOf(event.files)
  return {
    ...(files === undefined ? {} : { files }),
    requestId: event.requestId,
    ...(anActionAsked(event.action) ? { action: event.action } : {}),
    ...(moveOfferOf(event.move) === undefined ? {} : { move: moveOfferOf(event.move) }),
    ...(piece === undefined ? {} : { piece }),
    ...(piece !== undefined && isALabel(event.label) ? { label: event.label } : {}),
    ...(isAnId(event.passedUpFrom) ? { passedUpFrom: event.passedUpFrom } : {}),
    prompt: typeof event.prompt === 'string' ? event.prompt : '',
    parts: parts.flatMap((part: unknown): OutgoingQuestionPart[] => {
      if (typeof part !== 'object' || part === null) return []
      const { id, header, prompt, options, multiSelect, allowOther } = part as Record<
        string,
        unknown
      >
      if (typeof prompt !== 'string') return []
      const offered = (Array.isArray(options) ? options : []).flatMap((option: unknown) => {
        if (typeof option === 'string') return [{ label: option }]
        const { label, description } = (option ?? {}) as { label?: unknown; description?: unknown }
        if (typeof label !== 'string') return []
        return [typeof description === 'string' ? { label, description } : { label }]
      })
      return [
        {
          id: typeof id === 'string' ? id : '',
          ...(typeof header === 'string' && header !== '' ? { header } : {}),
          prompt,
          options: offered,
          ...(multiSelect === true ? { multiSelect: true as const } : {}),
          ...(allowOther === true ? { allowOther: true as const } : {}),
        },
      ]
    }),
    ...(isAnId(event.context) ? { context: event.context } : {}),
  }
}

/**
 * The item id of the call whose card carries the question, so goToQuestion can focus
 * that card. `undefined` while its row waits ahead of its call.
 */
export function askedQuestionItemIn(state: TranscriptState, requestId: string): string | undefined {
  return askedInARow(state, requestId)?.id
}

/**
 * The first match, because a new brief opens a later turn under the same label and the
 * card shows the brief it gave.
 */
export function briefItemIn(state: TranscriptState, label: string): string | undefined {
  for (const item of state.items) {
    if (item.kind === 'relayed' && item.opened?.label === label) return item.id
    if (item.kind === 'queued' && item.label === label) return item.id
  }
  return undefined
}

/**
 * Puts the text the provider was handed on the message items drawn for that turn, for
 * "Show what the model got".
 */
export function keepWhatWasSent(
  state: TranscriptState,
  sent: unknown,
  from = state.items.length - 1,
): void {
  if (typeof sent !== 'string') return
  const drawn = state.items
    .slice(Math.max(0, from))
    .filter(
      (item) =>
        item.kind === 'user' ||
        item.kind === 'relayed' ||
        item.kind === 'appNotice' ||
        item.kind === 'workReport' ||
        item.kind === 'continuation',
    )
  for (const item of drawn) {
    item.sent = sent
    if (drawn.length > 1) item.sentWithOthers = true
  }
}

export function appendUserMessage(
  state: TranscriptState,
  text: string,
  attribution?: 'provider_transcript',
  attachments?: readonly HandedPath[],
): void {
  state.items.push({
    kind: 'user',
    id: nextId(state, 'user'),
    text,
    ...(attribution ? { attribution } : {}),
    ...(attachments && attachments.length > 0 ? { attachments: [...attachments] } : {}),
  })
  // A user message opens a turn, which scopes the Changes pane. Counted here, not taken
  // from a provider turn id, which not every provider supplies.
  state.changes.turn += 1
}

/**
 * Counts as a turn: the provider works on it, so its changes belong to it and not to
 * the previous prompt. It carries no attachments; app-authored-turn.test.ts asserts it.
 */
export function appendAppTurn(state: TranscriptState, text: string): void {
  state.items.push({ kind: 'continuation', id: nextId(state, 'continuation'), text })
  state.changes.turn += 1
}

/** Counts as a turn for appendAppTurn's reason. */
export function appendAppNotice(state: TranscriptState, text: string, notice: string): void {
  state.items.push({ kind: 'appNotice', id: nextId(state, 'appNotice'), text, notice })
  state.changes.turn += 1
}

/** Counts as a turn for appendAppTurn's reason. */
export function appendWorkReport(
  state: TranscriptState,
  text: string,
  report: WorkReport,
  relayer: {
    readonly relayedFromProfile: string | undefined
    readonly relayedFrom?: string
  } | null = null,
): void {
  state.items.push({
    kind: 'workReport',
    id: nextId(state, 'workReport'),
    text,
    report,
    ...(relayer === null ? {} : { relayed: true as const }),
    ...relayNavigation(relayer?.relayedFrom),
    ...(relayer?.relayedFromProfile === undefined
      ? {}
      : { relayedFromProfile: relayer.relayedFromProfile }),
  })
  state.changes.turn += 1
}

/** Counts as a turn for appendAppTurn's reason. */
export function appendRelayedTurn(
  state: TranscriptState,
  text: string,
  relayedFromProfile: string | undefined,
  /** Already checked by the caller. */
  says?: AgentMessageKind,
  relayedFrom?: string,
): void {
  state.items.push({
    kind: 'relayed',
    ...relayNavigation(relayedFrom),
    id: nextId(state, 'relayed'),
    text,
    ...(relayedFromProfile === undefined ? {} : { relayedFromProfile }),
    ...(says === undefined ? {} : { says }),
  })
  state.changes.turn += 1
}

/**
 * Prefers the turn's own label, so a page that starts at this turn still names the
 * piece. With no work_given yet, the turn waits in briefsAwaitingTheirTitle.
 */
export function openedAPiece(state: TranscriptState, piece: string, itsOwnLabel?: unknown): void {
  const turn = state.items[state.items.length - 1]
  if (turn?.kind !== 'relayed') return
  const given = state.piecesGiven.get(piece)
  const label = isALabel(itsOwnLabel) ? itsOwnLabel : given?.label
  turn.opened = {
    ...(label === undefined ? {} : { label }),
    ...(given?.title === undefined ? {} : { title: given.title }),
  }
  if (given === undefined) state.briefsAwaitingTheirTitle.set(piece, turn)
}

/** Each row merges the half it carries, in whichever order they arrive. */
export function rememberTheGiver(
  state: TranscriptState,
  piece: string,
  half: { profile: string } | { conversation: string } | { person: true },
): void {
  state.pieceGivers.set(piece, { ...state.pieceGivers.get(piece), ...half })
}

/** Authorship is retained even when its navigation target cannot be used. */
function relayNavigation(value: unknown): { relayedFrom?: string } {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    ? { relayedFrom: value }
    : {}
}

export function wasRelayed(relayedFrom: unknown): boolean {
  return typeof relayedFrom === 'string' && relayedFrom.length > 0
}

/**
 * Any non-empty string: a notice word this build has no sentence for is still a notice,
 * not the go-ahead.
 */
export function carriesANotice(appNotice: unknown): appNotice is string {
  return typeof appNotice === 'string' && appNotice.length > 0
}

/**
 * A non-empty string or undefined, so a replayed row cannot put an object or an empty
 * heading where a person reads the relayer.
 */
export function relayerIdentity(relayedFromProfile: unknown): string | undefined {
  return typeof relayedFromProfile === 'string' && relayedFromProfile.length > 0
    ? relayedFromProfile
    : undefined
}

/**
 * Provenance of a held message, from its message_queued or, when the window paged past
 * that, from its message_unqueued. Relayer identity and `says` only for a relayed row.
 */
export function queuedProvenance(
  event: Pick<
    QueuedMessageEvent,
    | 'movedFrom'
    | 'messageId'
    | 'attachments'
    | 'work'
    | 'relayedFrom'
    | 'relayedFromProfile'
    | 'appNotice'
    | 'answeredQuestion'
    | 'attribution'
    | 'says'
  >,
): Omit<QueuedItem, 'kind' | 'id' | 'text' | 'outcome' | 'detail'> {
  const movedFrom = moveOriginOf(event.movedFrom)
  const relayed = wasRelayed(event.relayedFrom)
  const relayer = relayed ? relayerIdentity(event.relayedFromProfile) : undefined
  const answeredQuestion = readAnsweredQuestion(event.answeredQuestion)
  return {
    ...(movedFrom === undefined ? {} : { movedFrom }),
    ...(event.messageId === undefined ? {} : { messageId: event.messageId }),
    ...(event.attachments ? { attachments: event.attachments } : {}),
    ...(isAWorkReport(event.work) ? { report: event.work } : {}),
    ...(relayed ? { relayed: true as const, ...relayNavigation(event.relayedFrom) } : {}),
    ...(relayer === undefined ? {} : { relayedFromProfile: relayer }),
    ...(carriesANotice(event.appNotice) ? { appNotice: event.appNotice } : {}),
    ...(answeredQuestion ? { answeredQuestion } : {}),
    ...(isTheGoAhead(event) ? { goAhead: true as const } : {}),
    ...(relayed && isAgentMessageKind(event.says) ? { says: event.says } : {}),
  }
}

/** The last answer that is finished; the arrow beside Read aloud stands there. */
export function theLastAnswer(
  items: readonly TranscriptItem[],
): Extract<TranscriptItem, { kind: 'assistant' }> | null {
  for (let at = items.length - 1; at >= 0; at--) {
    const item = items[at]!
    if (item.kind === 'assistant' && item.endsTurn && !item.streaming) return item
  }
  return null
}
