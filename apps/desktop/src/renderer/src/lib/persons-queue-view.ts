import type { BlockedSinceIs } from './queue-time'
import type {
  AboutWork,
  ChainHop,
  LedgerWalk,
  LedgerWalkKind,
  OfferedAnswer,
  PersonsDecision,
  PersonsQuestion,
  WorkInHand,
} from '../../../shared/question-contracts'
import { NOTHING_NAMED_THE_WORK, WALK_COVERS } from '../../../shared/questions'
import type { AttentionRequest } from './attention'
import { agoWords } from './clock'
import { OPEN_THE_CONVERSATION } from './taking-over'
import { wordsAsked, type AppQuestion, type QuestionWords } from './question-card'
import {
  type DisclosedRequest,
  type NoAnswerHere,
  type PersonsQueueDid,
  type PersonsQueueHop,
  type PersonsQueueKind,
  type PersonsQueueRow,
  type PersonsQueueWorld,
  byBlockedSince,
} from './persons-queue-rows'

/** A link server card's allow ("I opened it") is dropped: this queue shows no link. */
function withoutALinkItDoesNotShow(
  live: AttentionRequest | undefined,
): AttentionRequest | undefined {
  if (live === undefined || live.kind !== 'permission') return live
  const decisions = live.decisions.filter(
    (one) =>
      !(
        one.kind === 'permission' &&
        one.decision.outcome === 'allow' &&
        one.server?.opensALink === true
      ),
  )
  return decisions.length === live.decisions.length ? live : { ...live, decisions }
}
/** `says` is derived here from the walk's word (WALK_COVERS), not sent over IPC. */
interface QueueCoverage {
  readonly walk: LedgerWalkKind
  readonly ledgers: number
  readonly rowsUnread: number
  /** Records skipped whole; absent when none. */
  readonly ledgersSkipped?: number
  readonly says: string
}

/** What a surface draws that changes with the state; fixed copy lives with whoever draws it. */
export interface PersonsQueueView {
  /** Both populations, oldest-blocked first; surfaces read `kind` per row, not groups. */
  readonly rows: readonly PersonsQueueRow[]
  readonly count: number
  readonly heading: string
  readonly announcement: string
  /**
   * One read has never answered; the other's rows are still drawn, so the count is what is known.
   */
  readonly partial: boolean
  /**
   * A read's latest look did not answer, so its rows may be from an earlier look. Not `partial`.
   */
  readonly stale: boolean
  /** Per population, null until that read answers. Not summed: both walks read the same ledgers. */
  readonly covers: Readonly<Record<PersonsQueueKind, QueueCoverage | null>>
  /** Every read that answered had no ledger (no database), so empty is not a quiet workspace. */
  readonly noLedger: boolean
  /** A walk could not read a ledger row or skipped a record, so the list may be short. */
  readonly rowsDropped: boolean
  /** Any of the four holes, derived here so callers do not rebuild the disjunction. */
  readonly mayBeShort: boolean
}

const NOUN_OF_KIND: Readonly<Record<PersonsQueueKind, { one: string; many: string }>> = {
  'a-question': { one: 'question', many: 'questions' },
  'a-decision': { one: 'decision', many: 'decisions' },
}

function counted(kind: PersonsQueueKind, count: number): string {
  const noun = NOUN_OF_KIND[kind]
  return `${count} ${count === 1 ? noun.one : noun.many}`
}

function andJoin(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

function waitingFor(present: readonly { kind: PersonsQueueKind; count: number }[]): string {
  return andJoin(present.map((one) => counted(one.kind, one.count)))
}

/**
 * How a null `ChainHop.on` (the person) prints; the null tells the person from an agent named
 * "you".
 */
const YOU = 'you'

const HAS_NOT_ANSWERED: PersonsQueueDid = 'has-not-answered'

/** A permission is a routed request too, so its raiser also "asked". */
const RAISED_IT: Readonly<Record<PersonsQueueKind, PersonsQueueDid>> = {
  'a-question': 'asked',
  'a-decision': 'asked',
}

function chainOf(hops: readonly ChainHop[], raised: PersonsQueueDid): PersonsQueueHop[] {
  const first = hops[0]
  if (first === undefined) return []
  return [
    { name: first.waiting, you: false, did: raised },
    // Both fields come from `hop.on === null`, so a "you" hop never carries an act.
    ...hops.map((hop) => ({
      name: hop.on ?? YOU,
      you: hop.on === null,
      did: hop.on === null ? null : HAS_NOT_ANSWERED,
    })),
  ]
}

function disclosedBy(card: AttentionRequest): DisclosedRequest {
  return {
    asked: card.asked,
    scope: card.scope,
    underDisclosed: card.underDisclosed,
    detailOmitted: card.detailOmitted,
    ...(card.agentSays === undefined ? {} : { agentSays: card.agentSays }),
    ...(card.actionLines === undefined ? {} : { actionLines: card.actionLines }),
  }
}

/** Pure, so surfaces and tests share one derivation. `null` means neither read has answered. */
export function personsQueueView(
  questionsForAPerson: LedgerWalk<PersonsQuestion> | null,
  decisionsForAPerson: LedgerWalk<PersonsDecision> | null,
  world: PersonsQueueWorld,
): PersonsQueueView | null {
  // One refused read still draws the other's rows; see `partial`.
  if (questionsForAPerson === null && decisionsForAPerson === null) return null
  const asked = questionsForAPerson?.rows ?? []
  const settled = decisionsForAPerson?.rows ?? []
  // `null`: this read has never answered, not a walk of nothing (that is "no-ledger").
  const coverOf = <Row>(walked: LedgerWalk<Row> | null): QueueCoverage | null =>
    walked === null
      ? null
      : {
          walk: walked.walk,
          ledgers: walked.ledgers,
          rowsUnread: walked.rowsUnread,
          ...(walked.ledgersSkipped === undefined ? {} : { ledgersSkipped: walked.ledgersSkipped }),
          says: WALK_COVERS[walked.walk],
        }
  const covers = {
    'a-question': coverOf(questionsForAPerson),
    'a-decision': coverOf(decisionsForAPerson),
  } as const satisfies Readonly<Record<PersonsQueueKind, QueueCoverage | null>>
  const walked = Object.values(covers).filter((one) => one !== null)
  // Only when every answering read had no ledger. `walked` is not empty: both-null returned above.
  const noLedger = walked.every((one) => one.walk === 'no-ledger')
  const rowsDropped = walked.some((one) => one.rowsUnread > 0 || (one.ledgersSkipped ?? 0) > 0)
  const place = (
    kind: PersonsQueueKind,
    request: { askedBy: string; requestId: string },
    hops: readonly ChainHop[],
    unfollowable: boolean,
    sentence: string,
    says: string | null,
    at: number | null,
    blockedSinceIs: BlockedSinceIs,
    work: readonly WorkInHand[],
    about: AboutWork,
    askedHere: { readonly offered: OfferedAnswer | null } | null,
    askedWords: QuestionWords | null,
    recordedRequestType?: PersonsDecision['recordedRequestType'],
  ): PersonsQueueRow => {
    const key = `${request.askedBy}:${request.requestId}`
    const held = world.held.has(request.askedBy)
    // A held conversation's card may be off its page, so `held` and `onScreen` can differ.
    const onScreen = world.answerable.get(key)
    const live = withoutALinkItDoesNotShow(
      onScreen ?? (held ? undefined : world.nobodyHolds?.get(key)),
    )
    // `sent` is read so the gap before the next look shows the answer as sent, not offered again.
    const question: AppQuestion | null =
      askedHere === null
        ? null
        : {
            words: askedWords,
            offered: askedHere.offered,
            sent: world.answeredFromHere.has(key),
          }
    const settling =
      question !== null
        ? // Its own card answers it: no live answers, no reason.
          { answers: [], limit: null, noAnswerHere: null }
        : live === undefined
          ? {
              answers: [],
              limit: null,
              // This window's own answer is checked first: a card settled by a press here is not
              // missing.
              noAnswerHere: world.answeredFromHere.has(key)
                ? 'no-longer-waiting'
                : held
                  ? 'not-in-this-window'
                  : 'not-yours-yet',
            }
          : live.sent
            ? // `sent` wins over the offer, since the buttons go once one is pressed.
              { answers: [], limit: live.limit, noAnswerHere: 'answer-sent' }
            : live.decisions.length === 0
              ? { answers: [], limit: live.limit, noAnswerHere: 'nothing-on-offer' }
              : { answers: live.decisions, limit: live.limit, noAnswerHere: null }
    return {
      kind,
      key,
      sessionId: request.askedBy,
      requestId: request.requestId,
      ...(recordedRequestType === undefined ? {} : { recordedRequestType }),
      ...(live?.card ? { liveCard: live.card, cardProvider: live.provider } : {}),
      chain: chainOf(hops, RAISED_IT[kind]),
      unfollowable,
      sentence,
      says,
      since: at === null ? null : agoWords(at, world.now),
      blockedSince: at,
      blockedSinceIs: at === null ? 'not-recorded' : blockedSinceIs,
      held,
      // Only while this row still has answers: these words describe the buttons beside them.
      noPositive: settling.answers.length === 0 ? null : (live?.noPositive ?? null),
      marksSay: settling.answers.length === 0 ? [] : (live?.marksSay ?? []),
      refusesFirst: settling.answers.length > 0 && live?.refusesFirst === true,
      action: OPEN_THE_CONVERSATION,
      alsoOnScreen: onScreen !== undefined,
      answers: settling.answers,
      limit: settling.limit,
      refused: live?.refused ?? null,
      noAnswerHere: settling.noAnswerHere as NoAnswerHere | null,
      question,
      words: question === null ? askedWords : null,
      disclosed:
        kind === 'a-decision' && settling.answers.length > 0 && live !== undefined
          ? disclosedBy(live)
          : null,
      work,
      about,
    }
  }
  const rows = [
    ...asked.map((one) =>
      place(
        'a-question',
        one.request,
        one.reading.hops,
        one.reading.unfollowable,
        one.sentence,
        // `says` names what kept a request out of the question channel; a question went through it.
        null,
        // Not `escalatedAt`: that is null for a question addressed straight to a person.
        one.aPersonsSince,
        // A question addressed to a person was a person's from routing, so "routed", not "told".
        one.request.went.is === 'the-person-the-asker-named' ? 'routed' : 'told',
        one.work,
        one.about,
        one.raisedBy === 'this-app' ? { offered: one.offered } : null,
        one.asked === null ? null : wordsAsked(one.asked, one.raisedBy === 'this-app'),
      ),
    ),
    ...settled.map((one) =>
      place(
        'a-decision',
        one.request,
        one.reading.hops,
        one.reading.unfollowable,
        one.sentence,
        one.says,
        one.request.at,
        'routed',
        one.work,
        // A permission event names no piece.
        NOTHING_NAMED_THE_WORK,
        // Not an app question: a permission's offer comes from the live row.
        null,
        null,
        one.recordedRequestType,
      ),
    ),
    // One sort over both populations, not one per read.
  ].sort(byBlockedSince)
  const count = rows.length
  const present = (
    [
      { kind: 'a-question', count: asked.length },
      { kind: 'a-decision', count: settled.length },
    ] as const satisfies readonly { kind: PersonsQueueKind; count: number }[]
  ).filter((one) => one.count > 0)
  const only = present.length === 1 ? present[0]!.kind : null
  const partial = questionsForAPerson === null || decisionsForAPerson === null
  const stale = !world.lastLookAnswered.questions || !world.lastLookAnswered.decisions
  return {
    rows,
    count,
    heading:
      count === 0
        ? // Strongest hole first; "Nothing is waiting" only when there is no hole.
          noLedger
          ? 'No list could be read at all'
          : partial
            ? 'One list could not be read'
            : stale
              ? 'One list has stopped answering'
              : rowsDropped
                ? 'Some of what is waiting could not be read'
                : 'Nothing is waiting on you'
        : count === 1 && only !== null
          ? `A ${NOUN_OF_KIND[only].one} is waiting on you`
          : `${waitingFor(present)} are waiting on you`,
    announcement: count === 0 ? '' : `${waitingFor(present)} waiting on you.`,
    partial,
    stale,
    covers,
    noLedger,
    rowsDropped,
    mayBeShort: partial || stale || noLedger || rowsDropped,
  }
}
