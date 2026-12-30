import { MAYBE_CARRIED_OUT } from '@brobot2/shared/call-not-reached'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import { agentName, type AgentIdentity } from '../../../shared/runtime-ipc'
import { refusalForAPerson, type RefusalTold } from '../../../shared/refusals'

import type {
  OutgoingGive,
  OutgoingRebrief,
  OutgoingReply,
  OutgoingTakeOn,
  OutgoingWords,
  QuestionTool,
  ToolItem,
} from './transcript-tool-contracts'
import { workReading, type WorkReading } from './work-report'
import { workIsWith, type WorkIsWith } from './where-the-work-is'
import { argumentExcerpt } from './argument-excerpt'
import { pieceSays } from './relayed-turn'
import { TO_WORD } from './from-outside'
import { asAHeading, undoneBy, undoneWord } from './own-call'
import { pieceNumbersOf } from '../../../shared/piece-called'
import {
  heldMessageState,
  type HeldMessageFate,
  type HeldMessageState,
} from '../../../shared/held-messages'
import type { WorkEdge } from '../../../shared/who-called-whom'

/**
 * Reads one outgoing call (reply, message, give, take-on, new brief) into what its card says.
 */

export const AN_UNNAMED_PARENT = 'its parent'

/** Not agentName(null), which names the default profile. */
export const AN_UNNAMED_RECIPIENT = 'another agent'
export const AN_UNRESOLVED_RECIPIENT = 'the named agent'
export const ITSELF_ADDRESSED = 'itself'

/** Receipts are written for the model and can name a sess_ handle; a person reads this instead. */
export const A_HANDLE_READ_ALOUD = 'that conversation'

export function withoutHandles(text: string): string {
  return text.replace(/\bsess_[\w-]+/g, A_HANDLE_READ_ALOUD)
}

const REPLY_MARK = 'reply'

export const GIVE_MARK = 'gave work'

/** The heading of a card whose work was not given or taken on, or isn't yet. */
export const WORK_MARK = 'work'

/** A cut brief shorter than this says nothing a person can use: its card offers the whole one. */
export const TOO_SHORT_TO_READ = 40

export function giveOutcome(
  card: Pick<OutgoingCardReading, 'state' | 'recipient'>,
  conversation: string | null = null,
): string | null {
  const into = conversation === null ? '' : ` in “${conversation}”`
  if (card.state === 'sent') return `${card.recipient} has it${into}.`
  if (card.state === 'held') return `${card.recipient} gets it${into} when its turn ends.`
  return null
}

export const NEW_BRIEF_MARK = 'New brief'

/**
 * The person reading this window, as a recipient or as a piece's giver; the forest and task
 * lists use it too.
 */
export const A_PERSON_ADDRESSED = 'you'

export const FOR_A_PERSON = `for ${A_PERSON_ADDRESSED}`

export const TOOK_ON_WORD = 'took on'

export const STATUS_LEAD = 'Status:'

/**
 * The fold keeps only kinds this build knows (isAgentMessageKind) and null otherwise, so a
 * lookup here always hits.
 */
export const MESSAGE_KIND_WORD: Readonly<Record<AgentMessageKind, string>> = {
  note: 'note',
  'follow-up': 'follow-up',
}

/**
 * A refusal answers ok, and so does a call that never reached the app: both read `not-done`.
 * `not-known` is a call whose answer was lost on the way, `given` one whose recorded give shows it
 * arrived all the same. `answered` is an answer no other state names, and `failed` a call that
 * errored.
 */
export type OutgoingState =
  | 'sending'
  | 'sent'
  | 'held'
  | 'delivered'
  | 'not-delivered'
  | 'given'
  | 'not-done'
  | 'not-known'
  | 'answered'
  | 'failed'
  | 'did-not-finish'
  | 'taking-on'
  | 'taken-on'

export const OUTGOING_STATE_WORD: Readonly<
  Record<Exclude<OutgoingState, 'not-done' | 'not-known'>, string>
> = {
  sending: 'sending…',
  sent: 'sent',
  held: 'held · goes when its turn ends',
  delivered: 'delivered',
  'not-delivered': 'not delivered',
  given: 'given',
  answered: '',
  failed: 'failed',
  'did-not-finish': 'did not finish',
  'taking-on': 'taking it on…',
  'taken-on': FOR_A_PERSON,
}

export function outgoingStateWord(card: Pick<OutgoingCardReading, 'tool' | 'state'>): string {
  if (card.state === 'not-done' || card.state === 'not-known')
    return undoneWord(card.tool, card.state)
  if (card.state === 'sent' && card.tool === 'give_work') return OUTGOING_STATE_WORD.given
  return OUTGOING_STATE_WORD[card.state]
}

/** Question tools are drawn by QuestionCard, and request_action by TodoCard. */
export type OutgoingCardWords = Exclude<OutgoingWords, { tool: QuestionTool | 'request_action' }>

export interface OutgoingCardReading {
  readonly tool: OutgoingCardWords['tool']
  /** The piece a person may take back from the service it is on, by id; absent otherwise. */
  readonly takeBack?: string
  readonly joiner: string
  /** `''` when the card names nobody. */
  readonly recipient: string
  readonly mark: string
  readonly state: OutgoingState
  /** Reply only: its label and outcome badge, read as the parent's work report reads them. */
  readonly facts: WorkReading | null
  /** Read by pieceSays, as the incoming card reads it; null on a reply, whose piece is in facts. */
  readonly piece: string | null
  readonly title: string | null
  readonly body: string | null
  /** The body is the head of a longer text: the host's `clipped`, or an argument cut short. */
  readonly bodyIsCut: boolean
  /**
   * Give only: set when the brief is cut and its conversation can be opened; the label finds
   * the brief's row there.
   */
  readonly wholeBrief: {
    readonly conversation: string
    readonly label: string
    readonly said: string
  } | null
  /** The tool's own answer, printed where the state alone doesn't say why: {@link PRINTS_RECEIPT}. */
  readonly receipt: string | null
  /** The other conversation, when the card can open it — {@link workIsWith}'s press. */
  readonly where: WorkIsWith | null
  readonly resources: readonly string[]
  /** Give and take-on: the label its receipt names, whose inputs the card lists. */
  readonly inputsOn: string | null
  /** The edge's givenAt, when the piece's inputs were kept; null without the edge. */
  readonly inputsUntil: number | null
  /** Take-on only: its newest status line. */
  readonly status: string | null
}

const PRINTS_RECEIPT: ReadonlySet<OutgoingState> = new Set([
  'answered',
  'failed',
  'not-done',
  'not-known',
])

export function outgoingCard(
  item: Pick<ToolItem, 'summary' | 'result' | 'unfinished' | 'told' | 'refusalRail'>,
  words: OutgoingCardWords,
  identities: readonly AgentIdentity[] | null,
  held: ReadonlySet<string> | null,
  /**
   * The cast's edges for work given out, where give and new-brief cards find the conversation
   * a label went to.
   */
  gaveOut: readonly WorkEdge[] | null = null,
  /** What the receiver's rows say became of a held message; undefined until they are read. */
  became?: HeldMessageFate,
): OutgoingCardReading {
  const state = stateOf(item, words, became)
  const receipt =
    PRINTS_RECEIPT.has(state) && item.result !== null ? whatItWasTold(item.result, item.told) : null
  if (words.tool === 'give_work') {
    return giveCard(item, words.given, state, receipt, identities, held, gaveOut)
  }
  if (words.tool === 'take_on_work') return takeOnCard(item, words.taken, state, receipt)
  if (words.tool === 'update_work') {
    return rebriefCard(words.rebriefed, state, receipt, identities, held, gaveOut)
  }
  if (words.tool === 'reply_to_parent') {
    const reply = words.reply
    const excerpt = reply === null ? argumentExcerpt(item.summary, 'summary') : null
    return {
      tool: words.tool,
      joiner: TO_WORD,
      recipient:
        reply?.toThePerson === true
          ? A_PERSON_ADDRESSED
          : reply?.toProfile === undefined
            ? AN_UNNAMED_PARENT
            : agentName(reply.toProfile, identities),
      mark: REPLY_MARK,
      state,
      facts: reply === null ? null : replyFacts(reply),
      piece: null,
      title: null,
      body: reply?.summary ?? excerpt?.text ?? null,
      bodyIsCut: reply === null && excerpt?.cut === true,
      wholeBrief: null,
      // The receipt is written for the model, and the card already says it went to you.
      receipt: reply?.toThePerson === true && state === 'answered' ? null : receipt,
      where:
        reply?.toConversation === undefined
          ? null
          : workIsWith({ owner: reply.toConversation }, held),
      resources: reply?.resources ?? [],
      inputsOn: null,
      inputsUntil: null,
      status: null,
    }
  }
  const sent = words.sent
  const heldReason = typeof became === 'object' ? withoutHandles(became.reason) : null
  // Older rows carry no text; fall back to the call's arguments.
  const recorded = sent?.text ?? null
  const excerpt = recorded === null ? argumentExcerpt(item.summary, 'text') : null
  return {
    tool: words.tool,
    joiner: TO_WORD,
    recipient:
      item.refusalRail === 'that-agent-is-you'
        ? ITSELF_ADDRESSED
        : sent === null
          ? argumentExcerpt(item.summary, 'agent')?.text
            ? AN_UNRESOLVED_RECIPIENT
            : ''
          : sent.toProfile === null
            ? AN_UNNAMED_RECIPIENT
            : agentName(sent.toProfile, identities),
    mark: sent?.kind == null ? '' : MESSAGE_KIND_WORD[sent.kind],
    state,
    facts: null,
    piece: pieceSays(sent?.about),
    title: null,
    body: recorded ?? excerpt?.text ?? null,
    // The host's flag, not a length check.
    bodyIsCut: recorded === null ? excerpt?.cut === true : sent?.clipped === true,
    wholeBrief: null,
    // Use the receiver's reason in place of the held tool's original answer.
    receipt: sent?.delivery === 'queued' ? heldReason : receipt,
    where: sent === null ? null : workIsWith({ owner: sent.toConversation }, held),
    resources: [],
    inputsOn: null,
    inputsUntil: null,
    status: null,
  }
}

/**
 * Said in words outside the body, because an ellipsis could be the author's own.
 * MemoryEntry.vue repeats it.
 */
export const BODY_WAS_CUT = 'Cut at the size limit.'

/** The mark on an answer the runtime cut: Claude's `…`, Codex's `… (N of M characters)`. */
export const RECEIPT_CUT = /…(?: \(\d+ of \d+ characters\))?$/

/** Words written to follow a colon, now on their own. Those that open with a tool's name stay. */
const asASentence = (words: string): string =>
  /^[a-z]+[ ,’]/.test(words) ? asAHeading(words) : words

/**
 * What the agent was told, as a person reads it: without the rule's inner name, and whole where the
 * host kept more of it than the row holds.
 */
export function whatItWasTold(result: { readonly summary: string }, told?: RefusalTold): string {
  const said = result.summary.replace(/^refused \([^)]*\): /, '')
  const cutAt = RECEIPT_CUT.exec(said)?.index
  const whole = cutAt !== undefined && told !== undefined && told.text.length > cutAt
  const words = withoutHandles(refusalForAPerson(whole ? told.text : said))
  return said === result.summary ? words : asASentence(words)
}

/**
 * Whether a receipt lost its end, which may be the part that says what to do, so its card offers
 * the whole answer. The host counts what it dropped of a refusal's sentence.
 */
export function receiptIsCut(receipt: string | null, told?: RefusalTold): boolean {
  if ((told?.dropped ?? 0) > 0) return true
  return receipt !== null && RECEIPT_CUT.test(receipt)
}

export function readItWholeIn(recipient: string): string {
  return `Cut. Read it all in ${recipient}’s conversation.`
}

/** A direct jump could not find a brief card to show. */
export const OPEN_BRIEF_MISSED = 'Couldn’t reach that brief.'

/** A held message's row; it says nothing where the receiver's rows can't tell. */
const HELD_MESSAGE_STATE: Readonly<Record<HeldMessageState, OutgoingState>> = {
  waiting: 'held',
  sent: 'sent',
  'not-sent': 'not-done',
  'maybe-sent': 'not-known',
  'not-found': 'answered',
}

/** A reply reads delivered only when it went to a known conversation or profile. */
function stateOf(
  item: Pick<ToolItem, 'result' | 'unfinished' | 'told' | 'refusalRail'>,
  words: OutgoingCardWords,
  became: HeldMessageFate | undefined,
): OutgoingState {
  // Only the give's own receipt sentence says how it went; anything else is printed.
  if (words.tool === 'give_work' && item.result?.ok === true) {
    const given = givenSaid(item.result.summary)
    if (given !== null) return given.delivery
    if (words.given !== null)
      return item.result.summary.startsWith(MAYBE_CARRIED_OUT) ? 'given' : 'answered'
  }
  if (words.tool === 'take_on_work' && item.result === null && item.unfinished !== true)
    return 'taking-on'
  if (
    words.tool === 'take_on_work' &&
    item.result?.ok === true &&
    (words.taken !== null || tookOnSaid(item.result.summary) !== null)
  )
    return 'taken-on'
  if (words.tool === 'message_agent' && words.sent?.delivery === 'queued') {
    const state = heldMessageState(became)
    return state === undefined ? 'answered' : HELD_MESSAGE_STATE[state]
  }
  if (words.tool === 'message_agent' && words.sent?.delivery === 'sent') return 'sent'
  if (words.tool === 'reply_to_parent' && words.reply !== null) {
    if (words.reply.undelivered !== undefined) return 'not-delivered'
    const toAConversation =
      words.reply.toConversation !== undefined || words.reply.toProfile !== undefined
    if (item.result?.ok === true && !toAConversation) return 'answered'
    // A call that errored after the reply was recorded says nothing about where it went
    if (item.result !== null) return item.result.ok ? 'delivered' : 'failed'
  } else if (item.result !== null) {
    return item.result.ok ? (undoneBy(item) ?? 'answered') : 'failed'
  }
  return item.unfinished === true ? 'did-not-finish' : 'sending'
}

/** Same reader as the parent's work-report line, so both ends word a reply alike. */
function replyFacts(reply: OutgoingReply): WorkReading {
  return workReading({
    label: reply.label ?? 'Piece',
    state: 'answered',
    outcome: reply.outcome,
    ...(reply.needsUserAction === true ? { needsUserAction: true as const } : {}),
  })
}

/**
 * The row's words are whole; before it lands, the call's arguments may be cut. The press
 * opens the cast's edge for the receipt's label, else the row's `to`; never a guessed one.
 */
function giveCard(
  item: Pick<ToolItem, 'summary' | 'result'>,
  sent: OutgoingGive | null,
  answered: OutgoingState,
  receipt: string | null,
  identities: readonly AgentIdentity[] | null,
  held: ReadonlySet<string> | null,
  gaveOut: readonly WorkEdge[] | null,
): OutgoingCardReading {
  const profile = argumentExcerpt(item.summary, 'profile')
  const title =
    sent === null ? argumentExcerpt(item.summary, 'title') : { text: sent.title, cut: false }
  const brief =
    sent === null ? argumentExcerpt(item.summary, 'brief') : { text: sent.brief, cut: false }
  const given = item.result?.ok === true && receipt === null ? givenSaid(item.result.summary) : null
  const edge = given === null ? undefined : gaveOut?.find((one) => one.label === given.label)
  const state = answered === 'held' ? whatBecameOfHeld(edge) : answered
  const recipient =
    profile === null || profile.cut || profile.text.trim() === ''
      ? AN_UNNAMED_RECIPIENT
      : agentName(profile.text, identities)
  const to = edge?.to ?? sent?.to
  const where = to === undefined ? null : workIsWith({ owner: to }, held)
  return {
    tool: 'give_work',
    joiner: TO_WORD,
    recipient,
    // An answer this build can't read may still be a give that arrived.
    mark:
      state !== 'not-done' && (sent !== null || given !== null || state === 'answered')
        ? GIVE_MARK
        : WORK_MARK,
    state,
    facts: null,
    piece: given === null ? null : pieceSays({ label: given.label }),
    title: title === null || title.cut || title.text.trim() === '' ? null : title.text,
    body: brief?.text ?? null,
    bodyIsCut: brief?.cut === true,
    wholeBrief:
      brief?.cut === true && edge !== undefined && where !== null
        ? { conversation: where.conversation, label: edge.label, said: readItWholeIn(recipient) }
        : null,
    receipt,
    where,
    resources: [],
    inputsOn: given?.label ?? null,
    inputsUntil: edge?.givenAt ?? null,
    status: null,
    ...(edge?.aPersonMayTakeItBack === true ? { takeBack: edge.piece } : {}),
  }
}

/**
 * A give's answer says held once and for all; the piece says what became of it. `answered`, which
 * has no word, where that isn't known: not read yet, or stalled with its brief not gone out.
 */
function whatBecameOfHeld(edge: WorkEdge | undefined): OutgoingState {
  if (edge?.briefHandedOver === true) return 'given'
  if (edge?.state === 'waiting') return 'held'
  return edge?.state === 'closed' || edge?.state === 'withdrawn' ? 'not-done' : 'answered'
}

/**
 * The row names no agent, so the recipient comes from the cast's edge or reads as another agent.
 */
function rebriefCard(
  rebriefed: OutgoingRebrief | null,
  state: OutgoingState,
  receipt: string | null,
  identities: readonly AgentIdentity[] | null,
  held: ReadonlySet<string> | null,
  gaveOut: readonly WorkEdge[] | null,
): OutgoingCardReading {
  const edge =
    rebriefed === null ? undefined : gaveOut?.find((one) => one.label === rebriefed.label)
  const to = edge?.to ?? rebriefed?.to
  return {
    tool: 'update_work',
    joiner: TO_WORD,
    recipient:
      edge?.toIdentity == null ? AN_UNNAMED_RECIPIENT : agentName(edge.toIdentity, identities),
    mark: NEW_BRIEF_MARK,
    state,
    facts: null,
    piece: rebriefed === null ? null : pieceSays({ label: rebriefed.label }),
    title: rebriefed === null || rebriefed.title.trim() === '' ? null : rebriefed.title,
    body: rebriefed?.brief ?? null,
    bodyIsCut: false,
    wholeBrief: null,
    receipt,
    where: to === undefined ? null : workIsWith({ owner: to }, held),
    resources: [],
    inputsOn: null,
    inputsUntil: null,
    status: null,
  }
}

function takeOnCard(
  item: Pick<ToolItem, 'summary' | 'result'>,
  taken: OutgoingTakeOn | null,
  state: OutgoingState,
  receipt: string | null,
): OutgoingCardReading {
  const said = item.result?.ok === true ? tookOnSaid(item.result.summary) : null
  const label = taken?.label ?? said?.label ?? null
  const asked = taken === null ? argumentExcerpt(item.summary, 'title') : null
  const brief = taken === null ? argumentExcerpt(item.summary, 'brief') : null
  return {
    tool: 'take_on_work',
    joiner: state === 'taken-on' ? TOOK_ON_WORD : '',
    recipient: '',
    mark: '',
    state,
    facts: null,
    piece: label === null ? null : pieceSays({ label }),
    title: taken !== null ? taken.title : asked !== null && !asked.cut ? asked.text : null,
    body: taken?.brief ?? brief?.text ?? null,
    bodyIsCut: taken === null && brief?.cut === true,
    wholeBrief: null,
    receipt,
    where: null,
    resources: [],
    inputsOn: label,
    inputsUntil: null,
    status: taken?.status ?? null,
  }
}

/**
 * Reads take_on_work's receipt, current wording ('Took on W1.7 under W1 for the person.') or
 * older; null unless the label is a piece label.
 */
function tookOnSaid(summary: string): { label: string } | null {
  const current = /^Took on (\S+) under (\S+) for the person\./.exec(summary)
  const said = current ?? /^Took on (\S+?)(?:\.(?:$| )| · )/.exec(summary)
  const label = said?.[1]
  if (label === undefined || pieceNumbersOf(label) === null) return null
  return { label }
}

/**
 * Reads give_work's receipt by shape: 'Task W1.2 sent to dev …', or 'held for'; until 19 Nov 2026
 * 'W1.2 given to Ayo (dev); it went to Ayo straight away.'. Null otherwise, so the
 * card prints the receipt instead.
 */
function givenSaid(summary: string): { label: string; delivery: 'sent' | 'held' } | null {
  const now = /^Task (\S+) (sent to|held for) /.exec(summary)
  const said =
    now ??
    /^(\S+) given to .+? \([^()]+\); it (went to .+? straight away|is held until .+? is free)/.exec(
      summary,
    )
  if (said === null) return null
  const [, label, went] = said
  if (label === undefined || went === undefined) return null
  if (pieceNumbersOf(label) === null) return null
  return { label, delivery: /^(?:sent|went)/.test(went) ? 'sent' : 'held' }
}
