/**
 * Plain functions over the store, not store members: window readers wrap the store in a Proxy
 * that answers some members from a snapshot and binds the rest to the store underneath, so
 * calls made inside a member would bypass the wrapper.
 */
import type { ChildWorkInput } from '../../../shared/runtime-ipc'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import type { RoutedRequest } from '../../../shared/question-contracts'
import type { PieceRow } from '../../../shared/task-contracts'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { KeptFilesAsked } from './session-store-rows'
import type { WorkRow } from '../work-ledger-read'
import type { SessionStore } from './session-store-contract'

export function pieceItWasStartedFrom(
  store: Pick<SessionStore, 'pieceItWasStartedWith' | 'pieceOfItsChainHeldBy' | 'rootOf'>,
  conversation: string,
  starter: string,
  unread?: RowsUnread,
): string | null {
  const startedWith = store.pieceItWasStartedWith(conversation, unread)
  return (
    (startedWith === null ? null : store.pieceOfItsChainHeldBy(startedWith, starter)) ??
    store.rootOf(starter)?.piece ??
    null
  )
}

/** Only a question the app itself raised, not one carrying another conversation's question. */
export function lastRouteOfItsAppQuestion(
  store: Pick<SessionStore, 'questionsRaisedIn' | 'workById' | 'routedRequestsOf'>,
  asker: string,
  questionId: string,
  mayAsk: ((giver: string) => boolean) | null,
): RoutedRequest | null {
  const raised = store.questionsRaisedIn(asker).get(questionId)
  if (raised?.raisedBy !== 'this-app' || raised.passedUpFrom !== null) return null
  if (mayAsk !== null) {
    const giver = raised.piece === null ? null : store.workById(raised.piece)?.givenBy
    if (giver == null || !mayAsk(giver)) return null
  }
  const routes = store.routedRequestsOf(asker).filter((one) => one.requestId === questionId)
  return routes.at(-1) ?? null
}

/**
 * A piece's row with what a sentence names it from: a root's title, or its owner's fold of it. A
 * read that fails is handed back beside whatever row was read before it.
 */
export function pieceAsItsOwnerHoldsIt(
  store: Pick<SessionStore, 'workById' | 'rootLines' | 'piecesOwnedBy'>,
  piece: string,
): {
  readonly row: WorkRow | null
  readonly rootTitle?: string | null
  readonly held?: PieceRow
  readonly failed?: { readonly error: unknown }
} {
  let row: WorkRow | null = null
  try {
    row = store.workById(piece)
    if (row === null) return { row }
    if (row.parent === null) return { row, rootTitle: store.rootLines(row.piece).title }
    return { row, held: store.piecesOwnedBy(row.owner).find((one) => one.piece === piece) }
  } catch (error) {
    return { row, failed: { error } }
  }
}

export function questionsItsLastStopEnded(
  store: Pick<
    SessionStore,
    | 'lastEndedTurn'
    | 'requestsItsLastEndedTurnInterrupted'
    | 'routedRequestsOf'
    | 'questionsRaisedIn'
  >,
  sessionId: string,
): { readonly id: string; readonly prompt: string }[] {
  const last = store.lastEndedTurn(sessionId)
  if (last === null) return []
  if (last.how !== 'it-was-stopped' && last.how !== 'it-was-stopped-and-it-faulted') return []
  const ended = store.requestsItsLastEndedTurnInterrupted(sessionId)
  if (ended.length === 0) return []
  // ⛔ Never one that is open now: an id routed again after its ending names an open question.
  const openNow = new Set(
    store
      .routedRequestsOf(sessionId)
      .filter((request) => REQUEST_IS_OPEN[request.state])
      .map((request) => request.requestId),
  )
  const raised = store.questionsRaisedIn(sessionId)
  return ended.flatMap((requestId) => {
    if (openNow.has(requestId)) return []
    const asked = raised.get(requestId)
    return asked?.raisedBy === 'this-app' ? [{ id: requestId, prompt: asked.prompt }] : []
  })
}

/**
 * Every candidate is returned: a journal belongs to the run, and the first agent announced may
 * not have written a file yet.
 */
export function childWorkCandidates(
  store: Pick<SessionStore, 'workflowAgentTask' | 'reportedSubAgent' | 'workflowAgentIds'>,
  sessionId: string,
  input: ChildWorkInput,
  unread?: RowsUnread,
): { agents: string[]; taskId: string | null } | null {
  if (input.part === 'transcript') {
    const taskId = store.workflowAgentTask(sessionId, input.agentId, unread)
    if (taskId !== null) return { agents: [input.agentId], taskId }
    // A plain Task child or a Codex child thread is in no run, so `taskId` is null.
    return store.reportedSubAgent(sessionId, input.agentId, unread)
      ? { agents: [input.agentId], taskId: null }
      : null
  }
  const agents = store.workflowAgentIds(sessionId, input.taskId, unread)
  return agents.length === 0 ? null : { agents, taskId: input.taskId }
}

/** The files kept in one scope with the agents' roster; `null` for no such conversation. */
export function filesKeptWithRoster(
  store: Pick<SessionStore, 'conversationBinding' | 'agentIdentities' | 'filesKept'>,
  conversation: string | null,
  scope: () => KeptFilesAsked,
) {
  if (conversation !== null && store.conversationBinding(conversation) === null) return null
  const asked = scope()
  const roster = store.agentIdentities()
  return { roster, rows: store.filesKept(asked) }
}

/** One conversation's board: its root, the pieces it holds and the pieces its givers gave. */
export function boardPieces<Shown>(
  store: Pick<SessionStore, 'rootOf' | 'piecesOwnedBy' | 'piecesGivenBy'>,
  sessionId: string,
  unread: RowsUnread,
  givers: () => readonly string[],
  asWaiting: (pieces: readonly PieceRow[]) => readonly Shown[],
  /** The givers' pieces already folded, as the window worker reads them. */
  given?: (unread: RowsUnread) => readonly PieceRow[],
) {
  const root = store.rootOf(sessionId)
  const hold = asWaiting(store.piecesOwnedBy(sessionId, unread))
  const gave =
    given === undefined
      ? givers().flatMap((giver) => asWaiting(store.piecesGivenBy(giver, unread)))
      : asWaiting(given(unread))
  return { root, hold, gave }
}

/** The two ledger lists a person's waiting count is made of. */
export function listsWaitingOnAPerson(
  store: Pick<SessionStore, 'questionsAPersonMustAnswer' | 'decisionsAwaitingAPerson'>,
) {
  return {
    questions: store.questionsAPersonMustAnswer(),
    decisions: store.decisionsAwaitingAPerson(),
  }
}
