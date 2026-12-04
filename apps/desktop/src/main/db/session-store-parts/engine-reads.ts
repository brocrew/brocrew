/**
 * Reads the engine makes as one question, each answering what one of its functions needs in a single
 * synchronous block, asked of the store the caller holds in the order the function asked it.
 *
 * ⛔ **Functions of that store, never members of it.** The host wraps its store in readers that
 * answer some members from a window's pinned snapshot and hand every other member the store
 * underneath, so a read added as a member would run past them.
 */
import type { ChildWorkInput } from '../../../shared/runtime-ipc'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import type { RoutedRequest } from '../../../shared/question-contracts'
import type { PieceRow } from '../../../shared/task-contracts'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { KeptFilesAsked } from './session-store-rows'
import type { WorkRow } from '../work-ledger-read'
import type { SessionStore } from './session-store-contract'

/**
 * ⚑ **The piece a conversation's starter started it from** — `whoStartedIt`'s rule: the starter's
 * own piece above the piece the conversation was started with (what its first words gave), else —
 * started with no piece, by a message — a root owner's root, else none. ⛔ Never the starter's work
 * now.
 */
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

/**
 * The latest route of a question this app raised in `asker`'s ledger and has not passed up; with
 * `mayAsk`, only when whoever gave its piece passes.
 */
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

/** The questions of its own that the stop of its last turn ended, none of them open again. */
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
 * Which agents this session is ALLOWED to open for this request, and the run they belong to (112).
 *
 * `null` is the allowlist saying no: an agent, or a run, no readable row of this session's own
 * ledger reported — the rows it could not read are counted into `unread` (697).
 *
 * ⚠️ **A journal and a script are properties of the RUN, so they may not be keyed on one agent.**
 * The first version asked the renderer for `agents[0]`, and review found the hole: `agents[0]` is
 * whichever agent the provider announced FIRST, which for a pipeline is routinely one that is
 * still `queued` and has therefore written no file at all — so both footer buttons refused `gone`
 * while the journal sat in the directory beside it. Which of them has a file is settled by the
 * caller, against the filesystem; this returns every candidate the ledger allows.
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
    // ⚑ **The other children (115).** A plain `Task` child and a Codex child thread are in no
    // run, so no roster names either of them — their whole announcement is a `sub_agent` event.
    // The boundary does not move: it is still "an agent THIS session's own ledger recorded",
    // asked of the same table. `taskId` is null because there genuinely is no run, and inventing
    // one would be a name for an absence (086/104).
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
) {
  const root = store.rootOf(sessionId)
  const hold = asWaiting(store.piecesOwnedBy(sessionId, unread))
  const gave = givers().flatMap((giver) => asWaiting(store.piecesGivenBy(giver, unread)))
  return { root, hold, gave }
}

/** The three ledger lists a person's waiting count is made of. */
export function listsWaitingOnAPerson(
  store: Pick<
    SessionStore,
    'questionsAPersonMustAnswer' | 'decisionsAwaitingAPerson' | 'piecesWaitingOnWhoWrote'
  >,
) {
  return {
    questions: store.questionsAPersonMustAnswer(),
    decisions: store.decisionsAwaitingAPerson(),
    waitingOnWhoWrote: store.piecesWaitingOnWhoWrote(),
  }
}
