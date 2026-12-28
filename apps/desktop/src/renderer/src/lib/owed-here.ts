import type { AgentIdentities } from '../../../shared/runtime-ipc-parts/identity'
import { providersNotChosenIn } from './agent-store'
import type { AttentionRequest } from './attention'
import type { CastReading } from './working-together'
import { homeAttention, type HomeAttention } from './home-attention'
import type { PersonsQueue } from './persons-queue'
import { stopKey } from './persons-queue-beside'
import { isAnApproval, type PersonsQueueRow } from './persons-queue-rows'
import type { WaitingList } from './lists-behind'

/**
 * What a person owes, split into the lists of Waiting on you: the rows of their own queue, the
 * instruction and server asks, the work waiting on their reply, the to-dos, all the work the work
 * list draws (incidents, recoveries, stalled and stopped pieces), the agents whose provider they
 * must choose, and `live`, this window's own cards. With `within`, only what those conversations
 * owe, and no agent whose provider is still to be chosen, which belongs to no conversation.
 */
export function owedByList(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[] = [],
  within?: ReadonlySet<string>,
): Readonly<Record<WaitingList, number>> {
  const count = (rows: readonly { readonly sessionId: string }[] = []): number =>
    within ? rows.filter((row) => within.has(row.sessionId)).length : rows.length
  const rows = persons.view.value?.rows ?? []
  const approvals = count(rows.filter(isAnApproval))
  const livePermissions = count(live.filter((one) => one.kind === 'permission'))
  return {
    questions: count(live) - livePermissions + count(rows) - approvals,
    todo: count(persons.workWaits.value.todos.rows),
    approvals:
      livePermissions +
      approvals +
      count(persons.asks.value?.rows) +
      count(persons.serverRequests.value?.rows) +
      (within ? 0 : providersNotChosenIn(identities).length),
    work:
      count(persons.workWaits.value.incidents.rows) +
      count(persons.workWaits.value.recoveries.rows) +
      count(persons.stalled.value?.rows) +
      count(persons.stopped.value?.rows),
  }
}

/**
 * Everything a person owes, in all of Waiting on you or, with `within`, in a conversation's own
 * tab, as of the last list reading. Without `live`, none of this window's cards.
 */
export function owedHere(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[] = [],
  within?: ReadonlySet<string>,
): number {
  return Object.values(owedByList(persons, identities, live, within)).reduce((sum, n) => sum + n, 0)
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
 * piece they handed back. With `within`, only the cards from those conversations, and none for an
 * agent whose provider is still to be chosen, which belongs to no conversation.
 */
export function waitingCards(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[] = [],
  within?: ReadonlySet<string>,
): Readonly<Record<WaitingList, readonly WaitingCardEntry[]>> {
  const here = ({ sessionId }: { readonly sessionId: string }): boolean =>
    within?.has(sessionId) ?? true
  const fromLive = (request: AttentionRequest): WaitingCardEntry => ({
    from: 'live',
    key: request.key,
    at: request.at,
    request,
  })
  return {
    questions: [
      ...live.filter((one) => one.kind === 'question' && here(one)).map(fromLive),
      ...persons.cardRows.value
        .filter((row) => !isAnApproval(row) && here(row))
        .map((row) => ({ from: 'persons' as const, key: row.key, at: row.blockedSince })),
    ],
    todo: persons.todoCards.value
      .filter(({ row }) => here(row))
      .map(({ row }) => ({ from: 'todo', key: row.key, at: row.at })),
    approvals: [
      ...live.filter((one) => one.kind === 'permission' && here(one)).map(fromLive),
      ...(persons.view.value?.rows ?? [])
        .filter((row) => isAnApproval(row) && here(row))
        .map((row) => ({ from: 'persons' as const, key: row.key, at: row.blockedSince })),
      ...(persons.asks.value?.rows ?? []).filter(here).map((one) => ({
        from: 'ask' as const,
        key: one.askId,
        at: one.at,
      })),
      ...[
        ...(persons.serverRequests.value?.rows ?? []),
        ...persons.serverRequestsSettled.value.map(({ row }) => row),
      ]
        .filter(here)
        .map((one) => ({ from: 'server' as const, key: one.requestId, at: one.at })),
      ...(within ? [] : providersNotChosenIn(identities)).map((agent) => ({
        from: 'not-chosen' as const,
        key: agent.slug,
        at: null,
        agent,
      })),
    ],
    work: [
      ...(['incidents', 'recoveries'] as const).flatMap((from) =>
        persons.workCards.value[from]
          .filter(({ entry }) => here(entry))
          .map(({ entry }) => ({ from, key: entry.key, at: entry.at })),
      ),
      ...(persons.stalled.value?.rows ?? []).filter(here).map((row) => ({
        from: 'stalled' as const,
        key: row.key,
        at: row.at,
      })),
      ...persons.stoppedCards.value
        .filter(({ row }) => here(row))
        .map(({ row }) => ({
          from: 'stopped' as const,
          key: stopKey(row),
          at: row.at,
        })),
    ],
  }
}

/**
 * A conversation and the ones working on its open pieces, all the way down, as the cast last read
 * them (1477). A conversation it started or gave work to that has work of its own is not here. Only
 * the conversation itself while the reading is about another one.
 */
export function conversationAndHelpers(
  reading: CastReading | null,
  conversation: string,
): ReadonlySet<string> {
  const read = reading?.conversation === conversation ? reading.read : null
  return new Set([conversation, ...(read?.underItsOpenWork ?? [])])
}

/** Whether this window has answered it, though the list may hold it until it is next read. */
export const answeredHere = (row: PersonsQueueRow): boolean =>
  row.noAnswerHere === 'no-longer-waiting' ||
  row.noAnswerHere === 'answer-sent' ||
  row.question?.sent === true

/**
 * What waits on the person in one conversation, as its panel button counts it: the cards nothing
 * routed, and the questions, approvals and to-dos Waiting on you lists from it. A card another agent
 * is answering is not here, and neither is one this window has answered: the list drops it only when
 * it is next read.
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
    fromIt(persons.view.value?.rows.filter((row) => !answeredHere(row))) +
    fromIt(
      persons.todoCards.value
        .filter((card) => card.listed && !card.pending && !card.taken)
        .map((card) => card.row),
    ) +
    fromIt(persons.asks.value?.rows) +
    fromIt(persons.serverRequests.value?.rows)
  )
}
