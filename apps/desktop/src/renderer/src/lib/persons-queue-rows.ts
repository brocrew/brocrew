import type { QueueQuestionContext, QueueQuestionHop } from './question-queue-contracts'
import type { PersonsCovers } from './lists-behind'
import type { PersonsDecision, WorkInHand } from '../../../shared/question-contracts'
import type { AttentionDecision, AttentionLimit, AttentionRequest } from './attention'
import type { AppQuestion, QuestionWords } from './question-card'

/**
 * What a hop shows about a participant. A hop carries no cause for an open request,
 * so the word is "has not answered", not "could not answer".
 */
export type PersonsQueueDid =
  /** It raised the request. */
  | 'asked'
  /** An open request is routed to it. The walk records only silence, so no refusal is claimed. */
  | 'has-not-answered'

/**
 * One hop as this surface draws it: a name, what that participant did, and whether the answer owed
 * here is the person's.
 */
export interface PersonsQueueHop extends QueueQuestionHop {
  /** Null exactly when `you` is true, the person the chain ends at. */
  readonly did: PersonsQueueDid | null
}

/** Which population a row came from, which decides who may settle it. */
export type PersonsQueueKind =
  /** A question a person has to answer, from `questionsForAPerson`. */
  | 'a-question'
  /** A request that never travelled: only a person may settle it — `decisionsForAPerson`. */
  | 'a-decision'

/** One thing a person now owes an answer or a decision to. */
export interface PersonsQueueRow extends QueueQuestionContext {
  readonly recordedRequestType?: PersonsDecision['recordedRequestType']
  readonly liveCard?: AttentionRequest['card']
  readonly cardProvider?: AttentionRequest['provider']
  /** Read this rather than inferring the kind from the chain, which two kinds can share. */
  readonly kind: PersonsQueueKind
  /** `sessionId:requestId`, the same key attention.ts uses, to look up the live request. */
  readonly key: string
  /** The asker's conversation, where the card is, not the parent's. */
  readonly sessionId: string
  /** Asker first. */
  readonly chain: readonly PersonsQueueHop[]
  /**
   * Built in the main process (PersonsDecision.says), because the map lives in
   * @brobot2/runtime. Null on a question.
   */
  readonly says: string | null
  /** Whether this window is running the asker's conversation. */
  readonly held: boolean
  readonly action: string
  /** Whether this window's live attention queue (world.answerable) has this request. */
  readonly alsoOnScreen: boolean
  /**
   * From the live request. Except on a question this app asked (both empty), exactly one of:
   * answers non-empty, noAnswerHere set.
   */
  readonly answers: readonly AttentionDecision[]
  /**
   * The live request's AttentionLimit. Not a noAnswerHere value: a limited offer still carries
   * Reject.
   */
  readonly limit: AttentionLimit | null
  /** Why this row offers no answers here; each value is a different next step. */
  readonly noAnswerHere: NoAnswerHere | null
  /**
   * A question this app asked, answered on its own QuestionCard in the row, so answers and
   * noAnswerHere are empty. Null on every other row.
   */
  readonly question: AppQuestion | null
  /** A provider-raised question's words, as asked; null when `question` is set or on a decision. */
  readonly words: QuestionWords | null
  /**
   * What a decision row's request asks, as its card discloses it, on a row that offers answers here,
   * so a person reads what they are answering. `null` on every other row.
   */
  readonly disclosed: DisclosedRequest | null
  /**
   * From the live request's noPositive; null when this row has no answers. Not a noAnswerHere
   * value, because the row can still be refused.
   */
  readonly noPositive: string | null
  /** From the live request's marksSay, not recomputed; empty when this row has no answers. */
  readonly marksSay: readonly string[]
  /** The live request's refusesFirst; false when this row has no answers. */
  readonly refusesFirst: boolean
  /** From the live request: why the last answer sent did not land. Null without a live request. */
  readonly refused: string | null
  /** Open work the asking conversation holds, not narrowed to the piece the question names. */
  readonly work: readonly WorkInHand[]
}

/** Why a row cannot be settled from the queue. */
export type NoAnswerHere =
  /**
   * This window does not hold the asker and no card was read for it; the row offers to take it
   * over.
   */
  | 'not-yours-yet'
  /**
   * This window holds the asker but its live queue has no pending request under this key, for
   * example a card released from the page, and no answer was sent from here.
   */
  | 'not-in-this-window'
  /**
   * This window answered it (RequestDraft.answered) and the live request is gone, but the row
   * lasts until the next look drops it. Says there is nothing to do.
   */
  | 'no-longer-waiting'
  /** The live request is marked sent; an answer is on its way. */
  | 'answer-sent'
  /** The live request offers no decision this row can send. */
  | 'nothing-on-offer'

/**
 * Oldest blockedSince first. A row with no time sorts last, as attention.ts does: an unknown
 * age is not an old one. Ties go to a decision before a question, then by key, so the order
 * is stable between looks.
 */
export function byBlockedSince(left: PersonsQueueRow, right: PersonsQueueRow): number {
  if (left.blockedSince !== right.blockedSince) {
    if (left.blockedSince === null) return 1
    if (right.blockedSince === null) return -1
    return left.blockedSince - right.blockedSince
  }
  if (left.kind !== right.kind) {
    return BLOCKED_ORDER_OF_KIND[left.kind] - BLOCKED_ORDER_OF_KIND[right.kind]
  }
  return left.key < right.key ? -1 : 1
}

/** A Record so a new kind must be given a tie-break position. */
const BLOCKED_ORDER_OF_KIND: Readonly<Record<PersonsQueueKind, number>> = {
  'a-decision': 0,
  'a-question': 1,
}

export const KIND_WORDS: Readonly<Record<PersonsQueueKind, string>> = {
  'a-question': 'Escalated to you — nobody above has answered',
  'a-decision': 'Only you can decide — nobody else was ever asked',
}

export const DID_WORDS: Readonly<Record<PersonsQueueDid, string>> = {
  asked: 'asked',
  'has-not-answered': 'has not answered',
}

/**
 * Another conversation in the look has an asker with the same name; the session id that tells
 * them apart is not drawn.
 */
export interface Namesake {
  /** The name the rows share — the asker's hop, as the host named it. */
  readonly name: string
  /** How many OTHER conversations in this look read the same name. */
  readonly others: number
  /**
   * 1 means this conversation reached you first, by its earliest blockedSince. Null when any
   * same-named conversation has no time, or two share one.
   */
  readonly rank: number | null
}

/** Keyed by row key, grouped by conversation, so two rows of one session are not namesakes. */
export function namesakesIn(rows: readonly PersonsQueueRow[]): ReadonlyMap<string, Namesake> {
  const byName = new Map<string, Map<string, number | null>>()
  for (const row of rows) {
    const asker = row.chain[0]
    if (asker === undefined) continue
    const conversations = byName.get(asker.name) ?? new Map<string, number | null>()
    byName.set(asker.name, conversations)
    const waiting = conversations.get(row.sessionId)
    conversations.set(
      row.sessionId,
      !conversations.has(row.sessionId)
        ? row.blockedSince
        : waiting === null || waiting === undefined || row.blockedSince === null
          ? null
          : Math.min(waiting, row.blockedSince),
    )
  }
  const namesakes = new Map<string, Namesake>()
  for (const row of rows) {
    const asker = row.chain[0]
    if (asker === undefined) continue
    const conversations = byName.get(asker.name)
    if (conversations === undefined || conversations.size < 2) continue
    const since = [...conversations.values()]
    const told = since.every((at) => at !== null) && new Set(since).size === since.length
    const mine = conversations.get(row.sessionId) ?? null
    const rank =
      told && mine !== null ? 1 + since.filter((at) => at !== null && at < mine).length : null
    namesakes.set(row.key, { name: asker.name, others: conversations.size - 1, rank })
  }
  return namesakes
}

const ORDINALS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
] as const

/**
 * Example: "Bob has another conversation asking you something too; this conversation reached
 * you first." It says "reached you", not "asked", because the place is by blockedSince.
 */
export function namesakeSays(namesake: Namesake): string {
  const { name, others, rank } = namesake
  const count = others + 1
  const lead =
    others === 1
      ? `${name} has another conversation asking you something too`
      : `${name} has ${others} other conversations asking you something too`
  if (rank === null) return `${lead}; each row opens its own conversation.`
  if (rank === 1) return `${lead}; this conversation reached you first.`
  if (rank === count) {
    return `${lead}; this conversation reached you ${count === 2 ? 'second' : 'last'}.`
  }
  return `${lead}; this conversation reached you ${ORDINALS[rank - 1] ?? `number ${rank}`} of ${count}.`
}

/** What a request asks, as its card discloses it — the fields of {@link AttentionRequest} that say so. */
export type DisclosedRequest = Pick<
  AttentionRequest,
  'asked' | 'scope' | 'underDisclosed' | 'detailOmitted' | 'agentSays' | 'actionLines'
>

/** Everything personsQueueView needs besides the two walks, supplied together in one call. */
export interface PersonsQueueWorld {
  /** Session ids this window is running right now. */
  readonly held: ReadonlySet<string>
  /**
   * attention.ts's live request for each key this window can answer; a map because a row's
   * answers come from the request.
   */
  readonly answerable: ReadonlyMap<string, AttentionRequest>
  /**
   * The row for each request in a conversation no window holds, built from the card the host read
   * in its record, by the same key: what a row offers when this window does not hold its asker.
   * Absent where no such card was read.
   */
  readonly nobodyHolds?: ReadonlyMap<string, AttentionRequest>
  /**
   * Keys whose request draft in this window is marked answered (attention.ts answeredFromHere);
   * tells no-longer-waiting from not-in-this-window.
   */
  readonly answeredFromHere: ReadonlySet<string>
  /** The clock the ages are measured against. */
  readonly now: number
  /**
   * Whether the latest look answered, per population. The rows cannot show it, because a
   * refused look keeps the last good rows.
   */
  readonly lastLookAnswered: {
    readonly questions: boolean
    readonly decisions: boolean
    /** What that look covered; absent before the first one and after a refused one. */
    readonly covers?: PersonsCovers
  }
  /** False while the screen's first look is on its way; absent counts as looked. */
  readonly looked?: boolean
}

/**
 * Whether a row is a permission to approve, which *Waiting on you* lists under Approvals, rather
 * than a question to answer. A decision whose card asks a question is a question.
 */
export function isAnApproval(
  row: Pick<PersonsQueueRow, 'kind' | 'recordedRequestType' | 'liveCard' | 'answers'>,
): boolean {
  if (row.kind !== 'a-decision') return false
  if (row.recordedRequestType !== undefined) return row.recordedRequestType === 'permission_request'
  if (row.liveCard !== undefined) return row.liveCard.kind === 'permission'
  return row.answers.every((answer) => answer.kind === 'permission')
}
