import { anAgents, type WordsPutTogether } from '../agents-words'
import type { Told } from '../message-records'
import type { SendRecipientState } from '../../../shared/tool-outcome'
import type {
  ProviderFailureReconciliationEvent,
  WorkRecoveryEvent,
  WorkReconciliationEvent,
} from '../../../shared/reconciliation-contracts'
import { type Provider, ProviderConnectionUnavailable } from '@brobot2/shared'
import { PROVIDER_NAME } from '../../../shared/runtime-ipc'
import {
  AStartThatDidNotHappen,
  describeUnavailable,
  unavailableContextOf,
  unavailableOf,
  type Unavailable,
} from '../session-unavailable'
import { ITS_SERVER_WAS_REMOVED } from '../host-connections'
import { goesWhenItsServerIsBack } from '../send-receipt'
import { type QueueOutcome } from '../../../shared/runtime-ipc'
import type {
  MessageSentEvent,
  ReplyUndeliveredEvent,
  UserDecisionEvent,
  QueuedMessageEvent,
  UnqueuedMessageEvent,
  RestoredFromTheArchiveEvent,
  TranscriptEvent,
  UserCommandEvent,
} from '../../../shared/conversation-events'
import type {
  QuestionAskedEvent,
  QuestionRecipientEndedEvent,
  QuestionEndedWithItsPieceEvent,
  RequestRoutedEvent,
} from '../../../shared/question-contracts'
import type {
  WorkTakenBackEvent,
  WorkRetitledEvent,
  WorkStatusSetEvent,
  WorkRebriefedEvent,
  WorkClosedEvent,
  WorkInterruptedEvent,
  WorkSentEvent,
} from '../../../shared/task-contracts'
import type { DocumentShownEvent } from '../../../shared/person-documents'
import { FolderNotThere } from '../../prepare-agent'
import { aWakeThatDidNotHappen } from '../agent-tools'
import type { RoutedRequest } from '../../../shared/question-contracts'
import { type AppNotice } from '../../../shared/app-notice'
import type { QueuedMessage } from '../queued-message'
import { type HostedSession } from './hosted-session'

/** Why held words are ended unsent once the piece they carried, or reached through, has ended. */
const ITS_PIECE_HAD_ENDED = {
  reason: 'abandoned',
  detail: 'the piece it carried had already ended',
} as const

/**
 * App notices that never start a turn of their own: each is recorded at once and rides the
 * conversation's next ordinary input (§8: who ended, stopped or compacted its work, and why).
 */
const NOTICES_FOR_ITS_NEXT_INPUT: ReadonlySet<AppNotice> = new Set<AppNotice>([
  'a-conversation-was-compacted',
  'a-queued-message-was-cancelled',
  'a-schedule-that-was-cancelled',
  'a-piece-closed',
  'a-piece-a-person-closed',
  'a-piece-taken-back',
  'a-piece-a-person-took-back',
  'a-piece-it-gave-closed',
  'a-piece-it-gave-a-person-closed',
  'a-piece-it-gave-taken-back',
  'a-piece-it-gave-a-person-took-back',
])

function isANoticeForItsNextInput(message: Pick<QueuedMessage, 'authorship'>): boolean {
  const notice = message.authorship.appNotice
  return notice !== undefined && NOTICES_FOR_ITS_NEXT_INPUT.has(notice)
}

/**
 * Whether held words drive a turn of their own. A notice for the next input does not, and neither
 * does a new brief: it waits in the mailbox and goes with the next ordinary input.
 */
function isRunnableHeldMessage(
  message: Pick<
    QueuedMessage,
    'authorship' | 'cancelBeforeSend' | 'rebrief' | 'retryAfterUsageRefusal'
  >,
): boolean {
  return (
    message.cancelBeforeSend === undefined &&
    message.retryAfterUsageRefusal === undefined &&
    !isANoticeForItsNextInput(message) &&
    message.rebrief !== true
  )
}

/** Whether anything held in its mailbox would drive a turn. */
function somethingRunnableIsHeld(session: Pick<HostedSession, 'mailbox'>): boolean {
  return session.mailbox.some(isRunnableHeldMessage)
}

/**
 * Whether a person's Stop and send words wait first, as the replacement ({@link QueuedMessage.alone}):
 * they go before a compaction an agent asked for, which runs once their turn has ended.
 */
function aReplacementGoesFirst(session: Pick<HostedSession, 'mailbox'>): boolean {
  return session.mailbox[0]?.alone === true
}

/** Notices of a cancellation, which wait for ordinary input. */
const CANCELLATIONS: ReadonlySet<AppNotice | undefined> = new Set<AppNotice>([
  'a-queued-message-was-cancelled',
  'a-schedule-that-was-cancelled',
])

/** A work-wait reminder can carry held notices that do not require ordinary input. */
function noticesThatRideThisInput(
  held: readonly QueuedMessage[],
  inputs: readonly Pick<QueuedMessage['authorship'], 'appNotice'>[],
): QueuedMessage[] {
  if (inputs.some((input) => input.appNotice === undefined)) return held.slice()
  if (!inputs.some((input) => input.appNotice === 'a-work-wait-needs-attention')) return []
  return held.filter((notice) => !CANCELLATIONS.has(notice.authorship.appNotice))
}

/** The requester recorded for compaction that a person asked for. */
const A_PERSON_ASKED = 'a-person'

/** The reason a notice says when its sender gave none. */
const NO_REASON_GIVEN = 'no reason given'

/** The reason slot of a notice: the reason given, or {@link NO_REASON_GIVEN}. */
function reasonSaid(reason: string | undefined): string {
  const given = aReasonGiven(reason)
  return given === null ? `Reason: ${NO_REASON_GIVEN}.` : `Reason: ${given}`
}

/** The same slot for `reader`, as another agent's words when `by` is one and gave a reason. */
function reasonOf(
  by: string | null,
  reader: string,
  reason: string | undefined,
): string | WordsPutTogether {
  const said = reasonSaid(reason)
  return by === null || by === reader || aReasonGiven(reason) === null ? said : anAgents(said)
}

/** A reason as given, or `null` for none or only blanks. */
function aReasonGiven(reason: string | undefined): string | null {
  const trimmed = reason?.trim()
  return trimmed === undefined || trimmed === '' ? null : trimmed
}

const ITS_PLACE_WAS_TAKEN =
  'The conversation that held it could never be reopened, and the one that took its place never held it.'

class ItsPlaceWasTaken extends Error {
  constructor(to: string, holder: string, label: string) {
    super(`${to} took the place of ${holder}, which holds ${label}`)
  }
}

function notTold(error: unknown): Told {
  let seen: unknown = error
  for (let depth = 0; depth < 8 && seen instanceof Error; depth += 1) {
    if (seen instanceof ItsPlaceWasTaken) {
      return { delivery: 'not-delivered', whyNotTold: ITS_PLACE_WAS_TAKEN }
    }
    seen = (seen as { cause?: unknown }).cause
  }
  return { delivery: 'not-delivered', whyNotTold: whyItWasNotDelivered(error) }
}

function deliveryOf(delivered: QueueOutcome | null): Told {
  return delivered === null
    ? { delivery: 'not-delivered', whyNotTold: ITS_PLACE_WAS_TAKEN }
    : { delivery: delivered.outcome === 'sent' ? 'sent' : 'held' }
}

/** No piece a conversation gave has stopped: what `WorkCardReads.whoOwesIt` leaves out by default. */
const NO_PIECE_STOPPED: ReadonlySet<string> = new Set()

interface OwedQuestion extends RoutedRequest {
  readonly piece: string | null
}

type OwedBy = (id: string) => readonly OwedQuestion[]

interface WhoOwesIt {
  /** A person's answer is waiting in it. */
  readonly needsYou: boolean
  /** The conversation a question it asked went to, as it stands now, or `null`. */
  readonly askedOf: string | null
  /** What to call {@link askedOf}, or `null`. */
  readonly waitingOnTheAnswerOf: string | null
  /** When it asked the question {@link askedOf} owes it, epoch ms, or `null`. */
  readonly waitingOnTheAnswerSince: number | null
  readonly workIsWith: readonly string[]
  readonly waitingOnTheWorkOf: readonly string[]
  /** When it gave out the oldest of that open work, epoch ms, or `null`. */
  readonly waitingOnTheWorkSince: number | null
  readonly owedTo: readonly string[]
  readonly owesAnAnswerTo: readonly string[]
  readonly owesAnAnswerSince: number | null
  readonly owedQuestions: readonly OwedQuestion[]
}

type IntoItsLedger =
  | DocumentShownEvent
  | Extract<TranscriptEvent, { type: 'error' }>
  | WorkReconciliationEvent
  | ProviderFailureReconciliationEvent
  | WorkRecoveryEvent
  | ReplyUndeliveredEvent
  | UserDecisionEvent
  | WorkTakenBackEvent
  | WorkRetitledEvent
  | WorkStatusSetEvent
  | WorkRebriefedEvent
  | WorkClosedEvent
  // A person's Stop in a conversation nothing here runs until its server is back.
  | UserCommandEvent
  | WorkInterruptedEvent
  | WorkSentEvent
  | MessageSentEvent
  | UnqueuedMessageEvent
  | QueuedMessageEvent
  | QuestionAskedEvent
  | RequestRoutedEvent
  | QuestionRecipientEndedEvent
  // A question passed up ends in the ledger that passed it up when its piece ends.
  | QuestionEndedWithItsPieceEvent
  // An agent's restore says so in each conversation it brought back, before any of them starts.
  | RestoredFromTheArchiveEvent

interface TheHeldMessagesCarrying {
  /** The running conversation holding the piece, or `null` when this app is not running it. */
  readonly session: HostedSession | null
  /** In its mailbox, where a turn's end sends them. */
  readonly inTheMailbox: readonly QueuedMessage[]
  /** What a stop in flight handed on to its next start. */
  readonly handedOn: readonly QueuedMessage[]
  /** For a conversation this app is not running: the ids of what waits for its next start. */
  readonly waiting: readonly string[]
}

class ItStoppedUnderTheDelivery extends Error {
  constructor() {
    super('the conversation stopped before these words were handed over')
  }
}

class AStartAfterItsWordsWereKept extends Error {
  constructor(
    readonly to: string,
    readonly messageId: string,
    readonly failed: unknown,
  ) {
    super(failed instanceof Error ? failed.message : String(failed))
  }
}

class ItEndedBeforeItsNewBrief extends Error {
  constructor() {
    super('the piece had ended before its new brief reached the conversation holding it')
  }
}

type WhatAGiverHolds = Pick<HostedSession, 'mailbox' | 'handingOver'>

type AnswerDelivery = { readonly to: string; readonly taskLabel: string | null } & (
  | { readonly kind: 'sent' }
  | { readonly kind: 'held'; readonly queueId: string }
  | Extract<SendRecipientState, { kind: 'cannot-run' }>
)

type WhereAReplyWent = { readonly to: string } & (
  | { readonly delivered: 'sent'; readonly why: null }
  | { readonly delivered: 'held'; readonly why: null; readonly queueId?: string }
  | {
      readonly delivered: 'kept' | 'not-delivered'
      readonly why: string
      readonly state: Extract<SendRecipientState, { kind: 'cannot-run' }>
    }
)

type WhereHeldWordsWait = 'its-mailbox' | 'its-ledger' | 'nowhere'

const REFUSALS_IN_THIS_APPS_OWN_WORDS: ReadonlySet<Unavailable> = new Set<Unavailable>([
  'its-session-is-gone',
  'shutting-down',
  'cancelled',
  'lost-its-place',
  'took-too-long',
  'still-closing',
  'not-confirmed-stopped',
])

function whyItWasNotDelivered(error: unknown): string {
  const cause = error instanceof AStartThatDidNotHappen ? error.cause : error
  const reason = unavailableOf(cause)
  if (reason !== null) {
    return describeUnavailable(reason, { ...unavailableContextOf(cause), reopening: true })
  }
  if (cause instanceof FolderNotThere) {
    return 'This conversation did not start: its folder isn’t on the server.'
  }
  if (cause instanceof ProviderConnectionUnavailable && cause.message === ITS_SERVER_WAS_REMOVED) {
    return `This conversation did not start. ${ITS_SERVER_WAS_REMOVED}`
  }
  const unwoken = aWakeThatDidNotHappen(cause)
  if (unwoken?.rail === 'that-server-cannot-be-reached') {
    const said = unwoken.linkSaid === undefined ? '' : ` Its link said: “${unwoken.linkSaid}”`
    return `This conversation did not start: its server cannot be reached just now.${said}`
  }
  if (unwoken?.rail === 'that-conversation-could-not-be-woken-just-now') {
    return describeUnavailable('machine-ran-short', { reopening: true, shortage: unwoken.because })
  }
  if (unwoken?.what === 'program') {
    return 'This conversation did not start: this machine could not run its provider’s program — it may be missing or not runnable.'
  }
  if (unwoken?.what === 'folder') {
    return 'This conversation did not start: BroCrew could not make or write a folder it needs.'
  }
  if (unwoken?.what === 'no-sign-in-to-copy') {
    const name = unwoken.provider === undefined ? 'provider' : PROVIDER_NAME[unwoken.provider]
    return `This conversation did not start: there is no ${name} sign-in for that agent to start on.`
  }
  if (unwoken?.what === 'gone-folder') {
    return 'This conversation did not start: the folder it ran in is no longer there.'
  }
  if (unwoken?.what === 'provider-refused') {
    return `This conversation did not start: ${unwoken.ourReason ?? 'its provider refused to start it.'}`
  }
  if (unwoken?.provider !== undefined && unwoken.what === 'sign-in') {
    return `This conversation did not start: its ${PROVIDER_NAME[unwoken.provider]} sign-in could not be used.`
  }
  if (unwoken?.provider !== undefined && unwoken.what === 'settings') {
    return `This conversation did not start: the ${PROVIDER_NAME[unwoken.provider]} settings in its profile could not be used.`
  }
  if (unwoken?.rail === 'that-conversation-could-not-be-resumed') {
    return 'This conversation did not start: its provider could not bring it back — it may need signing in again, or may no longer have it.'
  }
  let seen: unknown = cause
  for (let depth = 0; depth < 8 && seen instanceof Error; depth += 1) {
    const refused = unavailableOf(seen)
    if (refused !== null) {
      if (!REFUSALS_IN_THIS_APPS_OWN_WORDS.has(refused)) break
      return describeUnavailable(refused, { ...unavailableContextOf(seen), reopening: true })
    }
    seen = (seen as { cause?: unknown }).cause
  }
  return 'This conversation could not be reached just now, for a reason BroCrew records only in its log.'
}

const ITS_RECORD_WOULD_NOT_TAKE_IT = 'BroCrew could not write it into that conversation’s record.'

function anAnswerKeptForItsServer(asker: string): string {
  return `The answer is recorded for ${asker}, but it could not start: its server cannot be reached just now. ${goesWhenItsServerIsBack('it')}`
}

function anAnswerKeptForItsStart(asker: string, why: string): string {
  return `The answer is recorded and kept for ${asker}: it goes to that conversation first when it next starts, or later if its provider’s usage limit holds then. It could not be started now — ${why}`
}

function aQuestionKey(askedBy: string, requestId: string): string {
  return `${askedBy}\u0000${requestId}`
}

interface Startable {
  readonly id: string
  readonly ownerId: null
  readonly commandedBy: string | null
  readonly parent: string | null
  readonly profileId: string | null
  readonly provider: Provider
}

type HowItWasTakenBack =
  { readonly reason: 'cancelled' } | { readonly reason: 'retracted'; readonly detail: string }

export {
  A_PERSON_ASKED,
  anAnswerKeptForItsServer,
  anAnswerKeptForItsStart,
  type AnswerDelivery,
  aQuestionKey,
  aReplacementGoesFirst,
  aReasonGiven,
  AStartAfterItsWordsWereKept,
  deliveryOf,
  type HowItWasTakenBack,
  type IntoItsLedger,
  isANoticeForItsNextInput,
  isRunnableHeldMessage,
  ItEndedBeforeItsNewBrief,
  ITS_PIECE_HAD_ENDED,
  ITS_RECORD_WOULD_NOT_TAKE_IT,
  ItsPlaceWasTaken,
  ItStoppedUnderTheDelivery,
  NO_PIECE_STOPPED,
  NO_REASON_GIVEN,
  noticesThatRideThisInput,
  notTold,
  type OwedBy,
  type OwedQuestion,
  reasonOf,
  reasonSaid,
  somethingRunnableIsHeld,
  type Startable,
  type TheHeldMessagesCarrying,
  type WhatAGiverHolds,
  type WhereAReplyWent,
  type WhereHeldWordsWait,
  type WhoOwesIt,
  whyItWasNotDelivered,
}
