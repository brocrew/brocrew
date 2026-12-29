import type { SendReceipt } from '../../shared/tool-outcome'
import { workStateWord } from '../../shared/work-state-words'
import type { SendOverflow } from './send-overflow'
import { anAgents, putTogether, type WordsPutTogether } from './agents-words'
import type {
  PieceRow,
  StoppedOnALogin,
  TaskOutcome,
  TaskStallCause,
  TaskState,
  WorkReport,
} from '../../shared/task-contracts'
import type { RequestState } from '../../shared/question-contracts'
import { DEFAULT_IDENTITY_PROVIDER, providerDescriptor } from '@brobot2/shared'
import { TASK_IS_OPEN, A_PERSON_MUST_ACT_SENTENCE } from '../../shared/work-report-contracts'
import { aRestartStalledIt, undrivenSentence } from '../../shared/stalled-work'
import type { ResourceRefusal } from '../resources/resources'
import type { RailPermanence } from '../../shared/refusals'
import type { RefusalRemedy } from '../../shared/refusals'
import {
  ASKED_TO_STOP,
  askedByClause,
  YOU_ASKED_IT_TO_STOP,
  type WhoStoppedIt,
} from '../../shared/how-work-stopped'
import {
  exchangePreviewLines,
  type AConversation,
  type Exchange,
  type WhoSentIt,
} from '../../shared/last-exchange'
import { pieceLine } from '../../shared/piece-called'
import { clockTime, clockTimeFrom } from '../../shared/clock'
import { PROVIDER_NAME } from '../../shared/runtime-ipc'

/**
 * The caller resolves `piece` only among its own pieces (RuntimeHost.replyToParent), so a
 * name that names nothing and another conversation's piece get the same refusal. There is
 * deliberately no separate not-your-piece rail, so a caller cannot probe which work exists.
 */
export const REPLY_RAILS = [
  /**
   * Covers a name that names nothing and a piece this conversation does not hold.
   * Permanent because labels are minted by this app.
   */
  'no-piece-by-that-name',
  /**
   * The name is the caller's own root, which never ends; the person is answered in the
   * conversation itself.
   */
  'a-person-gave-that-piece',
  /**
   * Fires for any ended state (answered, withdrawn, closed), never for an open one such as
   * `stalled`. Permanent because an outcome that was already read must not change.
   */
  'piece-already-ended',
  'result-document-not-returned',
] as const

export type ReplyRail = (typeof REPLY_RAILS)[number]

/** One table, so `permanence` and `retryable` cannot disagree. */
const PERMANENCE: Readonly<Record<ReplyRail, RailPermanence>> = {
  'no-piece-by-that-name': 'permanent',
  'a-person-gave-that-piece': 'permanent',
  'piece-already-ended': 'permanent',
  'result-document-not-returned': 'permanent',
}

export function replyPermanenceOf(rail: ReplyRail): RailPermanence {
  return PERMANENCE[rail]
}

const REMEDY: Readonly<Record<ReplyRail, RefusalRemedy | null>> = {
  'no-piece-by-that-name': null,
  'a-person-gave-that-piece': null,
  'piece-already-ended': null,
  'result-document-not-returned': null,
}

export function replyRemedyOf(rail: ReplyRail): RefusalRemedy | null {
  return REMEDY[rail]
}

/**
 * Carries no conversation id, so a refusal never hands the caller its giver's address.
 * `called` is a display name.
 */
export interface ReplyRefusalDetail {
  /** The rejected main-document spelling, for the caller's answer only. */
  path?: string
  /** Whether the main document was absent from the list or had another resolved form. */
  resultDocumentProblem?: 'not-listed' | 'not-document'
  /** The piece this call named, as it named it — echoed back so a model can match refusal to request. */
  piece?: string
  /** The piece's label, present only where the caller holds the piece it named. */
  label?: string
  /** Set only on `piece-already-ended`: answered, withdrawn or closed. */
  state?: PieceRow['state']
  /** When it ended (epoch ms), on `piece-already-ended`. */
  at?: number
  /**
   * The ender's display name from `whatToCall`. Set only when the ending row names someone
   * other than the piece's owner.
   */
  called?: string
}

export interface ReplyRefusal {
  readonly rail: ReplyRail
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string
  readonly remedy: RefusalRemedy | null
  readonly detail: ReplyRefusalDetail
}

const REPLY_SENTENCES: Readonly<Record<ReplyRail, string>> = {
  'result-document-not-returned':
    'The main result document must be a Markdown file or page listed in resources. Nothing was recorded.',
  'no-piece-by-that-name':
    'you hold no open piece by that name, so nothing was recorded. list_tasks names the pieces you hold, by label, and only one it names can be replied to; sending that name again will never succeed.',
  'a-person-gave-that-piece':
    'that is this conversation’s own work — its root, which never ends — so there is nothing to reply about and nothing was recorded: answer the person here, in your own words. Work you took on with take_on_work is finished with reply_to_parent naming its piece.',
  'piece-already-ended':
    'stop work on that piece; no further reply is owed. It has ended, so nothing was recorded or changed. The detail says how it ended; retrying this piece cannot work.',
}

/**
 * The name follows 'by' and is not capitalised: it may be a lower-case category or a slug.
 * With no name, the ending is said without an actor.
 */
function endedPieceSentence(detail: ReplyRefusalDetail): string {
  const by = detail.called === undefined ? '' : ` by ${detail.called}`
  const at = detail.at === undefined ? '' : ` at ${clockTime(detail.at)}`
  switch (detail.state) {
    case 'answered':
      return `stop work on that piece; no further reply is owed. You already replied${at}, so nothing was recorded or changed.`
    case 'withdrawn':
      return `stop work on that piece; no further reply is owed. It was taken back${by}${at}, so nothing was recorded or changed.`
    case 'closed':
      return `stop work on that piece; no further reply is owed. It was closed${by}${at}, so nothing was recorded or changed.`
    default:
      return REPLY_SENTENCES['piece-already-ended']
  }
}

export function refuseReply(rail: ReplyRail, detail: ReplyRefusalDetail = {}): ReplyRefusal {
  const permanence = replyPermanenceOf(rail)
  return {
    rail,
    permanence,
    retryable: permanence === 'while-this-holds',
    reason: rail === 'piece-already-ended' ? endedPieceSentence(detail) : REPLY_SENTENCES[rail],
    remedy: replyRemedyOf(rail),
    detail,
  }
}

/**
 * `piece` is undefined unless the caller holds the named piece. `root` is true when the name
 * is the caller's own root, which the fold never returns as a piece.
 */
export function admitReply(
  /** The piece as the call named it — a label or an id — echoed on every refusal. */
  named: string,
  piece: PieceRow | undefined,
  root: boolean,
  /**
   * Passed in because this module has no store; called only for an ended piece whose ender is
   * not its owner.
   */
  whatToCall: WhatToCallAConversation,
): ReplyRefusal | null {
  if (piece === undefined) {
    return refuseReply(root ? 'a-person-gave-that-piece' : 'no-piece-by-that-name', {
      piece: named,
    })
  }
  // The fold's own table of open states, so this rail cannot disagree with it about endings.
  if (!TASK_IS_OPEN[piece.state]) {
    return refuseReply('piece-already-ended', {
      piece: named,
      label: piece.label,
      state: piece.state,
      // An ending by the owner is the caller's own reply, so the owner is not named back to itself.
      ...(piece.endedAt === null ? {} : { at: piece.endedAt }),
      ...(piece.endedBy === null || piece.endedBy === piece.owner
        ? {}
        : { called: whatToCall(piece.endedBy) }),
    })
  }
  return null
}

/** `work_replied` is recorded before delivery is decided, so none of these is a failed reply. */
export const REPLY_DELIVERIES = [
  'sent',
  /** Queued for the giver, or the conversation in its place, to receive when it can. */
  'held',
  /** Kept in the receiving conversation's ledger for its next start. */
  'kept',
  /** Nothing holds the words: they could not be composed, or the record would not take them. */
  'not-delivered',
] as const

export type ReplyDelivery = (typeof REPLY_DELIVERIES)[number]

/**
 * Keyed by every delivery, so a new answer must say whether it landed. deliverReply records
 * `reply_undelivered` for any that did not.
 */
export const REPLY_LANDED: Readonly<Record<ReplyDelivery, boolean>> = {
  sent: true,
  held: true,
  'not-delivered': false,
  kept: true,
}

/**
 * `refusal` may instead be the resource store's refusal, when a handed-in file could not be
 * kept.
 */
export type ReplyOutcome =
  | {
      readonly ok: true
      readonly piece: string
      readonly label: string
      /** The `work_resource` ids kept with the reply. */
      readonly resources: readonly string[]
      readonly resultDocument?: string
      readonly overflow?: SendOverflow
      /** A person gave the piece, so there was no conversation to deliver to. */
      readonly delivered: null
    }
  | ({
      readonly ok: true
      readonly piece: string
      readonly label: string
      /** The `work_resource` ids kept with the reply. */
      readonly resources: readonly string[]
      readonly resultDocument?: string
      readonly overflow?: SendOverflow
      /** The name of the conversation the words went to: the giver or the one in its place. */
      readonly giver: string
      readonly receipt?: SendReceipt
      /** True when the words went to a conversation other than the one that gave the piece. */
      readonly tookItsPlace: boolean
    } & (
      | {
          readonly delivered: 'sent'
          readonly why?: undefined
        }
      | {
          readonly delivered: 'held'
          /**
           * Why it waits beyond the giver's turn, when it does (RuntimeHost.whyWhatIsHeldWaits).
           */
          readonly why?: string
        }
      | {
          readonly delivered: 'kept' | 'not-delivered'
          readonly why: string
        }
    ))
  | { readonly ok: false; readonly refusal: ReplyRefusal | ResourceRefusal }

/** The one spelling sentences use for a resource: its id and file name. */
export function resourcesNamed(
  resources: readonly { readonly resource: string; readonly name: string }[],
): string {
  return resources.map((one) => `${one.resource} (${one.name})`).join(', ')
}

export const READ_ONE_WITH_READ_DOCUMENT = 'Read one with read_document.'

export function resourcesSaid(
  lead: string,
  resources: readonly { readonly resource: string; readonly name: string }[],
): string {
  return `${lead}: ${resourcesNamed(resources)}. ${READ_ONE_WITH_READ_DOCUMENT}`
}

/**
 * Arrives as an ordinary turn, so the first line names the piece and who answered.
 * needsUserAction is reported as the agent's claim.
 */
export function replyText(
  piece: Pick<PieceRow, 'label' | 'title'>,
  /** What the holder is called (RuntimeHost.whatToCallTheConversation). */
  holder: string,
  reply: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
  resources: readonly { readonly resource: string; readonly name: string }[],
  /** A newer brief from the giver had not reached the holder when it answered. */
  aNewBriefWaited: boolean,
): WordsPutTogether {
  const lines: (string | WordsPutTogether)[] = [
    `${pieceLine(piece.label, piece.title)} was answered by ${holder}: ${reply.outcome}.`,
    ...(aNewBriefWaited
      ? [
          `This answers the brief before your new one, which had not reached ${holder} when it answered.`,
        ]
      : []),
    anAgents(reply.summary),
  ]
  if (resources.length > 0) lines.push(resourcesSaid('Its resources', resources))
  if (reply.needsUserAction) {
    lines.push(`That agent said ${A_PERSON_MUST_ACT_SENTENCE}.`)
  }
  return putTogether(lines, '\n\n')
}

/**
 * `state` is set, not read: `piece` is the row from before this reply. `needsUserAction`
 * and `resources` are left out rather than set false or empty.
 */
export function workAnswered(
  piece: Pick<PieceRow, 'piece' | 'label' | 'owner'>,
  reply: { outcome: TaskOutcome; needsUserAction: boolean },
  resources: readonly string[],
): WorkReport {
  return {
    piece: piece.piece,
    label: piece.label,
    owner: piece.owner,
    state: 'answered',
    outcome: reply.outcome,
    ...(resources.length === 0 ? {} : { resources }),
    ...(reply.needsUserAction ? { needsUserAction: true as const } : {}),
  }
}

/** Nothing has replied, so there is no outcome, needsUserAction or resources. */
export function workUndriven(
  piece: Pick<PieceRow, 'piece' | 'label' | 'owner'>,
  cause: TaskStallCause,
): WorkReport {
  return {
    piece: piece.piece,
    label: piece.label,
    owner: piece.owner,
    state: 'stalled',
    stalledBecause: cause,
  }
}

/**
 * The host's naming, passed in because this module has no store (RuntimeHost.nameByItsWork,
 * nameByItsWorkUnder or whatToCallTheConversation).
 */
export type WhatToCallAConversation = (conversation: string) => string

/** An ask to stop, with the asker named rather than given by id. */
export interface TheAskNamed {
  readonly by: WhoStoppedIt
  /** The asker's name; null when the row records no asker or the asker is the reader. */
  readonly called: string | null
  /** The asker is the conversation this sentence is for; said as YOU_ASKED_IT_TO_STOP. */
  readonly byTheReader: boolean
}

/** Only an agent's ask with a recorded asker can match the reader. */
export function theAskNamed(
  ask: PieceRow['stalledBy'],
  whatToCall: WhatToCallAConversation,
  reader: string,
): TheAskNamed | null {
  if (ask === null) return null
  if (ask.by === 'an-agent' && ask.asker !== null && ask.asker === reader) {
    return { by: ask.by, called: null, byTheReader: true }
  }
  return {
    by: ask.by,
    called: ask.asker === null ? null : whatToCall(ask.asker),
    byTheReader: false,
  }
}

/** A category, used when no name can be found, so the fallback is never an id. */
export const AN_AGENT_THIS_APP_CANNOT_NAME = 'an agent this app cannot name'

const undrivenNotice = (
  cause: TaskStallCause,
  by: TheAskNamed | null,
  limit: TheLimitSaid | undefined,
  login: StoppedOnALogin | undefined,
  worksAgain: boolean,
): string => `${theStallAndItsAsk(cause, by, limit, login, worksAgain)}.`

function theLoginSentence(login: StoppedOnALogin, worksAgain: boolean): string {
  // Older records without a provider retain the original login wording.
  const descriptor = providerDescriptor(login.provider ?? DEFAULT_IDENTITY_PROVIDER)
  const words = descriptor.words.loginRefusal
  // A server connection signs in on its server, so this computer's login has nothing to do with it.
  const onTheServer =
    login.server === undefined
      ? null
      : `its turn failed because ${descriptor.displayName} isn’t signed in on the server ${login.server}, so a person needs to sign in to ${descriptor.displayName} there; its connection in Providers shows the command`
  const refused =
    login.onAKey === true
      ? words.key
      : (onTheServer ?? (login.reopened ? words.signInAfterReopen : words.signIn))
  if (login.reopened) {
    return worksAgain
      ? `${refused}; its conversation has been reopened since and is working again, though nothing from that turn was sent again`
      : `${refused}; its conversation has been reopened since, and nothing from that turn was sent again`
  }
  return `${refused}${onTheServer === null ? words.notReopened : ''}`
}

interface TheLimitSaid {
  readonly provider: string
  readonly resetsAt: number | null
  /** Whether the provider named the limit it reached. */
  readonly named: boolean
  readonly now: number
}

function theLimitSentence(limit: TheLimitSaid): string {
  // A refusal that names no limit and no reset is nothing this app can time: the provider's plan or
  // its usage refused the turn, and only its own words say which.
  if (!limit.named && limit.resetsAt === null) {
    return `its turn ended because ${limit.provider} refused it on its plan or usage; ${limit.provider}’s own words are in that conversation`
  }
  const resets =
    limit.resetsAt === null ? '' : `; it resets at ${clockTimeFrom(limit.resetsAt, limit.now)}`
  return `its turn ended because ${limit.provider}’s usage limit was reached${resets}`
}

/** `now` comes from the record, not the clock. */
export function theLimitItStoppedOn(
  piece: Partial<Pick<PieceRow, 'stalledAt' | 'stoppedOnALimit'>>,
): TheLimitSaid | undefined {
  const limit = piece.stoppedOnALimit
  if (limit === undefined) return undefined
  const resetsAt = limit.resetsAt ?? null
  return {
    provider: PROVIDER_NAME[limit.provider],
    resetsAt,
    named: limit.window !== undefined,
    now: piece.stalledAt ?? resetsAt ?? 0,
  }
}

/**
 * No final full stop, so each caller frames it. Except on `turn_interrupted` the asker did
 * not end the turn, so the ask is said as an ask.
 */
export function theStallAndItsAsk(
  cause: TaskStallCause,
  by: TheAskNamed | null,
  limit?: TheLimitSaid,
  login?: StoppedOnALogin,
  worksAgain = false,
): string {
  const stall =
    cause === 'provider_limited' && limit !== undefined
      ? theLimitSentence(limit)
      : cause === 'login_refused' && login !== undefined
        ? theLoginSentence(login, worksAgain)
        : undrivenSentence(cause)
  if (by?.byTheReader === true) return `${stall}; ${YOU_ASKED_IT_TO_STOP}`
  const ask = by === null ? null : { by: by.by, asker: by.called }
  return by !== null && cause !== 'turn_interrupted'
    ? `${stall}; it had been ${ASKED_TO_STOP}${askedByClause(ask)}`
    : `${stall}${askedByClause(ask)}`
}

/**
 * Pushed to the giver as a turn, so it learns of the stall without polling. It reports what
 * was observed, not a verdict.
 */
export function undrivenWorkText(
  /** Picks no conversation id, so the piece adds none to the text. */
  piece: Pick<PieceRow, 'label' | 'title' | 'questionLostAtRestart'> &
    Partial<
      Pick<
        PieceRow,
        | 'stalledAt'
        | 'stoppedInTheBackground'
        | 'stoppedOnALimit'
        | 'stoppedOnALogin'
        | 'messageId'
        | 'briefHandedOver'
      >
    >,
  cause: TaskStallCause,
  /** Read by the caller; this module has no store. */
  exchange: Exchange,
  /** The holder's name (RuntimeHost.whatToCallTheConversation), resolved by the caller. */
  holder: string,
  /** The ask with its asker named, or null when nobody asked. */
  askedToStop: TheAskNamed | null,
  /** Names the conversation that sent the child its last message. */
  nameOf: (who: AConversation) => string,
  /**
   * Whether this reader may read_transcript the child, so the notice names no tool it would
   * be refused.
   */
  mayReadIt: boolean,
  endedByTheRestart: boolean,
  /** What the holder still runs in the background (RuntimeHost.whatStillRunsIn). */
  stillRunning: readonly string[],
  /** What the last turn's stop ended; said only on `turn_interrupted`. */
  endedByTheStop: readonly string[],
  /** Whether the holder runs a turn again, or is about to. */
  worksAgain = false,
  /** Whether the conversation reading this is that one, so its own words are not another agent's. */
  itIsTheReader: (conversation: string) => boolean = () => false,
): WordsPutTogether {
  const limit = cause === 'provider_limited' ? theLimitItStoppedOn(piece) : undefined
  const login = cause === 'login_refused' ? piece.stoppedOnALogin : undefined
  const said = undrivenNotice(cause, askedToStop, limit, login, worksAgain)
  // On provider_limited the limit sentence says what happened, so there is no state word.
  const stateWord = workStateWord('stalled', cause)
  const notWorkedOn =
    cause === 'provider_limited'
      ? ''
      : cause === 'turn_ended'
        ? ` has ${stateWord}`
        : ` is ${stateWord}`
  const task = pieceLine(piece.label, piece.title)
  const firstBriefHeld =
    cause === 'app_restarted' && piece.messageId != null && piece.briefHandedOver !== true
  const lines: (string | WordsPutTogether)[] = [
    firstBriefHeld
      ? `${task} is held after the restart. Send ${holder} a message to start it.`
      : `${task} with ${holder}${notWorkedOn}: ${said}`,
  ]
  // A message sent meanwhile waits for the reset (RuntimeHost.itWaitsForItsLimit).
  if (limit !== undefined && limit.resetsAt !== null) {
    lines.push(`A message to ${holder} waits until then.`)
  }
  const stopped = whatStoppedWithIt(piece, cause, endedByTheRestart)
  if (stopped !== null) lines.push(stopped)
  if (cause === 'turn_interrupted' && endedByTheStop.length > 0) {
    lines.push(`The stop ended ${theStoppedWork(endedByTheStop)}.`)
  }
  if (stillRunning.length > 0) {
    lines.push(`${holder} still has ${theStoppedWork(stillRunning)} running in the background.`)
  }
  if (piece.questionLostAtRestart) {
    lines.push('A question that conversation had asked was still unanswered when the app stopped.')
  }
  // The child's last words go after the observed facts and before this app's instruction, for
  // every cause.
  const quoted = (words: string, from: WhoSentIt | null) => {
    const agent = from?.is === 'this-app' ? from.carrying : from?.is === 'an-agent' ? from : null
    return from === null || (agent !== null && !itIsTheReader(agent.conversation))
      ? anAgents(words)
      : words
  }
  lines.push(...exchangePreviewLines(holder, exchange, nameOf, quoted))
  if (mayReadIt) {
    lines.push(`To read more of that conversation, call read_transcript with agent ${piece.label}.`)
  }
  lines.push(`It has not been answered. Read its record with list_tasks, naming ${piece.label}.`)
  return putTogether(lines, '\n\n')
}

/** How many of the stopped things a sentence names before it counts the rest. */
const STOPPED_NAMED = 3
/** How long one named thing may run before it is cut. */
const STOPPED_NAME_MAX = 120

/** What stopped, quoted and counted: “a”, “b”, “c” and 2 more. */
export function theStoppedWork(stopped: readonly string[]): string {
  const quoted = stopped.slice(0, STOPPED_NAMED).map((one) => {
    const cut = one.length > STOPPED_NAME_MAX ? `${one.slice(0, STOPPED_NAME_MAX - 1)}…` : one
    return `“${cut}”`
  })
  const more = stopped.length - quoted.length
  if (more > 0) return `${quoted.join(', ')} and ${String(more)} more`
  if (quoted.length <= 1) return quoted.join('')
  return `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1] ?? ''}`
}

/**
 * The line naming background work a `background_stopped` or `app_restarted` stall stopped;
 * else null.
 */
export function whatStoppedWithIt(
  piece: Partial<Pick<PieceRow, 'stalledAt' | 'stoppedInTheBackground'>>,
  cause: TaskStallCause,
  endedByTheRestart: boolean,
): string | null {
  const stopped = piece.stoppedInTheBackground ?? []
  if (stopped.length === 0) return null
  if (cause !== 'background_stopped' && !aRestartStalledIt(cause)) return null
  const named = theStoppedWork(stopped)
  // The stall's own moment, not the current time.
  const time =
    piece.stalledAt === null || piece.stalledAt === undefined ? null : clockTime(piece.stalledAt)
  // `background_stopped`'s own sentence already says it waited on background work that stopped;
  // this line names that work, and what stopped it.
  if (cause === 'background_stopped') {
    if (endedByTheRestart) {
      return time === null
        ? `That was ${named}, which the app’s restart stopped.`
        : `That was ${named}, which the app’s restart at ${time} stopped.`
    }
    return time === null
      ? `That was ${named}.`
      : `That was ${named}; its conversation ended at ${time}.`
  }
  // `app_restarted` is written as the app starts again, so its moment is the start.
  return time === null
    ? `It was waiting on ${named}, which did not survive the app’s restart.`
    : `It was waiting on ${named}, which did not survive the app’s restart (it started again at ${time}).`
}

/**
 * Later facts that make a notice the giver has not read false
 * (RuntimeHost.takeBackWhatALaterFactMadeFalse).
 */
export type WhatMadeItFalse =
  | 'asked-about-it'
  | 'rebriefed'
  | 'taken-back-by-person'
  | Extract<TaskState, 'withdrawn' | 'answered' | 'closed'>

/** 'This conversation' is the giver, in whose transcript the row appears. */
const WHAT_MADE_IT_FALSE: Readonly<Record<WhatMadeItFalse, (holder: string) => string>> = {
  'asked-about-it': (holder) => `this conversation asked ${holder} about that work`,
  rebriefed: (holder) => `this conversation gave ${holder} a new brief for that work`,
  withdrawn: () => 'this conversation withdrew that work',
  answered: (holder) => `${holder} answered that work`,
  closed: () => 'this conversation closed that work',
  'taken-back-by-person': () => 'the person took that work back',
}

export function aNoticeALaterFactRetracted(fact: WhatMadeItFalse, holder: string): string {
  return `${TAKEN_BACK_UNREAD}: ${WHAT_MADE_IT_FALSE[fact](holder)}`
}

const TAKEN_BACK_UNREAD = 'taken back by this app before it was read, because it was no longer true'

/** The row appears in the transcript of the conversation asked, so each names the asker. */
const WHY_A_QUESTION_NO_LONGER_WAITS: Readonly<
  Record<Exclude<RequestState, 'open'>, (asker: string) => string>
> = {
  answered: (asker) => `${asker}'s question had already been answered`,
  rejected: (asker) => `${asker}'s question had already been declined`,
  decided: (asker) => `${asker}'s request had already been settled`,
  withdrawn: (asker) => `${asker}'s question had been withdrawn`,
  abandoned: (asker) => `${asker} stopped, and its question went with it`,
  stranded: (asker) => `${asker}'s question was lost when this app stopped`,
  interrupted: (asker) => `${asker}'s question ended when its work was stopped`,
  'work-withdrawn': (asker) => `${asker}'s question was about work that had been taken back`,
  'work-closed': (asker) => `${asker}'s question was about work that had been closed`,
  'work-replied': (asker) => `${asker}'s question was about work that had been handed back`,
  'recipient-ended': (asker) => `this conversation stopped before it answered ${asker}'s question`,
  'forwarding-retired': (asker) => `${asker}'s question was passed up, and forwarding was retired`,
}

export function aQuestionNoticeALaterFactRetracted(
  ended: Exclude<RequestState, 'open'>,
  asker: string,
): string {
  return `${TAKEN_BACK_UNREAD}: ${WHY_A_QUESTION_NO_LONGER_WAITS[ended](asker)}`
}

/**
 * Tells the owner the piece label it must quote. It names no giver: a reply's destination
 * comes from the piece.
 */
export function messageNamingThePiece(
  text: string,
  /** Null when the words deliver no piece. */
  piece: {
    readonly label: string
    readonly definitionOfDone?: string
    readonly inputs: readonly { readonly resource: string; readonly name: string }[]
    /** The folder this piece grants its holder, if any. */
    readonly grant?: string
    readonly outputFolder?: string
  } | null,
  /** The condition's line as the receiver reads it. */
  conditionRead: (condition: string) => string = (condition) => condition,
): string {
  if (piece === null) return text
  const { label } = piece
  // Names ask_question beside reply_to_parent so the owner knows it can keep the work. It
  // names who_answers, which the call needs, and does not say wait: ask_question returns
  // once the question is routed.
  const inputs = piece.inputs.length === 0 ? '' : `${resourcesSaid('Its inputs', piece.inputs)} `
  const grant =
    piece.grant === undefined
      ? ''
      : `While it is open you may also work in ${piece.grant}: your working folder is unchanged, so write paths there in full. `
  const output =
    piece.outputFolder === undefined ? '' : `Put this piece's output in ${piece.outputFolder}. `
  const line =
    `This is piece ${label}. ${inputs}${grant}${output}Finish it by calling reply_to_parent with piece ${label}. ` +
    `If you need a decision before you can finish it, call ask_question with piece ${label} and ` +
    `who_answers — that keeps the work yours, where reply_to_parent hands it back.`
  const condition =
    piece.definitionOfDone === undefined
      ? ''
      : `${conditionRead(`Done when: ${piece.definitionOfDone}`)}\n\n`
  return text.trim() === '' ? `${condition}${line}` : `${text}\n\n${condition}${line}`
}
