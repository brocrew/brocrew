import type { PersonsQuestionsRead } from '../../shared/persons-questions-read'
import { CHANNEL_REFUSAL_SENTENCES } from '@brobot2/runtime'
import { eachOrSkipped, ledgersSkippedOf } from '../db/session-store'
import { rowsUnreadOnce } from '../../shared/rows-unread'
import type { SessionStore } from '../db/session-store'
import {
  REQUEST_IS_OPEN,
  aboutTheWork,
  chainReading,
  chainSentence,
  decisionReading,
  escalationChain,
  aPersonsSince,
  readingSentence,
  whatTheAskerOffered,
} from '../../shared/questions'
import type {
  CardNobodyHolds,
  LedgerWalk,
  PersonsDecision,
  PersonsQuestion,
  RaisedQuestion,
  RequestOnlyAPersonCanSettle,
  RoutedRequest,
  WorkInHand,
} from '../../shared/question-contracts'
import { workNamed } from '../../shared/piece-called'
import type { PieceRow } from '../../shared/task-contracts'

type PersonsQuestionReads = {
  readonly store: Pick<
    SessionStore,
    | 'questionsAPersonMustAnswer'
    | 'decisionsAwaitingAPerson'
    | 'routedRequestsOf'
    | 'rootOf'
    | 'theRequestRouted'
  >
  shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row>
  oneNamingPerAnswer(): (id: string) => string
  onePieceReadPerAnswer(): (id: string) => readonly PieceRow[]
  oneWorkReadPerAnswer(
    pieces?: (id: string) => readonly PieceRow[],
  ): (id: string) => readonly WorkInHand[]
  oneQuestionReadPerAnswer(): (id: string) => ReadonlyMap<string, RaisedQuestion>
  cardIdentity(askedBy: string): Pick<CardNobodyHolds, 'provider' | 'profileId'> | null
}

export class PersonsQuestions {
  /** When this app started: an ending before then is no card any window was typing on. */
  private readonly startedAt = Date.now()

  constructor(private readonly reads: PersonsQuestionReads) {}

  /**
   * Open routed questions a person must answer (escalated, or addressed to a person) across
   * every conversation, each with its chain. Requests the channel left with a person are
   * decisionsForAPerson's.
   */
  questionsForAPerson(): PersonsQuestionsRead<PersonsQuestion> {
    // One set for the walk and this answer's other reads, so a ledger skipped by both counts once.
    const unread = rowsUnreadOnce()
    const read = this.reads.store.questionsAPersonMustAnswer(unread)
    const escalated = this.reads.shown(read, (row) => row.askedBy)
    // Memoised: one store read per conversation across the whole answer.
    const waiting = new Map<string, RoutedRequest | null>()
    const openQuestionOf = (sessionId: string): RoutedRequest | null => {
      const held = waiting.get(sessionId)
      if (held !== undefined) return held
      // The question this conversation raised to its parent, not ones raised at it. A question
      // addressed to a person does not block the hop above.
      const mine =
        this.reads.store
          .routedRequestsOf(sessionId, unread)
          .find((one) => REQUEST_IS_OPEN[one.state] && one.went.to === 'the-parent') ?? null
      waiting.set(sessionId, mine)
      return mine
    }
    const name = this.reads.oneNamingPerAnswer()
    // One piece read per asker, shared by `work` and the piece lookup below.
    const pieces = this.reads.onePieceReadPerAnswer()
    const work = this.reads.oneWorkReadPerAnswer(pieces)
    const raisedIn = this.reads.oneQuestionReadPerAnswer()
    // The walk counts what was read, so it is carried through, not derived from the rows.
    return {
      walk: escalated.walk,
      ledgers: escalated.ledgers,
      rowsUnread: escalated.rowsUnread,
      ended: (read.endings ?? []).flatMap(({ requestId, ending, at }) =>
        at >= this.startedAt ? [{ requestId, ending }] : [],
      ),
      rows: eachOrSkipped(escalated.rows, 'askedBy', unread, (request) => {
        const chain = escalationChain(request, openQuestionOf)
        // One memoised lookup answers both which work this is about and what raised it.
        const raised = raisedIn(request.askedBy).get(request.requestId)
        // The asker's root is its work too: a question about it names the root.
        const about = aboutTheWork(raised?.piece ?? null, (id) => {
          const root = this.reads.store.rootOf(request.askedBy)
          return root?.piece === id ? { label: root.label } : workNamed(pieces(request.askedBy), id)
        })
        // reading and sentence share one naming, so a renderer never has to name a sess_ id.
        return {
          request,
          // The derivation the store sorts by, without its fallback: a null stays null rather than
          // gaining a made-up instant.
          aPersonsSince: aPersonsSince(request),
          chain,
          reading: chainReading(chain, name),
          sentence: chainSentence(chain, name),
          // The asker's work: the conversation that stopped, at the bottom of the chain.
          work: work(request.askedBy),
          // Resolved only against the asker's own root and pieces, so a piece from another
          // conversation is unresolved rather than wrongly resolved.
          about,
          // 'nothing-says' when this read found no row: a miss is not a claim about what raised it.
          raisedBy: raised?.raisedBy ?? 'nothing-says',
          // A to-do the agent asked the person to do, with its files.
          ...(raised?.action === undefined
            ? {}
            : { action: { text: raised.prompt, files: raised.action.files } }),
          // What a person may press where there is no card, from the same raised row.
          offered: whatTheAskerOffered(raised),
          // The question as asked, from the same row, so a window draws it without opening the
          // conversation.
          asked:
            raised === undefined
              ? null
              : {
                  prompt: raised.prompt,
                  ...(raised.files === undefined ? {} : { files: raised.files }),
                  context: raised.context,
                  passedUp: raised.passedUpFrom !== null,
                  ...(raised.move === undefined ? {} : { move: raised.move }),
                  parts: raised.questions,
                },
        }
      }),
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  /**
   * Open requests the channel left with a person (permissionShaped), which
   * questionsForAPerson excludes. They never travel, so no chain is walked.
   */
  decisionsForAPerson(): LedgerWalk<PersonsDecision> {
    const name = this.reads.oneNamingPerAnswer()
    const work = this.reads.oneWorkReadPerAnswer()
    // One set for the walk and the per-row skip, so a ledger skipped by both counts once.
    const unread = rowsUnreadOnce()
    const walked = this.reads.shown(
      this.reads.store.decisionsAwaitingAPerson(unread),
      (row) => row.askedBy,
    )
    return {
      walk: walked.walk,
      ledgers: walked.ledgers,
      rowsUnread: walked.rowsUnread,
      rows: eachOrSkipped(walked.rows, 'askedBy', unread, (request) => {
        const reading = decisionReading(request.askedBy, name)
        return {
          request,
          reading,
          sentence: readingSentence(reading),
          work: work(request.askedBy),
          // Falls back to a sentence: `because` is read back from stored JSON unchecked, so a
          // ledger another build wrote may hold a reason the map lacks.
          says:
            CHANNEL_REFUSAL_SENTENCES[request.went.because] ??
            'something only a person can settle, of a kind this app has not been taught',
          ...this.decisionCard(request),
        }
      }),
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  /**
   * A server request's routing reason covers both permission cards and questions, so its
   * recorded event type is read even when no card is built.
   */
  private decisionCard(
    request: RequestOnlyAPersonCanSettle,
  ): Pick<PersonsDecision, 'card' | 'recordedRequestType'> {
    const identity = this.reads.cardIdentity(request.askedBy)
    const serverRequest = request.went.because === 'a-server-asks-the-person'
    if (identity === null && !serverRequest) return {}
    const routed = this.reads.store.theRequestRouted(request.askedBy, request.requestId)
    if (routed === null) return {}
    return {
      ...(serverRequest ? { recordedRequestType: routed.asked.type } : {}),
      ...(identity === null ? {} : { card: { ...routed, ...identity } }),
    }
  }
}
