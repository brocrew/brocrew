import type { AgentIdentities } from '../../../shared/runtime-ipc-parts/identity'
import { providersNotChosenIn } from './agent-store'
import type { AttentionRequest } from './attention'
import { homeAttention, type HomeAttention } from './home-attention'
import type { PersonsQueue } from './persons-queue'
import { stopKey } from './persons-queue-beside'
import { isAnApproval } from './persons-queue-rows'
import type { WaitingList } from './lists-behind'

/**
 * What a person owes, split into the lists of Waiting on you: the rows of their own queue, the
 * instruction and server asks, the work waiting on their reply, the to-dos, all the work the work
 * list draws (incidents, recoveries, stalled and stopped pieces), the agents whose provider they
 * must choose, and `live`, this window's own cards.
 */
export function owedByList(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[] = [],
): Readonly<Record<WaitingList, number>> {
  const rows = persons.view.value?.rows ?? []
  const approvals = rows.filter(isAnApproval).length
  const livePermissions = live.filter((one) => one.kind === 'permission').length
  return {
    questions: live.length - livePermissions + rows.length - approvals,
    todo: persons.workWaits.value.todos.rows.length,
    approvals:
      livePermissions +
      approvals +
      (persons.asks.value?.rows.length ?? 0) +
      (persons.serverRequests.value?.rows.length ?? 0) +
      providersNotChosenIn(identities).length,
    work:
      persons.workWaits.value.incidents.rows.length +
      persons.workWaits.value.recoveries.rows.length +
      (persons.stalled.value?.rows.length ?? 0) +
      (persons.stopped.value?.rows.length ?? 0),
  }
}

/**
 * Everything a person owes that is not one of this window's cards. The sidebar badge and the
 * Waiting on you page both count with {@link owedByList}, so the two numbers cannot drift apart.
 */
export function owedHere(persons: PersonsQueue, identities: AgentIdentities | null): number {
  return Object.values(owedByList(persons, identities)).reduce((sum, n) => sum + n, 0)
}

/**
 * The summary the Waiting on you page and the rail share: this window's cards (`live`), everything
 * else the person owes, whether a list may be short, and main's own count (`null` until it has said).
 */
export function owedSummary(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[],
  counted: number | null,
): HomeAttention {
  return homeAttention({
    requests: live,
    onlyYou: owedHere(persons, identities),
    unread: persons.mayBeShort.value,
    counted,
  })
}

/** Whether all the person owes is requests for a permission, this window's cards and the rest alike. */
export function onlyPermissionsOwed(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[],
): boolean {
  const { todos, incidents, recoveries } = persons.workWaits.value
  return (
    (persons.asks.value?.rows.length ?? 0) === 0 &&
    (persons.serverRequests.value?.rows.length ?? 0) === 0 &&
    todos.rows.length === 0 &&
    incidents.rows.length === 0 &&
    recoveries.rows.length === 0 &&
    (persons.stalled.value?.rows.length ?? 0) === 0 &&
    (persons.stopped.value?.rows.length ?? 0) === 0 &&
    providersNotChosenIn(identities).length === 0 &&
    live.every((request) => request.kind === 'permission') &&
    (persons.view.value?.rows ?? []).every(
      (row) =>
        row.kind === 'a-decision' &&
        row.answers.length > 0 &&
        row.answers.every((answer) => answer.kind === 'permission'),
    )
  )
}

/**
 * One card a list of Waiting on you draws: which component draws it (`from`), its key, and when it
 * began waiting (`null` when no clock was kept).
 */
export type WaitingCardEntry = { readonly key: string; readonly at: number | null } & (
  | { readonly from: 'live'; readonly request: AttentionRequest }
  | {
      readonly from: 'not-chosen'
      readonly agent: ReturnType<typeof providersNotChosenIn>[number]
    }
  | {
      readonly from:
        'persons' | 'ask' | 'server' | 'todo' | 'incidents' | 'recoveries' | 'stalled' | 'stopped'
    }
)

/**
 * The cards each list draws: everything {@link owedByList} counts, and the cards kept for the
 * person, which no list counts: a question or to-do that ended while their words were on it, a
 * to-do or piece of work they acted on here, a server request they decided here, and a stopped
 * piece they handed back.
 */
export function waitingCards(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[] = [],
): Readonly<Record<WaitingList, readonly WaitingCardEntry[]>> {
  const fromLive = (request: AttentionRequest): WaitingCardEntry => ({
    from: 'live',
    key: request.key,
    at: request.at,
    request,
  })
  return {
    questions: [
      ...live.filter((one) => one.kind === 'question').map(fromLive),
      ...persons.cardRows.value
        .filter((row) => !isAnApproval(row))
        .map((row) => ({ from: 'persons' as const, key: row.key, at: row.blockedSince })),
    ],
    todo: persons.todoCards.value.map(({ row }) => ({ from: 'todo', key: row.key, at: row.at })),
    approvals: [
      ...live.filter((one) => one.kind === 'permission').map(fromLive),
      ...(persons.view.value?.rows ?? [])
        .filter(isAnApproval)
        .map((row) => ({ from: 'persons' as const, key: row.key, at: row.blockedSince })),
      ...(persons.asks.value?.rows ?? []).map((one) => ({
        from: 'ask' as const,
        key: one.askId,
        at: one.at,
      })),
      ...[
        ...(persons.serverRequests.value?.rows ?? []),
        ...persons.serverRequestsSettled.value.map(({ row }) => row),
      ].map((one) => ({ from: 'server' as const, key: one.requestId, at: one.at })),
      ...providersNotChosenIn(identities).map((agent) => ({
        from: 'not-chosen' as const,
        key: agent.slug,
        at: null,
        agent,
      })),
    ],
    work: [
      ...(['incidents', 'recoveries'] as const).flatMap((from) =>
        persons.workCards.value[from].map(({ entry }) => ({ from, key: entry.key, at: entry.at })),
      ),
      ...(persons.stalled.value?.rows ?? []).map((row) => ({
        from: 'stalled' as const,
        key: row.key,
        at: row.at,
      })),
      ...persons.stoppedCards.value.map(({ row }) => ({
        from: 'stopped' as const,
        key: stopKey(row),
        at: row.at,
      })),
    ],
  }
}

/**
 * What waits on the person in one conversation, as its panel button counts it: the cards nothing
 * routed, and the questions, approvals and to-dos Waiting on you lists from it. A card another agent
 * is answering is not here.
 */
export function owedInConversation(
  persons: PersonsQueue,
  sessionId: string,
  unrouted: number,
): number {
  const fromIt = (rows: readonly { readonly sessionId: string }[] = []): number =>
    rows.filter((row) => row.sessionId === sessionId).length
  return (
    unrouted +
    fromIt(persons.view.value?.rows) +
    fromIt(persons.workWaits.value.todos.rows) +
    fromIt(persons.asks.value?.rows) +
    fromIt(persons.serverRequests.value?.rows)
  )
}
